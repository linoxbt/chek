import { describe, expect, it } from "vitest";
import { bcs } from "@mysten/sui/bcs";
import { ledgerRow } from "../src/lib/ledger.ts";

const C = "0x" + "11".repeat(32);
const W = "0x" + "22".repeat(32);
const ev = (kind: string, bytes: Uint8Array) => ({ eventType: `0xabc::campaign::${kind}<0x2::sui::SUI>`, bcs: bytes, sender: "0x" + "33".repeat(32), transactionDigest: "D1", checkpoint: "7" });

describe("ledgerRow", () => {
  it("reads a payout", () => {
    const Paid = bcs.struct("Paid", { campaign_id: bcs.Address, rank: bcs.u16(), to: bcs.Address, amount: bcs.u64(), object_id: bcs.option(bcs.Address) });
    const r = ledgerRow(ev("Paid", Paid.serialize({ campaign_id: C, rank: 1, to: W, amount: 1_500_000_000n, object_id: null }).toBytes()));
    expect(r).toMatchObject({ campaignId: C, kind: "Paid", role: "anyone", what: "Prize #2 delivered: 1.5 SUI", amountMist: 1_500_000_000n, to: W });
  });
  it("labels sponsors and entrants", () => {
    const S = bcs.struct("Sponsored", { campaign_id: bcs.Address, sponsor: bcs.Address, amount: bcs.u64() });
    expect(ledgerRow(ev("Sponsored", S.serialize({ campaign_id: C, sponsor: W, amount: 5_000_000_000n }).toBytes()))).toMatchObject({ role: "sponsor", what: "Sponsor added 5 SUI to the prize" });
    const E = bcs.struct("Entered", { campaign_id: bcs.Address, index: bcs.u32(), entrant: bcs.Address });
    expect(ledgerRow(ev("Entered", E.serialize({ campaign_id: C, index: 0, entrant: W }).toBytes()))).toMatchObject({ role: "entrant", what: "Entry #1", to: W });
  });
  it("keeps unknown or malformed events as a plain row", () => {
    const r = ledgerRow(ev("Funded", new Uint8Array(32).fill(0x11)));
    expect(r).toMatchObject({ campaignId: C, kind: "Funded", what: "Funded" });
  });
});
