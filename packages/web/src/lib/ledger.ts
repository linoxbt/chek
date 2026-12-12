import { bcs } from "@mysten/sui/bcs";
import { toHex } from "@chek/core";

/** One Chek event, in plain words: what happened, to which giveaway, who sent it, and the transaction. */
export interface LedgerRow {
  digest: string;
  checkpoint: string;
  campaignId: string;
  kind: string;
  what: string;
  /** Who sent the transaction, and in what role. */
  sender: string;
  role: "organizer" | "entrant" | "sponsor" | "anyone";
  amountMist: bigint | null;
  to: string | null;
}

const Id = bcs.Address;
const Funded = bcs.struct("Funded", { campaign_id: Id, amount: bcs.u64(), objects: bcs.u16() });
const Sponsored = bcs.struct("Sponsored", { campaign_id: Id, sponsor: Id, amount: bcs.u64() });
const Entered = bcs.struct("Entered", { campaign_id: Id, index: bcs.u32(), entrant: Id });
const Drawn = bcs.struct("Drawn", { campaign_id: Id, winners: bcs.vector(bcs.u32()) });
const Paid = bcs.struct("Paid", { campaign_id: Id, rank: bcs.u16(), to: Id, amount: bcs.u64(), object_id: bcs.option(Id) });
const Reclaimed = bcs.struct("Reclaimed", { campaign_id: Id, to: Id, amount: bcs.u64(), objects: bcs.u16() });
const Refunded = bcs.struct("DepositsRefunded", { campaign_id: Id, from: bcs.u32(), count: bcs.u32(), amount_each: bcs.u64() });
const Committed = bcs.struct("SnapshotCommitted", {
  campaign_id: Id,
  enclave_id: Id,
  n: bcs.u32(),
  replies_seen: bcs.u32(),
  root: bcs.vector(bcs.u8()),
  snapshot_hash: bcs.vector(bcs.u8()),
  blob_id: bcs.vector(bcs.u8()),
  linked: bcs.bool(),
  request_counter: bcs.u64(),
});

export interface RawEvent {
  eventType: string;
  bcs: Uint8Array;
  sender: string;
  transactionDigest: string;
  checkpoint: string;
}

const sui = (m: bigint) => {
  const w = m / 1_000_000_000n;
  const f = (m % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return f ? `${w}.${f}` : `${w}`;
};

/** Decodes one `campaign` module event; unknown kinds still get a row. */
export function ledgerRow(e: RawEvent): LedgerRow {
  const kind = e.eventType.split("<")[0]!.split("::").at(-1)!;
  const base = { digest: e.transactionDigest, checkpoint: e.checkpoint, campaignId: `0x${toHex(e.bcs.slice(0, 32))}`, kind, sender: e.sender, amountMist: null, to: null };
  try {
    switch (kind) {
      case "Created":
        return { ...base, role: "organizer", what: "Giveaway created" };
      case "Funded": {
        const f = Funded.parse(e.bcs);
        return { ...base, role: "organizer", what: f.objects ? `Prize locked: ${f.objects} object${f.objects === 1 ? "" : "s"}` : `Prize locked: ${sui(BigInt(f.amount))} SUI`, amountMist: f.objects ? null : BigInt(f.amount) };
      }
      case "Sponsored": {
        const s = Sponsored.parse(e.bcs);
        return { ...base, role: "sponsor", what: `Sponsor added ${sui(BigInt(s.amount))} SUI to the prize`, amountMist: BigInt(s.amount) };
      }
      case "Opened":
        return { ...base, role: "organizer", what: "Entries opened" };
      case "Cancelled":
        return { ...base, role: "organizer", what: "Cancelled before opening" };
      case "Entered": {
        const x = Entered.parse(e.bcs);
        return { ...base, role: "entrant", what: `Entry #${x.index + 1}`, to: x.entrant };
      }
      case "SnapshotCommitted": {
        const c = Committed.parse(e.bcs);
        return { ...base, role: "anyone", what: `Enclave snapshot committed: ${c.n} entrants of ${c.replies_seen}` };
      }
      case "Drawn": {
        const d = Drawn.parse(e.bcs);
        return { ...base, role: "anyone", what: `Sui Random drew ${d.winners.length} winner${d.winners.length === 1 ? "" : "s"}` };
      }
      case "Paid": {
        const p = Paid.parse(e.bcs);
        return { ...base, role: "anyone", what: p.object_id ? `Prize #${p.rank + 1} delivered (object)` : `Prize #${p.rank + 1} delivered: ${sui(BigInt(p.amount))} SUI`, amountMist: p.object_id ? null : BigInt(p.amount), to: p.to };
      }
      case "Reclaimed": {
        const r = Reclaimed.parse(e.bcs);
        return { ...base, role: "anyone", what: r.objects ? `Returned ${r.objects} object${r.objects === 1 ? "" : "s"}` : `Returned ${sui(BigInt(r.amount))} SUI`, amountMist: r.objects ? null : BigInt(r.amount), to: r.to };
      }
      case "DepositsRefunded": {
        const r = Refunded.parse(e.bcs);
        return { ...base, role: "anyone", what: `Deposits returned to ${r.count} entrant${r.count === 1 ? "" : "s"}`, amountMist: BigInt(r.amount_each) * BigInt(r.count) };
      }
      case "Expired":
        return { ...base, role: "anyone", what: "Expired: no snapshot in time, prize refunded" };
    }
  } catch {
    /* fall through */
  }
  return { ...base, role: "anyone", what: kind };
}
