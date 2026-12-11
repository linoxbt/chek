import { describe, expect, it } from "vitest";
import { blake2b256, toHex } from "@chek/core";
import { MAX_RULES_BYTES, RulesUploader } from "../src/rules-upload.ts";
import { fixture, MemoryBlobs } from "./world.ts";

const enc = new TextEncoder();
const RULES = enc.encode(fixture.request.rules_json);

describe("POST /rules", () => {
  it("stores canonical rules and returns the blob ID and hash", async () => {
    const blobs = new MemoryBlobs();
    const r = await new RulesUploader(blobs).upload("1.1.1.1", RULES);
    expect(r.status).toBe(200);
    if (r.status !== 200) return;
    expect(r.body.rulesHash).toBe(toHex(blake2b256(RULES)));
    expect(blobs.blobs.get(r.body.blobId)).toEqual(RULES);
  });

  it("refuses anything that isn't canonical Chek rules", async () => {
    const u = new RulesUploader(new MemoryBlobs());
    expect((await u.upload("1.1.1.1", enc.encode("hello"))).status).toBe(400);
    const pretty = enc.encode(JSON.stringify(JSON.parse(fixture.request.rules_json), null, 2));
    expect((await u.upload("1.1.1.1", pretty)).status).toBe(400);
    expect((await u.upload("1.1.1.1", new Uint8Array(MAX_RULES_BYTES + 1))).status).toBe(413);
  });

  it("rate-limits each address", async () => {
    let t = 0;
    const u = new RulesUploader(new MemoryBlobs(), { perWindow: 2, windowMs: 1000 }, () => t);
    expect((await u.upload("ip", RULES)).status).toBe(200);
    expect((await u.upload("ip", RULES)).status).toBe(200);
    expect((await u.upload("ip", RULES)).status).toBe(429);
    expect((await u.upload("other", RULES)).status).toBe(200);
    t = 1001;
    expect((await u.upload("ip", RULES)).status).toBe(200);
  });
});
