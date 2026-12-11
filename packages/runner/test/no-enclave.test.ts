import { describe, expect, it } from "vitest";
import { Status } from "@chek/core";
import { loadConfig } from "../src/config.ts";
import { Runner } from "../src/runner.ts";
import { MemoryState } from "../src/state.ts";
import { campaign, CapturedAlerts, FakeChain, fixture, MemoryBlobs, PKG } from "./world.ts";

const CLOSE = fixture.request.closes_at;

function world(now: number) {
  const chain = new FakeChain(campaign());
  const alerts = new CapturedAlerts();
  const runner = new Runner(chain, null, new MemoryBlobs(), alerts, new MemoryState(), { ids: { packageId: PKG, enclaveId: "" }, now: () => now });
  return { chain, alerts, runner };
}

describe("runner without an enclave", () => {
  it("waits quietly instead of failing while a snapshot is due", async () => {
    const w = world(CLOSE + 60_000);
    await w.runner.tick();
    expect(w.chain.executed).toHaveLength(0);
    expect(w.alerts.messages).toHaveLength(0);
    expect(w.runner.view.get(w.chain.c.id)?.action).toMatch(/no enclave configured/);
  });

  it("still expires the giveaway after the commit window, refunding the organizer", async () => {
    const w = world(CLOSE + 48 * 3600_000 + 1);
    await w.runner.tick();
    expect(w.chain.executed.map((cs) => cs.map((c) => c.target.split("::").pop()).join("+"))).toEqual(["expire"]);
    expect(w.chain.c.status).toBe(Status.EXPIRED);
  });
});

describe("config", () => {
  const base = { PACKAGE_ID: PKG };
  it("runs without an enclave or a key in the environment", () => {
    const c = loadConfig({ ...base, STATE_FILE: "/data/state.json" });
    expect(c.enclave).toBeNull();
    expect(c.runnerKey).toBeNull();
    expect(c.keyFile).toBe("/data/runner.key");
  });
  it("reads replies once an hour by default, when an X token is set", () => {
    expect(loadConfig(base).live).toBeNull();
    expect(loadConfig({ ...base, X_BEARER_TOKEN: "t" }).live).toMatchObject({ pollMs: 3_600_000 });
    expect(loadConfig({ ...base, X_BEARER_TOKEN: "t", LIVE_POLL_MS: "600000" }).live).toMatchObject({ pollMs: 600_000 });
    expect(loadConfig({ ...base, X_BEARER_TOKEN: "t", LIVE_FEED: "off" }).live).toBeNull();
  });
  it("needs the enclave ID and HMAC key once ENCLAVE_URL is set", () => {
    expect(() => loadConfig({ ...base, ENCLAVE_URL: "https://enclave" })).toThrow(/ENCLAVE_ID/);
    const c = loadConfig({ ...base, ENCLAVE_URL: "https://enclave", ENCLAVE_ID: "0x1", ENCLAVE_HMAC_KEY: "k" });
    expect(c.enclave).toEqual({ id: "0x1", url: "https://enclave", hmacKey: "k" });
  });
});
