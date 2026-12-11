import { describe, expect, it } from "vitest";
import { blake2b256, SOURCE_ONCHAIN, Status, toHex, type Reply, type RulesV1 } from "@chek/core";
import { LiveFeed, parseRecentPage, rulesFromBlob, type Names, type XRecent } from "../src/live.ts";
import { campaign, fixture } from "./world.ts";

const rules = JSON.parse(fixture.request.rules_json) as RulesV1; // judged, "#Yeti", 30 days, 10 followers
const drawRules: RulesV1 = { ...rules, mode: "draw", rubric: null };
const OPEN = campaign({ status: Status.OPEN });
const POST = OPEN.postId;
const OLD = OPEN.openedAt - 400 * 86_400_000;
const A = (n: number) => "0x" + n.toString(16).padStart(2, "0").repeat(32);

let nextId = 2_000_000_000_000_000_000n;
function reply(text: string, author: { id: string; handle: string; followers?: number; created?: number }, over: Partial<Reply> = {}): Reply {
  nextId += 1n;
  return {
    reply_id: nextId.toString(),
    parent_id: POST,
    created_at_ms: OPEN.openedAt + 60_000,
    text,
    has_media: false,
    author: { id: author.id, handle: author.handle, created_at_ms: author.created ?? OLD, followers: author.followers ?? 100 },
    ...over,
  };
}

class FakeX implements XRecent {
  batches: Reply[][] = [];
  calls: (string | null)[] = [];
  async postAuthor() {
    return "999";
  }
  async repliesSince(_post: string, since: string | null) {
    this.calls.push(since);
    const replies = this.batches.shift() ?? [];
    const newest = replies.reduce<string | null>((m, r) => (m === null || BigInt(r.reply_id) > BigInt(m) ? r.reply_id : m), since);
    return { replies, newest };
  }
}
const names: Names = { resolve: async (n) => (n === "yeti.sui" ? A(7) : null) };

function feed(x: FakeX, r: RulesV1, now = OPEN.openedAt + 3600_000) {
  return new LiveFeed({ x, names, campaign: async () => OPEN, rules: async () => r, now: () => now }, null);
}

describe("live feed", () => {
  it("never calls X for a giveaway whose entries are on-chain", async () => {
    const x = new FakeX();
    const onchain = { ...OPEN, source: SOURCE_ONCHAIN, postId: "0" };
    const f = new LiveFeed({ x, names, campaign: async () => onchain, rules: async () => drawRules, now: () => OPEN.openedAt + 3600_000 }, null);
    expect(await f.tick([OPEN.id])).toEqual([]);
    expect(x.calls).toEqual([]);
  });
  it("adds replies as they arrive, polling incrementally", async () => {
    const x = new FakeX();
    x.batches = [[reply(`gm #Yeti ${A(1)}`, { id: "1", handle: "ann" })], [reply("#yeti yeti.sui", { id: "2", handle: "bo" })]];
    const f = feed(x, drawRules);
    await f.tick([OPEN.id]);
    expect((await f.view(OPEN.id))!.entries.map((e) => e.handle)).toEqual(["ann"]);
    await f.tick([OPEN.id]);
    const v = (await f.view(OPEN.id))!;
    expect(x.calls[1]).not.toBeNull(); // second poll asks only for newer replies
    expect(v.eligible).toBe(2);
    expect(v.entries.find((e) => e.handle === "bo")).toMatchObject({ status: "eligible", address: A(7), via: "suins:yeti.sui" });
    expect(v.provisional).toBe(true);
  });

  it("applies the rules like the enclave: missing text, no address, duplicates, young accounts", async () => {
    const x = new FakeX();
    x.batches = [[
      reply(`no hashtag ${A(1)}`, { id: "1", handle: "a" }),
      reply("#Yeti but no address", { id: "2", handle: "b" }),
      reply(`#Yeti ${A(3)}`, { id: "3", handle: "c" }),
      reply(`#Yeti again ${A(4)}`, { id: "3", handle: "c" }),
      reply(`#Yeti ${A(3)}`, { id: "5", handle: "e" }),
      reply(`#Yeti ${A(6)}`, { id: "6", handle: "f", created: OPEN.closesAt - 86_400_000 }),
      reply(`#Yeti nobody.sui`, { id: "8", handle: "h" }),
    ]];
    const f = feed(x, drawRules);
    await f.tick([OPEN.id]);
    const codes = Object.fromEntries((await f.view(OPEN.id))!.entries.map((e) => [e.handle + e.reply_id.slice(-1), e.code ?? e.status]));
    expect(Object.values(codes).sort()).toEqual(["DUP_ACCOUNT", "DUP_ADDRESS", "MISSING_TEXT", "NO_ADDRESS", "SUINS_UNRESOLVED", "TOO_YOUNG", "eligible"].sort());
  });

  it("marks entries 'judging' in a Judged Draw: the AI only runs at close, in the enclave", async () => {
    const x = new FakeX();
    x.batches = [[reply(`#Yeti ${A(1)}`, { id: "1", handle: "ann" })]];
    const f = feed(x, rules);
    await f.tick([OPEN.id]);
    expect((await f.view(OPEN.id))!.entries[0]).toMatchObject({ status: "judging" });
  });

  it("stops polling once the giveaway has closed", async () => {
    const x = new FakeX();
    const f = feed(x, drawRules, OPEN.closesAt + 60_000);
    await f.tick([OPEN.id]);
    expect((await f.view(OPEN.id))!.closed).toBe(true);
    await f.tick([OPEN.id]);
    expect(x.calls).toHaveLength(1);
  });

  it("refuses rules that don't match the on-chain hash", async () => {
    const text = fixture.request.rules_json;
    const get = async () => new TextEncoder().encode(text);
    const good = campaign({ rulesHash: toHex(blake2b256(new TextEncoder().encode(text))) });
    await expect(rulesFromBlob(get)(good)).resolves.toMatchObject({ mode: "judged" });
    await expect(rulesFromBlob(get)(campaign({ rulesHash: "00".repeat(32) }))).rejects.toThrow(/rules_hash/);
  });
});

describe("X recent-search parsing", () => {
  it("reads replies, parents, media and authors like the enclave", () => {
    const page = parseRecentPage({
      data: [
        { id: "11", author_id: "7", created_at: "2026-12-01T10:00:00.000Z", text: "#Yeti &amp; me", referenced_tweets: [{ type: "replied_to", id: "10" }], attachments: { media_keys: ["m1"] } },
        { id: "12", author_id: "8", created_at: "2026-12-01T10:01:00.000Z", text: "hi" },
      ],
      includes: { users: [{ id: "7", username: "yeti", created_at: "2020-01-01T00:00:00.000Z", public_metrics: { followers_count: 42 } }] },
      meta: { next_token: "n2" },
    });
    expect(page.next).toBe("n2");
    expect(page.replies[0]).toMatchObject({ reply_id: "11", parent_id: "10", text: "#Yeti & me", has_media: true, author: { handle: "yeti", followers: 42 } });
    expect(page.replies[1]).toMatchObject({ parent_id: null, has_media: false, author: { handle: "", followers: 0, created_at_ms: Number.MAX_SAFE_INTEGER } });
  });
});
