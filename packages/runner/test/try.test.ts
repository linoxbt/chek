import { describe, expect, it } from "vitest";
import type { Transaction } from "@mysten/sui/transactions";
import type { Keypair } from "@mysten/sui/cryptography";
import { parseCanonicalRules } from "@chek/core";
import { DEFAULT_TRY, TRY_RULES_TEXT, TryDemo, tryCreateTx, tryEnterTx, type TryPorts } from "../src/try.ts";

const IDS = { packageId: "0x" + "aa".repeat(32), configId: "0x" + "cc".repeat(32), enclaveConfigId: "0x" + "ec".repeat(32) };
const RUNNER = "0x" + "11".repeat(32);
const HOUSE = "0x" + "22".repeat(32);
const YOU = "0x" + "33".repeat(32);

const calls = (tx: Transaction) =>
  tx.getData().commands.flatMap((c) => (c.$kind === "MoveCall" ? [c.MoveCall.function] : []));

function fake(failAt = -1) {
  let t = 1_000_000;
  const ran: { fns: string[]; as: string | null; sender: string | null }[] = [];
  const ports: TryPorts = {
    now: () => t,
    async run(tx: Transaction, as?: Keypair) {
      if (ran.length === failAt) throw new Error("node down");
      ran.push({ fns: calls(tx), as: as ? as.toSuiAddress() : null, sender: tx.getData().sender ?? null });
      return { digest: `d${ran.length}`, createdShared: ran.length === 1 ? "0x" + "c0".repeat(32) : null };
    },
    rulesBlob: async () => "blob-try",
    runnerAddress: RUNNER,
    houseAddress: HOUSE,
  };
  return { ports, ran, advance: (ms: number) => (t += ms) };
}

describe("try a real draw", () => {
  it("uses valid on-chain Random Draw rules", () => {
    const p = parseCanonicalRules(TRY_RULES_TEXT);
    expect(p.ok).toBe(true);
  });

  it("creates a 1-winner-per-cent giveaway and enters your ticket first, paying out to you", async () => {
    const f = fake();
    const d = new TryDemo(IDS, f.ports);
    const r = d.request(YOU.toUpperCase().replace("0X", "0x"), "1.2.3.4");
    expect(r.status).toBe(202);
    const id = "job" in r ? r.job.id : "";
    await d.step();
    const job = d.job(id)!;
    expect(job.status).toBe("open");
    expect(job.campaignId).toBe("0x" + "c0".repeat(32));
    expect(job.closesAt).toBe(1_000_000 + DEFAULT_TRY.openMs);
    expect(job.steps.map((s) => s.digest)).toEqual(["d1", "d2", "d3", "d4"]);
    expect(f.ran[0]!.fns).toEqual(["create", "fund_coin", "use_onchain_entries", "open_entries", "share"]);
    expect(f.ran[0]!.as).toBeNull();
    // Three sponsored entries, each signed by its own throwaway key.
    for (const e of f.ran.slice(1)) {
      expect(e.fns).toEqual(["begin_entry", "zero", "enter_to"]);
      expect(e.as).toBe(e.sender);
      expect([RUNNER, HOUSE, YOU]).not.toContain(e.as);
    }
    expect(new Set(f.ran.slice(1).map((e) => e.as)).size).toBe(3);
  });

  it("puts the payout address in enter_to", () => {
    const tx = tryEnterTx(IDS, "0x" + "c0".repeat(32), "0x" + "44".repeat(32), YOU);
    const data = tx.getData();
    const enter = data.commands.find((c) => c.$kind === "MoveCall" && c.MoveCall.function === "enter_to")!;
    const arg = enter.$kind === "MoveCall" ? enter.MoveCall.arguments[4]! : null;
    const input = arg && arg.$kind === "Input" ? data.inputs[arg.Input]! : null;
    expect(input?.$kind).toBe("Pure");
    expect(Buffer.from(input!.$kind === "Pure" ? input!.Pure.bytes : "", "base64").toString("hex")).toBe("33".repeat(32));
    expect(calls(tryCreateTx(IDS, RUNNER, "b", 5, DEFAULT_TRY))).toContain("open_entries");
  });

  it("rate-limits by address, IP and day, and refuses bad addresses", () => {
    const d = new TryDemo(IDS, fake().ports, { ...DEFAULT_TRY, maxQueue: 100, globalPerDay: 6 });
    expect(d.request("0x12", "a").status).toBe(400);
    expect(d.request(RUNNER, "a").status).toBe(400);
    expect(d.request(YOU, "a").status).toBe(202);
    expect(d.request(YOU, "b").status).toBe(202);
    expect(d.request(YOU, "c")).toMatchObject({ status: 429, error: expect.stringContaining("This address") });
    const other = (n: number) => "0x" + n.toString(16).padStart(2, "0").repeat(32);
    expect(d.request(other(1), "a").status).toBe(202);
    expect(d.request(other(2), "a").status).toBe(202);
    expect(d.request(other(3), "a").status).toBe(202); // the 4th from this IP
    expect(d.request(other(4), "a")).toMatchObject({ status: 429, error: expect.stringContaining("You've had") });
    expect(d.request(other(5), "z").status).toBe(202); // the 6th today
    expect(d.request(other(6), "y")).toMatchObject({ status: 429, error: expect.stringContaining("used up") });
  });

  it("reports a failure instead of hanging", async () => {
    const f = fake(2);
    const d = new TryDemo(IDS, f.ports);
    const r = d.request(YOU, "1");
    await d.step();
    const job = d.job("job" in r ? r.job.id : "")!;
    expect(job.status).toBe("failed");
    expect(job.error).toBe("node down");
    expect(job.steps).toHaveLength(2);
  });
});
