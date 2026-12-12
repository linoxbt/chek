/**
 * Demo data: the snapshot the Rust enclave pipeline produced in its tests
 * (fixtures/snapshot-e2e.json), as a settled Judged Draw. Used with no PACKAGE_ID set, for
 * tests, screenshots and the demo video.
 */
import type { LedgerRow } from "./ledger.ts";
import fixture from "../../../../fixtures/snapshot-e2e.json";
import { blake2b256, canonicalRules, PRIZE_COIN, rulesHash, SOURCE_ONCHAIN, Status, toHex, type Campaign, type RulesV1 } from "@chek/core";
import type { EnclaveConfigInfo, History, LiveEntry, LiveFeed, Reader } from "./reader.ts";

const enc = new TextEncoder();
const r = fixture.request;
const p = fixture.response.payload;
export const DEMO_RULES_BLOB = "demo-rules";
export const DEMO_SNAPSHOT_BLOB = "demo-snapshot";
export const DEMO_ENCLAVE = "0x" + "e1".repeat(32);
const PCRS: [string, string, string] = ["11".repeat(48), "22".repeat(48), "33".repeat(48)];

const settled: Campaign = {
  id: r.campaign_id,
  coinType: "0x2::sui::SUI",
  organizer: "0x" + "0a".repeat(32),
  mode: r.mode,
  status: Status.SETTLED,
  k: r.k,
  createdAt: r.opened_at - 60_000,
  closesAt: r.closes_at,
  rulesBlob: DEMO_RULES_BLOB,
  rulesHash: toHex(blake2b256(enc.encode(r.rules_json))),
  postId: r.post_id,
  openedAt: r.opened_at,
  prizeKind: PRIZE_COIN,
  prizeType: null,
  pool: 0n,
  deposited: 0,
  perWinner: 150_000_000_000n,
  remainder: 0n,
  unusedPending: false,
  maxEntrants: r.max_entrants,
  maxJudged: r.max_judged,
  maxRepliesRead: r.max_replies_read,
  enclaveVersion: 0,
  snapshot: {
    enclaveId: DEMO_ENCLAVE,
    fetchedAt: Number(p.fetched_at),
    n: p.n,
    repliesSeen: p.replies_seen,
    root: p.root,
    snapshotHash: p.snapshot_hash,
    blobId: DEMO_SNAPSHOT_BLOB,
    linked: p.linked,
    postAuthorId: p.post_author_id,
  },
  winners: [1, 0],
  paid: [true, true],
  source: 0,
  reqs: { depositMist: 0n, objectTypes: [], coinType: null, coinMin: 0n, allowlistRoot: null },
  entries: [],
  depositsHeld: 0n,
  depositsRefunded: 0,
  answersTableId: "0x" + "00".repeat(32),
  sponsorMin: null,
  sponsors: [],
};

const open: Campaign = { ...settled, id: "0x" + "be".repeat(32), status: Status.OPEN, createdAt: Date.now() - 22 * 3600_000, openedAt: Date.now() - 21 * 3600_000, closesAt: Date.now() + 3 * 3600_000, snapshot: null, winners: [], paid: [], pool: 300_000_000_000n };

const draft: Campaign = { ...open, id: "0x" + "d4".repeat(32), status: Status.DRAFT, postId: "0", openedAt: 0, createdAt: Date.now() - 5 * 60_000 };

/** On-chain entries: no X, no enclave. Rules say platform "sui"; who may enter is on the object. */
export const DEMO_ONCHAIN_RULES_BLOB = "demo-onchain-rules";
const onchainRules: RulesV1 = {
  v: 1, platform: "sui", mode: "draw", entry: "transaction", direct_replies_only: false, min_account_age_days: 0, min_followers: 0,
  required_text: [], require_media: false, exclude_author_ids: [], exclude_post_author: true, rubric: null,
};
const onchainRulesText = canonicalRules(onchainRules);
export const SUINS_TYPE_TESTNET = "0x22fa05f21b1ad71442491220bb9338f7b7095fe35000ef88d5400d28523bdd93::suins_registration::SuinsRegistration";
const wallet = (k: number) => "0x" + (0x7000 + k).toString(16).padStart(4, "0").repeat(16);
const onchainBase: Campaign = {
  ...open,
  id: "0x" + "0c".repeat(32),
  postId: "0",
  rulesBlob: DEMO_ONCHAIN_RULES_BLOB,
  rulesHash: toHex(rulesHash(onchainRules)),
  mode: 0,
  k: 3,
  pool: 90_000_000_000n,
  sponsorMin: 100_000_000n,
  sponsors: [
    { address: "0x" + "5b".repeat(32), amount: 15_000_000_000n },
    { address: "0x" + "6c".repeat(32), amount: 5_000_000_000n },
  ],
  source: SOURCE_ONCHAIN,
  reqs: { depositMist: 100_000_000n, objectTypes: [SUINS_TYPE_TESTNET], coinType: null, coinMin: 0n, allowlistRoot: null },
};
const onchainSettled: Campaign = {
  ...onchainBase,
  id: "0x" + "0d".repeat(32),
  status: Status.SETTLED,
  createdAt: Date.now() - 4 * 86_400_000,
  openedAt: Date.now() - 4 * 86_400_000,
  closesAt: Date.now() - 3 * 86_400_000,
  pool: 0n,
  perWinner: 30_000_000_000n,
  entries: Array.from({ length: 42 }, (_, k) => wallet(k)),
  winners: [7, 22, 31],
  paid: [true, true, true],
  depositsRefunded: 42,
};
const all = [draft, open, settled];
const onchainT0 = Date.now();
/** The open on-chain giveaway gains an entry every few seconds, like a live chain would. */
function onchainOpen(): Campaign {
  const n = Math.min(60, 9 + Math.floor((Date.now() - onchainT0) / 4000));
  const entries = Array.from({ length: n }, (_, k) => wallet(100 + k));
  return { ...onchainBase, entries, depositsHeld: BigInt(n) * onchainBase.reqs.depositMist };
}

/** A scripted stream of replies to the open demo giveaway, revealed a few seconds apart from page load. */
const T0 = Date.now();
const SCRIPT: Omit<LiveEntry, "created_at_ms" | "reply_id" | "author_id">[] = [
  { handle: "frostbyte", address: "0x" + "1a".repeat(32), via: "hex", status: "judging" },
  { handle: "moonwalker", address: null, via: null, status: "excluded", code: "MISSING_TEXT" },
  { handle: "yetifan", address: "0x" + "2b".repeat(32), via: "suins:yetifan.sui", status: "judging" },
  { handle: "newacct_22", address: null, via: null, status: "excluded", code: "TOO_YOUNG" },
  { handle: "snowpaw", address: "0x" + "3c".repeat(32), via: "hex", status: "judging" },
  { handle: "frostbyte", address: null, via: null, status: "excluded", code: "DUP_ACCOUNT" },
  { handle: "alpine_ada", address: "0x" + "4d".repeat(32), via: "hex", status: "judging" },
  { handle: "lurker", address: null, via: null, status: "excluded", code: "NO_ADDRESS" },
  { handle: "glacier", address: "0x" + "5e".repeat(32), via: "suins:glacier.sui", status: "judging" },
  { handle: "copycat", address: null, via: null, status: "excluded", code: "DUP_ADDRESS" },
  { handle: "summit", address: "0x" + "6f".repeat(32), via: "hex", status: "judging" },
  { handle: "avalanche", address: "0x" + "70".repeat(32), via: "hex", status: "judging" },
];
const EVERY_MS = 4000;

export class DemoReader implements Reader {
  campaigns = async () => [draft, onchainOpen(), open, settled, onchainSettled];
  async campaign(id: string) {
    const c = [...all, onchainOpen(), onchainSettled].find((x) => x.id === id);
    if (!c) throw new Error("No giveaway with that ID");
    return c;
  }
  organizerCaps = async () => new Map([[draft.id, "0x" + "ca".repeat(32)], [open.id, "0x" + "cb".repeat(32)]]);
  feeMist = async () => 0n;
  enclaveConfig = async (): Promise<EnclaveConfigInfo> => ({ id: "0x" + "ec".repeat(32), name: "chek-enclave", version: 0, pcrs: PCRS });
  enclave = async () => ({ publicKey: fixture.response.public_key, configVersion: 0 });
  async history(id?: string): Promise<History> {
    if (id === onchainSettled.id) {
      return {
        committedDigest: undefined,
        drawnDigest: "DemoDrawOnchain",
        payouts: onchainSettled.winners.map((i, rank) => ({ rank, to: onchainSettled.entries[i]!, amount: "30000000000", objectId: null, digest: `DemoOnchainPay${rank}` })),
      };
    }
    const doc = JSON.parse(fixture.response.snapshot_json) as { entrants: { address: string }[] };
    return {
      committedDigest: "DemoCommit111",
      drawnDigest: "DemoDraw222",
      payouts: settled.winners.map((i, rank) => ({ rank, to: doc.entrants[i]!.address, amount: "150000000000", objectId: null, digest: `DemoPay${rank}` })),
    };
  }
  adminCaps = async () => ({ pcrAdmin: null, adminCap: null });
  async ledger(limit: number): Promise<LedgerRow[]> {
    const org = "0x" + "0a".repeat(32);
    const run = "0x" + "f0".repeat(32);
    const row = (campaignId: string, n: number, kind: string, what: string, role: LedgerRow["role"], sender: string, amountMist: bigint | null = null, to: string | null = null): LedgerRow =>
      ({ digest: `Demo${kind}${n}`, checkpoint: String(900_000 - n), campaignId, kind, what, sender, role, amountMist, to });
    const oc = onchainSettled;
    const rows: LedgerRow[] = [
      ...oc.winners.map((i, k) => row(oc.id, k, "Paid", `Prize #${k + 1} delivered: 30 SUI`, "anyone", run, 30_000_000_000n, oc.entries[i]!)),
      row(oc.id, 10, "Drawn", `Sui Random drew ${oc.winners.length} winners`, "anyone", run),
      ...oc.entries.slice(0, 4).map((e, i) => row(oc.id, 20 + i, "Entered", `Entry #${i + 1}`, "entrant", e, null, e)),
      row(oc.id, 40, "Sponsored", "Sponsor added 15 SUI to the prize", "sponsor", "0x" + "5b".repeat(32), 15_000_000_000n),
      row(oc.id, 39, "Sponsored", "Sponsor added 5 SUI to the prize", "sponsor", "0x" + "6c".repeat(32), 5_000_000_000n),
      row(oc.id, 41, "Opened", "Entries opened", "organizer", org),
      row(oc.id, 42, "Funded", "Prize locked: 70 SUI", "organizer", org, 70_000_000_000n),
      row(oc.id, 43, "Created", "Giveaway created", "organizer", org),
      ...settled.winners.map((_, k) => row(settled.id, 50 + k, "Paid", `Prize #${k + 1} delivered: 150 SUI`, "anyone", run, 150_000_000_000n)),
      row(settled.id, 60, "Drawn", `Sui Random drew ${settled.winners.length} winners`, "anyone", run),
      row(settled.id, 61, "SnapshotCommitted", "Enclave snapshot committed", "anyone", run),
      row(settled.id, 62, "Opened", "Entries opened", "organizer", org),
      row(settled.id, 63, "Funded", "Prize locked: 300 SUI", "organizer", org, 300_000_000_000n),
      row(settled.id, 64, "Created", "Giveaway created", "organizer", org),
    ];
    return rows.slice(0, limit);
  }
  async liveFeed(id: string): Promise<LiveFeed> {
    if (id !== open.id) return { state: "unavailable", reason: "The live feed is for open giveaways." };
    const shown = Math.min(SCRIPT.length, 3 + Math.floor((Date.now() - T0) / EVERY_MS));
    const base = Date.now() - 3 * 3600_000;
    const entries: LiveEntry[] = SCRIPT.slice(0, shown).map((e, k) => ({
      ...e,
      reply_id: String(1994000000000001000n + BigInt(k)),
      author_id: String(5000 + k),
      created_at_ms: k < 3 ? base + k * 1800_000 : T0 + (k - 3) * EVERY_MS,
    }));
    return { state: "live", poll_ms: EVERY_MS, updated_at: Date.now(), closed: false, replies_seen: entries.length, eligible: entries.filter((e) => e.status !== "excluded").length, entries: entries.reverse() };
  }
  ownedOfType = async () => ["0x" + "5e".repeat(32)];
  balance = async () => 10_000_000_000n;
  coinDecimals = async () => 9;
  async blob(id: string) {
    if (id === DEMO_RULES_BLOB) return enc.encode(r.rules_json);
    if (id === DEMO_ONCHAIN_RULES_BLOB) return enc.encode(onchainRulesText);
    if (id === DEMO_SNAPSHOT_BLOB) return enc.encode(fixture.response.snapshot_json);
    throw new Error(`no blob ${id}`);
  }
}
