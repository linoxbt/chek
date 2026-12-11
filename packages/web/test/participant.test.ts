import { describe, expect, it } from "vitest";
import fixture from "../../../fixtures/snapshot-e2e.json";
import { DemoReader } from "../src/lib/demo.ts";
import { describeRules, findEntries, parseIdentity, parseQuery, replyIntentUrl, replyText } from "../src/lib/participant.ts";
import type { RulesV1 } from "@chek/core";

const rules = JSON.parse(fixture.request.rules_json) as RulesV1;
const ADDR = "0x" + "ab".repeat(32);

describe("rules checklist", () => {
  it("lists what the sample Judged Draw asks for", () => {
    const t = describeRules(rules).map((r) => r.text);
    expect(t).toContain("Reply directly to the giveaway post");
    expect(t).toContain("Include “#Yeti”");
    expect(t).toContain("Use an X account at least 30 days old");
    expect(t).toContain("Have at least 10 followers");
    expect(t).toContain("Meet the judge's rubric");
    expect(t).not.toContain("Attach an image or video");
  });
});

describe("identity, like the enclave reads it", () => {
  it("accepts full addresses and valid SuiNS names", () => {
    expect(parseIdentity(ADDR.toUpperCase().replace("0X", "0x"))).toEqual({ ok: true, id: { kind: "address", value: ADDR } });
    expect(parseIdentity("@Yeti.sui")).toEqual({ ok: true, id: { kind: "suins", value: "yeti.sui" } });
    expect(parseIdentity("blue.yeti.sui")).toMatchObject({ ok: true });
  });
  it("explains what's wrong otherwise", () => {
    expect(parseIdentity("0x2")).toMatchObject({ ok: false, error: expect.stringMatching(/64 hex digits/) });
    expect(parseIdentity("ab.sui")).toMatchObject({ ok: false, error: expect.stringMatching(/3 characters/) });
    expect(parseIdentity("yeti")).toMatchObject({ ok: false });
    expect(parseIdentity("")).toMatchObject({ ok: false });
  });
});

describe("reply composer", () => {
  it("adds required words that aren't there yet, once", () => {
    expect(replyText({ kind: "suins", value: "yeti.sui" }, rules)).toBe("yeti.sui #Yeti");
    expect(replyText({ kind: "suins", value: "yeti.sui" }, rules, "gm #yeti")).toBe("gm #yeti yeti.sui");
  });
  it("opens X as a reply to the post", () => {
    expect(replyIntentUrl("1994", "a b")).toBe("https://x.com/intent/post?in_reply_to=1994&text=a%20b");
  });
});

describe("my entries", () => {
  it("parses addresses and handles", () => {
    expect(parseQuery("@User23")).toEqual({ handle: "user23" });
    expect(parseQuery("0x2")).toEqual({ address: "0x" + "0".repeat(63) + "2" });
    expect(parseQuery("not a handle!")).toBeNull();
  });
  it("finds a win with its payout, by handle or address", async () => {
    const r = new DemoReader();
    const byHandle = await findEntries(r, { handle: "user23" });
    expect(byHandle).toHaveLength(1);
    expect(byHandle[0]).toMatchObject({ rank: 1, paid: true, payoutDigest: "DemoPay0" });
    const byAddr = await findEntries(r, { address: "0x" + "aa".repeat(32) });
    expect(byAddr[0]).toMatchObject({ rank: 2, paid: true, payoutDigest: "DemoPay1" });
    expect(await findEntries(r, { handle: "nobody" })).toEqual([]);
  });
});
