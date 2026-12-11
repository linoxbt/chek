import { describe, expect, it } from "vitest";
import { blake2b256, canonicalize, MerkleTree, Status, toHex, type SnapshotDocument } from "@chek/core";
import { DemoReader, DEMO_SNAPSHOT_BLOB } from "../src/lib/demo.ts";
import { lookupEntrant, verifyCampaign } from "../src/lib/verify-page.ts";
import fixture from "../../../fixtures/snapshot-e2e.json";

const SETTLED = fixture.request.campaign_id;
const enc = new TextEncoder();

/** A DemoReader with one thing changed. */
function tampered(patch: (r: DemoReader) => void) {
  const r = new DemoReader();
  patch(r);
  return r;
}

describe("verifyCampaign", () => {
  it("passes every check on the demo Judged Draw", async () => {
    const rep = await verifyCampaign(new DemoReader(), SETTLED);
    expect(rep.checks.filter((c) => c.state !== "pass")).toEqual([]);
    expect(rep.checks.map((c) => c.id)).toEqual(["rules", "mode", "enclave", "signature", "doc-hash", "doc-canonical", "doc-fields", "root", "linked", "rubric", "draw", "payouts"]);
    expect(rep.ok).toBe(true);
    expect(rep.winners.map((w) => w.entrant?.handle)).toEqual(["user23", "user21"]);
    expect(rep.winners.every((w) => w.proofOk)).toBe(true);
  });

  it("an open giveaway has no snapshot yet and nothing failing", async () => {
    const r = new DemoReader();
    const open = (await r.campaigns()).find((c) => c.status === Status.OPEN && c.source === 0)!;
    const rep = await verifyCampaign(r, open.id);
    expect(rep.ok).toBe(true);
    expect(rep.checks.at(-1)).toMatchObject({ id: "snapshot", state: "pending" });
  });

  it("an on-chain Random Draw verifies from the giveaway object alone", async () => {
    const r = new DemoReader();
    const all = await r.campaigns();
    const open = all.find((c) => c.status === Status.OPEN && c.source === 1)!;
    const live = await verifyCampaign(r, open.id);
    expect(live.ok).toBe(true);
    expect(live.checks.map((c) => [c.id, c.state])).toEqual([["rules", "pass"], ["mode", "pass"], ["entries", "pass"], ["draw", "pending"]]);
    const settled = all.find((c) => c.status === Status.SETTLED && c.source === 1)!;
    const done = await verifyCampaign(r, settled.id);
    expect(done.ok).toBe(true);
    expect(done.checks.map((c) => c.state)).toEqual(["pass", "pass", "pass", "pass", "pass"]);
    expect(done.winners.map((w) => w.entrant?.address)).toEqual(settled.winners.map((i) => settled.entries[i]));
  });

  it("an on-chain payout to the wrong wallet fails", async () => {
    const r = new DemoReader();
    const settled = (await r.campaigns()).find((c) => c.status === Status.SETTLED && c.source === 1)!;
    const orig = r.history.bind(r);
    r.history = async (id?: string) => {
      const h = await orig(id);
      return { ...h, payouts: h.payouts.map((p, k) => (k === 0 ? { ...p, to: "0x" + "ee".repeat(32) } : p)) };
    };
    const rep = await verifyCampaign(r, settled.id);
    expect(rep.ok).toBe(false);
    expect(rep.checks.find((c) => c.id === "payouts")?.state).toBe("fail");
  });

  it("an on-chain Judged Draw checks the enclave's list against the entry list", async () => {
    // Re-express the demo Judged Draw as on-chain entries: author_id becomes the entry index.
    const base = new DemoReader();
    const doc = JSON.parse(new TextDecoder().decode(await base.blob(DEMO_SNAPSHOT_BLOB))) as SnapshotDocument;
    const n = doc.entrants.length;
    const entries = [...doc.entrants.map((e) => e.address), ...doc.excluded.map((_, k) => "0x" + (k + 1).toString(16).padStart(64, "0"))];
    const onchainDoc: SnapshotDocument = {
      ...doc,
      post_id: "0",
      post_author_id: "0",
      linked: true,
      replies_seen: entries.length,
      entrants: doc.entrants.map((e, k) => ({ ...e, reply_id: String(k), author_id: String(k), handle: "", via: "onchain" })),
      excluded: doc.excluded.map((x, k) => ({ ...x, reply_id: String(n + k), author_id: String(n + k) })),
    };
    const make = (d: SnapshotDocument, wallets: string[]) => {
      const text = canonicalize(d);
      const root = toHex(new MerkleTree(d.entrants.map((e) => ({ i: e.i, author_id: e.author_id, address: e.address }))).root);
      return tampered((r) => {
        const camp = r.campaign.bind(r);
        r.campaign = async (id) => {
          const c = await camp(id);
          if (id !== SETTLED || !c.snapshot) return c;
          return { ...c, source: 1, postId: "0", entries: wallets, snapshot: { ...c.snapshot, root, snapshotHash: toHex(blake2b256(enc.encode(text))), repliesSeen: wallets.length, postAuthorId: "0", linked: true } };
        };
        const blob = r.blob.bind(r);
        r.blob = async (id) => (id === DEMO_SNAPSHOT_BLOB ? enc.encode(text) : blob(id));
      });
    };
    const good = await verifyCampaign(make(onchainDoc, entries), SETTLED);
    expect(good.checks.filter((c) => c.state !== "pass")).toEqual([]);
    expect(good.checks.map((c) => c.id)).toContain("entries");
    expect(good.checks.map((c) => c.id)).not.toContain("linked");
    // The enclave passed a wallet that is not the one recorded at that entry number.
    const swapped = [...entries];
    swapped[0] = "0x" + "ee".repeat(32);
    const bad = await verifyCampaign(make(onchainDoc, swapped), SETTLED);
    expect(bad.checks.find((c) => c.id === "entries")?.state).toBe("fail");
    // An entry the enclave never accounted for.
    const extra = await verifyCampaign(make(onchainDoc, [...entries, "0x" + "ab".repeat(32)]), SETTLED);
    expect(extra.checks.find((c) => c.id === "entries")?.state).toBe("fail");
  });

  it("fails when the snapshot file on Walrus was changed", async () => {
    const r = tampered((x) => {
      const orig = x.blob.bind(x);
      x.blob = async (id) => (id === DEMO_SNAPSHOT_BLOB ? enc.encode(new TextDecoder().decode(await orig(id)).replace("user21", "userXX")) : orig(id));
    });
    const rep = await verifyCampaign(r, SETTLED);
    expect(rep.ok).toBe(false);
    expect(rep.checks.find((c) => c.id === "doc-hash")!.state).toBe("fail");
  });

  it("fails when the rules on Walrus differ from the hash", async () => {
    const r = tampered((x) => {
      const orig = x.blob.bind(x);
      x.blob = async (id) => (id === DEMO_SNAPSHOT_BLOB ? orig(id) : enc.encode(new TextDecoder().decode(await orig(id)).replace('"min_followers":', '"min_followers":1')));
    });
    const rep = await verifyCampaign(r, SETTLED);
    expect(rep.checks.find((c) => c.id === "rules")!.state).toBe("fail");
  });

  it("fails when the enclave is on another version than the pin", async () => {
    const r = tampered((x) => {
      x.enclave = async () => ({ publicKey: fixture.response.public_key, configVersion: 1 });
    });
    expect((await verifyCampaign(r, SETTLED)).checks.find((c) => c.id === "enclave")!.state).toBe("fail");
  });

  it("fails when a payout went somewhere else", async () => {
    const r = tampered((x) => {
      const orig = x.history.bind(x);
      x.history = async () => {
        const h = await orig();
        h.payouts[0]!.to = "0x" + "ff".repeat(32);
        return h;
      };
    });
    expect((await verifyCampaign(r, SETTLED)).checks.find((c) => c.id === "payouts")!.state).toBe("fail");
  });
});

describe("lookupEntrant", () => {
  const doc = JSON.parse(fixture.response.snapshot_json);
  it("finds by handle, address and reply link", () => {
    expect(lookupEntrant(doc, [1, 0], "@User23")).toMatchObject({ kind: "entrant", winnerRank: 1 });
    expect(lookupEntrant(doc, [1], "0x" + "aa".repeat(32))).toMatchObject({ kind: "entrant", winnerRank: null });
    expect(lookupEntrant(doc, [], "https://x.com/user21/status/1994000000000000001")).toMatchObject({ kind: "entrant" });
  });
  it("explains an excluded reply", () => {
    expect(lookupEntrant(doc, [], "https://x.com/a/status/1994000000000000002")).toEqual({ kind: "excluded", replyId: "1994000000000000002", code: "AI_FAIL", text: "no drawing" });
    expect(lookupEntrant(doc, [], "1994000000000000004")).toMatchObject({ code: "SUINS_UNRESOLVED", text: "The SuiNS name did not resolve to an address." });
    expect(lookupEntrant(doc, [], "nobody")).toEqual({ kind: "none" });
  });
});
