import { describe, expect, it } from "vitest";
import { Serial } from "../src/serial.ts";
import { loadConfig } from "../src/config.ts";

describe("Serial", () => {
  it("runs jobs one at a time, in order", async () => {
    const s = new Serial();
    const seen: string[] = [];
    const job = (name: string, ms: number) => () =>
      new Promise<string>((r) => {
        seen.push(`start ${name}`);
        setTimeout(() => (seen.push(`end ${name}`), r(name)), ms);
      });
    const out = await Promise.all([s.run(job("a", 20)), s.run(job("b", 1)), s.run(job("c", 5))]);
    expect(out).toEqual(["a", "b", "c"]);
    expect(seen).toEqual(["start a", "end a", "start b", "end b", "start c", "end c"]);
  });

  it("keeps going after a job fails", async () => {
    const s = new Serial();
    const failed = s.run(() => Promise.reject(new Error("boom")));
    const next = s.run(() => Promise.resolve(7));
    await expect(failed).rejects.toThrow("boom");
    await expect(next).resolves.toBe(7);
  });
});

describe("Walrus config", () => {
  it("stores blobs with the runner's wallet by default, through the network's upload relay", () => {
    const t = loadConfig({ PACKAGE_ID: "0x1" });
    expect(t.walrusMode).toBe("sdk");
    expect(t.walrusRelay).toBe("https://upload-relay.testnet.walrus.space");
    const m = loadConfig({ PACKAGE_ID: "0x1", NETWORK: "mainnet" });
    expect(m.walrusRelay).toBe("https://upload-relay.mainnet.walrus.space");
    expect(m.walrusPublisher).toBe("");
  });

  it("still needs a publisher on Mainnet in http mode", () => {
    expect(() => loadConfig({ PACKAGE_ID: "0x1", NETWORK: "mainnet", WALRUS_MODE: "http" })).toThrow(/WALRUS_PUBLISHER/);
    expect(() => loadConfig({ PACKAGE_ID: "0x1", WALRUS_MODE: "nope" })).toThrow(/WALRUS_MODE/);
  });
});
