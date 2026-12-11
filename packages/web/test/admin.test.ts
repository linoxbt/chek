import { describe, expect, it } from "vitest";
import { parseAttestation, parsePcrs, registerEnclaveTx, updatePcrsTx } from "../src/lib/admin.ts";

const H = (c: string) => c.repeat(96);
const FILE = `PCR0=${H("a")}\nPCR1=${H("b")}\nPCR2=${H("c")}\n`;
const PKG = "0x" + "11".repeat(32);

describe("PCRs", () => {
  it("reads the nitro.pcrs file and bare hex", () => {
    expect(parsePcrs(FILE)).toEqual({ ok: true, pcrs: { pcr0: H("a"), pcr1: H("b"), pcr2: H("c") } });
    expect(parsePcrs(`${H("A")} ${H("b")}\n0x${H("c")}`)).toMatchObject({ ok: true, pcrs: { pcr0: H("a") } });
  });
  it("refuses debug, placeholder, short and missing values", () => {
    expect(parsePcrs(`PCR0=${H("0")}\nPCR1=${H("0")}\nPCR2=${H("0")}`)).toMatchObject({ ok: false, error: expect.stringMatching(/debug build/) });
    expect(parsePcrs(`PCR0=${H("f")}\nPCR1=${H("b")}\nPCR2=${H("c")}`)).toMatchObject({ ok: false, error: expect.stringMatching(/placeholder/) });
    expect(parsePcrs(`PCR0=abc\nPCR1=${H("b")}\nPCR2=${H("c")}`)).toMatchObject({ ok: false, error: expect.stringMatching(/96 hex/) });
    expect(parsePcrs(`PCR0=${H("a")}`)).toMatchObject({ ok: false, error: expect.stringMatching(/PCR1 is missing/) });
  });
});

describe("attestation", () => {
  it("accepts the /get_attestation JSON or bare hex", () => {
    const hex = "ab".repeat(2000);
    expect(parseAttestation(JSON.stringify({ attestation: hex }))).toEqual({ ok: true, hex });
    expect(parseAttestation(hex)).toEqual({ ok: true, hex });
    expect(parseAttestation("nope")).toMatchObject({ ok: false });
    expect(parseAttestation("abcd")).toMatchObject({ ok: false });
  });
});

describe("admin transactions", () => {
  const calls = (tx: { getData(): { commands: unknown[] } }) => tx.getData().commands.map((c) => (c as { MoveCall?: { module: string; function: string } }).MoveCall).map((m) => `${m?.module}::${m?.function}`);
  it("updates PCRs through enclave_app", () => {
    expect(calls(updatePcrsTx(PKG, "0x" + "a1".repeat(32), "0x" + "e1".repeat(32), { pcr0: H("a"), pcr1: H("b"), pcr2: H("c") }))).toEqual(["enclave_app::update_pcrs"]);
  });
  it("verifies the attestation on-chain, then registers", () => {
    expect(calls(registerEnclaveTx(PKG, "0x" + "e1".repeat(32), "ab".repeat(2000)))).toEqual(["nitro_attestation::load_nitro_attestation", "enclave::register_enclave"]);
  });
});
