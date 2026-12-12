import { randomUUID } from "node:crypto";
import { coinWithBalance, Transaction } from "@mysten/sui/transactions";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import type { Keypair } from "@mysten/sui/cryptography";
import { canonicalRules, rulesHash, toHex, type RulesV1 } from "@chek/core";

/**
 * "Try a real draw": anyone pastes a Sui address and, with no wallet, gets a real Testnet giveaway with
 * their own entry in it. The runner creates and funds a 1-minute on-chain Random Draw, enters three
 * tickets (yours, paying out to the address you pasted, and two house tickets), and then its normal loop
 * draws with Sui Random and pays the winners once entries close. Every step is an ordinary transaction.
 *
 * Each ticket is signed by a fresh throwaway key (the contract wants the entrant to sign) with the runner
 * paying gas, and uses `enter_to` so the prize goes to the pasted address, not the throwaway key.
 */

export const TRY_RULES: RulesV1 = {
  v: 1,
  platform: "sui",
  mode: "draw",
  entry: "transaction",
  direct_replies_only: false,
  min_account_age_days: 0,
  min_followers: 0,
  required_text: [],
  require_media: false,
  exclude_author_ids: [],
  exclude_post_author: true,
  rubric: null,
};

export interface TryIds {
  packageId: string;
  configId: string;
  enclaveConfigId: string;
}

export interface TrySettings {
  prizeMist: bigint;
  winners: number;
  /** How long entries stay open (the contract's minimum is 60 s). */
  openMs: number;
  perAddressPerDay: number;
  perIpPerDay: number;
  globalPerDay: number;
  maxQueue: number;
}

export const DEFAULT_TRY: TrySettings = {
  prizeMist: 20_000_000n, // 0.02 SUI: 0.01 to each of 2 winners
  winners: 2,
  openMs: 75_000,
  perAddressPerDay: 2,
  perIpPerDay: 4,
  globalPerDay: 20,
  maxQueue: 3,
};

export interface TryPorts {
  now(): number;
  /** Runs `tx` with the runner paying gas; if `as` is given, `as` is the sender and signs too. */
  run(tx: Transaction, as?: Keypair): Promise<{ digest: string; createdShared: string | null }>;
  /** Walrus blob ID of TRY_RULES (uploaded once). */
  rulesBlob(): Promise<string>;
  runnerAddress: string;
  /** Payout address of the second house ticket. */
  houseAddress: string;
}

export type TryStatus = "queued" | "running" | "open" | "failed";
export interface TryJob {
  id: string;
  address: string;
  status: TryStatus;
  createdAt: number;
  campaignId: string | null;
  closesAt: number | null;
  /** Each finished step with its transaction. */
  steps: { label: string; digest: string }[];
  /** Entry index of your ticket in the giveaway's entry list. */
  yourEntry: number | null;
  error: string | null;
}

const CLOCK = "0x6";
const DAY = 86_400_000;
const enc = new TextEncoder();

export function tryCreateTx(ids: TryIds, sender: string, rulesBlob: string, closesAt: number, s: TrySettings): Transaction {
  const tx = new Transaction();
  tx.setSender(sender);
  const t = (fn: string) => `${ids.packageId}::campaign::${fn}`;
  const SUI = "0x2::sui::SUI";
  const [campaign, cap] = tx.moveCall({
    target: t("create"),
    typeArguments: [SUI],
    arguments: [
      tx.object(ids.configId),
      tx.object(ids.enclaveConfigId),
      coinWithBalance({ balance: 0n }),
      tx.pure.u8(0),
      tx.pure.u16(s.winners),
      tx.pure.u64(closesAt),
      tx.pure.vector("u8", Array.from(enc.encode(rulesBlob))),
      tx.pure.vector("u8", Array.from(rulesHash(TRY_RULES))),
      tx.pure.u8(0),
      tx.object(CLOCK),
    ],
  });
  tx.moveCall({ target: t("fund_coin"), typeArguments: [SUI], arguments: [campaign!, cap!, coinWithBalance({ balance: s.prizeMist })] });
  tx.moveCall({ target: t("use_onchain_entries"), typeArguments: [SUI], arguments: [campaign!, cap!] });
  tx.moveCall({ target: t("open_entries"), typeArguments: [SUI], arguments: [campaign!, cap!, tx.object(CLOCK)] });
  tx.moveCall({ target: t("share"), typeArguments: [SUI], arguments: [campaign!] });
  tx.transferObjects([cap!], sender);
  return tx;
}

/** One ticket: `signer` enters, the prize (if it wins) goes to `payout`. */
export function tryEnterTx(ids: Pick<TryIds, "packageId">, campaignId: string, signer: string, payout: string): Transaction {
  const tx = new Transaction();
  tx.setSender(signer);
  const t = (fn: string) => `${ids.packageId}::campaign::${fn}`;
  const c = tx.object(campaignId);
  const [ticket] = tx.moveCall({ target: t("begin_entry"), typeArguments: ["0x2::sui::SUI"], arguments: [c] });
  const [zero] = tx.moveCall({ target: "0x2::coin::zero", typeArguments: ["0x2::sui::SUI"] });
  tx.moveCall({
    target: t("enter_to"),
    typeArguments: ["0x2::sui::SUI"],
    arguments: [c, ticket!, zero!, tx.pure.vector("u8", []), tx.pure.address(payout), tx.object(CLOCK)],
  });
  return tx;
}

export const isAddress = (a: string) => /^0x[0-9a-f]{64}$/.test(a);

export class TryDemo {
  private readonly jobs = new Map<string, TryJob>();
  private readonly log: { at: number; address: string; ip: string }[] = [];

  constructor(
    private readonly ids: TryIds,
    private readonly ports: TryPorts,
    private readonly s: TrySettings = DEFAULT_TRY,
  ) {}

  /** Queues a draw for `address`, or says why not (HTTP status and message). */
  request(addressIn: string, ip: string): { status: 202; job: TryJob } | { status: 400 | 429; error: string } {
    const address = addressIn.trim().toLowerCase();
    if (!isAddress(address)) return { status: 400, error: "Paste a full Sui address: 0x followed by 64 hex characters." };
    if (address === this.ports.runnerAddress || address === this.ports.houseAddress) return { status: 400, error: "That is one of Chek's own wallets." };
    const now = this.ports.now();
    while (this.log.length && this.log[0]!.at < now - DAY) this.log.shift();
    if (this.log.length >= this.s.globalPerDay) return { status: 429, error: "Today's free draws are used up. Try again tomorrow." };
    if (this.log.filter((l) => l.address === address).length >= this.s.perAddressPerDay) return { status: 429, error: "This address has had its free draws for today." };
    if (this.log.filter((l) => l.ip === ip).length >= this.s.perIpPerDay) return { status: 429, error: "You've had your free draws for today." };
    const waiting = [...this.jobs.values()].filter((j) => j.status === "queued" || j.status === "running").length;
    if (waiting >= this.s.maxQueue) return { status: 429, error: "A few draws are already being set up. Try again in a minute." };
    this.log.push({ at: now, address, ip });
    const job: TryJob = { id: randomUUID(), address, status: "queued", createdAt: now, campaignId: null, closesAt: null, steps: [], yourEntry: null, error: null };
    this.jobs.set(job.id, job);
    return { status: 202, job };
  }

  job(id: string): TryJob | null {
    return this.jobs.get(id) ?? null;
  }

  /** Sets up the oldest queued draw. Called from the runner's loop, so its transactions never race the runner's own. */
  async step(): Promise<void> {
    const job = [...this.jobs.values()].find((j) => j.status === "queued");
    this.prune();
    if (!job) return;
    job.status = "running";
    try {
      const closesAt = this.ports.now() + this.s.openMs;
      const created = await this.ports.run(tryCreateTx(this.ids, this.ports.runnerAddress, await this.ports.rulesBlob(), closesAt, this.s));
      if (!created.createdShared) throw new Error(`created, but no giveaway object in ${created.digest}`);
      job.campaignId = created.createdShared;
      job.closesAt = closesAt;
      job.steps.push({ label: `Prize locked: ${Number(this.s.prizeMist) / 1e9} SUI for ${this.s.winners} winners, entries open`, digest: created.digest });
      // Your ticket goes in first, so it is entry #1; then the two house tickets.
      const tickets: [string, string][] = [
        ["Your ticket entered, paying out to your address", job.address],
        ["House ticket A entered", this.ports.runnerAddress],
        ["House ticket B entered", this.ports.houseAddress],
      ];
      for (const [label, payout] of tickets) {
        const key = new Ed25519Keypair();
        const r = await this.ports.run(tryEnterTx(this.ids, job.campaignId, key.toSuiAddress(), payout), key);
        job.steps.push({ label, digest: r.digest });
      }
      job.yourEntry = 0;
      job.status = "open";
    } catch (e) {
      job.status = "failed";
      job.error = e instanceof Error ? e.message : String(e);
    }
  }

  private prune() {
    const cutoff = this.ports.now() - DAY;
    for (const [id, j] of this.jobs) if (j.createdAt < cutoff) this.jobs.delete(id);
  }
}

/** The rules document for try-it giveaways, and its hash (for tests and logs). */
export const TRY_RULES_TEXT = canonicalRules(TRY_RULES);
export const TRY_RULES_HASH = toHex(rulesHash(TRY_RULES));
