import { afterEach, describe, expect, it, vi } from "vitest";
import { WalrusHttp } from "../src/adapters.ts";

const ok = (blobId: string) => new Response(JSON.stringify({ newlyCreated: { blobObject: { blobId } } }), { status: 200 });
const noSleep = async () => {};

afterEach(() => vi.unstubAllGlobals());

describe("WalrusHttp.put", () => {
  it("retries a rate-limited publisher after backing off", async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response("", { status: 429 })).mockResolvedValueOnce(ok("B1"));
    vi.stubGlobal("fetch", f);
    expect(await new WalrusHttp("https://p1", "https://a", 1, [5], noSleep).put(new Uint8Array([1]))).toBe("B1");
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("falls back to the next publisher in the list", async () => {
    const f = vi.fn(async (url: string) => (url.startsWith("https://p1") ? new Response("", { status: 503 }) : ok("B2")));
    vi.stubGlobal("fetch", f);
    expect(await new WalrusHttp("https://p1, https://p2/", "https://a", 1, [], noSleep).put(new Uint8Array([1]))).toBe("B2");
    expect(f.mock.calls.map((c) => String(c[0]))).toEqual(["https://p1/v1/blobs?epochs=1", "https://p2/v1/blobs?epochs=1"]);
  });
  it("gives up with the last error, and does not retry a bad request", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 429 })));
    await expect(new WalrusHttp("https://p1", "https://a", 1, [1, 1], noSleep).put(new Uint8Array([1]))).rejects.toThrow("HTTP 429");
    const bad = vi.fn().mockResolvedValue(new Response("", { status: 413 }));
    vi.stubGlobal("fetch", bad);
    await expect(new WalrusHttp("https://p1,https://p2", "https://a", 1, [1], noSleep).put(new Uint8Array([1]))).rejects.toThrow("HTTP 413");
    expect(bad).toHaveBeenCalledTimes(1);
  });
});
