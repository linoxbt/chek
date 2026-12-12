import { coinWithBalance, Transaction } from "@mysten/sui/transactions";
import { fromHex } from "@chek/core";

export const CLOCK = "0x6";
const enc = new TextEncoder();

export interface ChainIds {
  packageId: string;
  configId: string;
  enclaveConfigId: string;
}

/** On-chain entry requirements, set at creation; the giveaway opens in the same transaction. */
export interface OnchainSetup {
  /** Refundable SUI deposit per entrant, in MIST (0n = none). */
  depositMist: bigint;
  /** Object types entrants must own, e.g. an NFT collection or the SuiNS registration type. */
  objectTypes: string[];
  coin: { type: string; min: bigint } | null;
}

export interface CreateParams {
  mode: 0 | 1;
  k: number;
  closesAt: number;
  rulesBlob: string;
  rulesHash: string;
  feeMist: bigint;
  sender: string;
  /** Present: entries are transactions in the Chek app. Absent: entries are X replies. */
  onchain?: OnchainSetup | undefined;
  /** Let anyone add to a coin prize, in amounts of at least this (smallest units). Absent: no sponsors. */
  sponsorMin?: bigint | undefined;
}

function create(tx: Transaction, ids: ChainIds, p: CreateParams, coinType: string, prizeKind: 0 | 1) {
  const [campaign, cap] = tx.moveCall({
    target: `${ids.packageId}::campaign::create`,
    typeArguments: [coinType],
    arguments: [
      tx.object(ids.configId),
      tx.object(ids.enclaveConfigId),
      coinWithBalance({ balance: p.feeMist }),
      tx.pure.u8(p.mode),
      tx.pure.u16(p.k),
      tx.pure.u64(p.closesAt),
      tx.pure.vector("u8", Array.from(enc.encode(p.rulesBlob))),
      tx.pure.vector("u8", Array.from(fromHex(p.rulesHash))),
      tx.pure.u8(prizeKind),
      tx.object(CLOCK),
    ],
  });
  return { campaign: campaign!, cap: cap! };
}

/** Switches the draft to on-chain entries, adds each requirement, opens entries. Before `share`. */
function setupOnchain(tx: Transaction, ids: ChainIds, p: CreateParams, coinType: string, campaign: ReturnType<Transaction["moveCall"]>[number], cap: ReturnType<Transaction["moveCall"]>[number]) {
  const o = p.onchain;
  if (!o) return;
  const call = (fn: string, typeArguments: string[], extra: Parameters<Transaction["moveCall"]>[0]["arguments"] = []) =>
    tx.moveCall({ target: `${ids.packageId}::campaign::${fn}`, typeArguments, arguments: [campaign, cap, ...(extra ?? [])] });
  call("use_onchain_entries", [coinType]);
  for (const t of o.objectTypes) call("require_object", [coinType, t]);
  if (o.coin) call("require_coin", [coinType, o.coin.type], [tx.pure.u64(o.coin.min)]);
  if (o.depositMist > 0n) call("require_deposit", [coinType], [tx.pure.u64(o.depositMist)]);
  call("open_entries", [coinType], [tx.object(CLOCK)]);
}

/** Create, fund and share in one transaction (one signature), then hand the cap to the organizer. */
export function createCoinGiveawayTx(ids: ChainIds, p: CreateParams, coinType: string, amount: bigint): Transaction {
  const tx = new Transaction();
  tx.setSender(p.sender);
  const { campaign, cap } = create(tx, ids, p, coinType, 0);
  tx.moveCall({
    target: `${ids.packageId}::campaign::fund_coin`,
    typeArguments: [coinType],
    arguments: [campaign, cap, coinWithBalance({ type: coinType, balance: amount })],
  });
  if (p.sponsorMin !== undefined && p.sponsorMin > 0n) {
    tx.moveCall({ target: `${ids.packageId}::campaign::allow_sponsors`, typeArguments: [coinType], arguments: [campaign, cap, tx.pure.u64(p.sponsorMin)] });
  }
  setupOnchain(tx, ids, p, coinType, campaign, cap);
  tx.moveCall({ target: `${ids.packageId}::campaign::share`, typeArguments: [coinType], arguments: [campaign] });
  tx.transferObjects([cap], p.sender);
  return tx;
}

/** Object prizes: one deposit per object, in rank order (slot r is rank r's prize). */
export function createObjectGiveawayTx(ids: ChainIds, p: CreateParams, prizeType: string, objectIds: string[]): Transaction {
  if (objectIds.length !== p.k) throw new Error(`deposit exactly ${p.k} objects`);
  const tx = new Transaction();
  tx.setSender(p.sender);
  const { campaign, cap } = create(tx, ids, p, "0x2::sui::SUI", 1);
  for (const id of objectIds) {
    tx.moveCall({
      target: `${ids.packageId}::campaign::deposit_object`,
      typeArguments: ["0x2::sui::SUI", prizeType],
      arguments: [campaign, cap, tx.object(id)],
    });
  }
  setupOnchain(tx, ids, p, "0x2::sui::SUI", campaign, cap);
  tx.moveCall({ target: `${ids.packageId}::campaign::share`, typeArguments: ["0x2::sui::SUI"], arguments: [campaign] });
  tx.transferObjects([cap], p.sender);
  return tx;
}

export function openTx(ids: ChainIds, campaignId: string, coinType: string, capId: string, postId: string): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${ids.packageId}::campaign::open`,
    typeArguments: [coinType],
    arguments: [tx.object(campaignId), tx.object(capId), tx.pure.u64(postId), tx.object(CLOCK)],
  });
  return tx;
}

export function cancelTx(ids: ChainIds, campaignId: string, coinType: string, capId: string): Transaction {
  const tx = new Transaction();
  tx.moveCall({ target: `${ids.packageId}::campaign::cancel`, typeArguments: [coinType], arguments: [tx.object(campaignId), tx.object(capId)] });
  return tx;
}

/** A wallet's entry: prove each requirement, lock the deposit, enter — one transaction. */
/** Adds `amount` (smallest units of the prize coin) to an open giveaway's prize. Refunded to the sponsor if the prize is. */
export function sponsorTx(ids: Pick<ChainIds, "packageId">, campaignId: string, coinType: string, sender: string, amount: bigint): Transaction {
  const tx = new Transaction();
  tx.setSender(sender);
  tx.moveCall({
    target: `${ids.packageId}::campaign::sponsor`,
    typeArguments: [coinType],
    arguments: [tx.object(campaignId), coinWithBalance({ type: coinType, balance: amount }), tx.object(CLOCK)],
  });
  return tx;
}

export interface EntryParams {
  campaignId: string;
  coinType: string;
  sender: string;
  /** One owned object per required type, in the campaign's order. */
  objectIds: { type: string; id: string }[];
  coin: { type: string; min: bigint } | null;
  depositMist: bigint;
  /** Judged Draw entry text (empty for a Random Draw). */
  answer: string;
}

export function enterTx(ids: Pick<ChainIds, "packageId">, p: EntryParams): Transaction {
  const tx = new Transaction();
  tx.setSender(p.sender);
  const target = (fn: string) => `${ids.packageId}::campaign::${fn}` as const;
  const campaign = tx.object(p.campaignId);
  const [ticket] = tx.moveCall({ target: target("begin_entry"), typeArguments: [p.coinType], arguments: [campaign] });
  for (const o of p.objectIds) {
    tx.moveCall({ target: target("prove_object"), typeArguments: [p.coinType, o.type], arguments: [ticket!, campaign, tx.object(o.id)] });
  }
  if (p.coin) {
    // Gather at least the minimum into one coin, show it, and hand it straight back.
    const held = coinWithBalance({ type: p.coin.type, balance: p.coin.min });
    tx.moveCall({ target: target("prove_coin"), typeArguments: [p.coinType, p.coin.type], arguments: [ticket!, campaign, held] });
    tx.transferObjects([held], p.sender);
  }
  const deposit =
    p.depositMist > 0n
      ? coinWithBalance({ balance: p.depositMist })
      : tx.moveCall({ target: "0x2::coin::zero", typeArguments: ["0x2::sui::SUI"] })[0]!;
  tx.moveCall({
    target: target("enter"),
    typeArguments: [p.coinType],
    arguments: [campaign, ticket!, deposit, tx.pure.vector("u8", Array.from(enc.encode(p.answer))), tx.object(CLOCK)],
  });
  return tx;
}
