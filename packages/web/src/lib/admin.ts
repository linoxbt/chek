/** Owner tools: set the enclave's real PCRs (PcrAdmin holder) and register a running enclave (anyone). */
import { Transaction } from "@mysten/sui/transactions";
import { fromHex } from "@chek/core";

export interface Pcrs {
  pcr0: string;
  pcr1: string;
  pcr2: string;
}

/**
 * Reads `out/nitro.pcrs` as `make` writes it (PCR0=…, PCR1=…, PCR2=… lines), or three hex values in order.
 * Refuses all-zero values: those come from debug builds, whose attestations prove nothing.
 */
export function parsePcrs(text: string): { ok: true; pcrs: Pcrs } | { ok: false; error: string } {
  const named = Object.fromEntries([...text.matchAll(/PCR([012])\s*[=:]\s*(?:0x)?([0-9a-fA-F]+)/g)].map((m) => [`pcr${m[1]}`, m[2]!.toLowerCase()]));
  const bare = text.match(/\b(?:0x)?[0-9a-fA-F]{96}\b/g)?.map((h) => h.replace(/^0x/, "").toLowerCase()) ?? [];
  const pcrs: Record<string, string | undefined> = Object.keys(named).length ? named : { pcr0: bare[0], pcr1: bare[1], pcr2: bare[2] };
  for (const k of ["pcr0", "pcr1", "pcr2"] as const) {
    const v = pcrs[k];
    if (!v) return { ok: false, error: `${k.toUpperCase()} is missing. Paste the whole out/nitro.pcrs file.` };
    if (!/^[0-9a-f]{96}$/.test(v)) return { ok: false, error: `${k.toUpperCase()} must be 96 hex characters (48 bytes); it has ${v.length}.` };
    if (/^0+$/.test(v)) return { ok: false, error: "All-zero PCRs come from a debug build. Build with `make` and run with `make run`, not run-debug." };
    if (/^f+$/.test(v)) return { ok: false, error: `${k.toUpperCase()} is the 0xff… placeholder. Paste the PCRs from your release build.` };
  }
  return { ok: true, pcrs: { pcr0: pcrs.pcr0!, pcr1: pcrs.pcr1!, pcr2: pcrs.pcr2! } };
}

const bytes = (hex: string) => Array.from(fromHex(hex));

export function updatePcrsTx(packageId: string, pcrAdminId: string, enclaveConfigId: string, p: Pcrs): Transaction {
  const tx = new Transaction();
  tx.moveCall({
    target: `${packageId}::enclave_app::update_pcrs`,
    arguments: [tx.object(pcrAdminId), tx.object(enclaveConfigId), tx.pure.vector("u8", bytes(p.pcr0)), tx.pure.vector("u8", bytes(p.pcr1)), tx.pure.vector("u8", bytes(p.pcr2))],
  });
  return tx;
}

/** The output of `curl <enclave>/get_attestation`: JSON with an `attestation` hex field, or the hex itself. */
export function parseAttestation(text: string): { ok: true; hex: string } | { ok: false; error: string } {
  let s = text.trim();
  try {
    const j = JSON.parse(s) as { attestation?: string };
    if (typeof j.attestation === "string") s = j.attestation;
  } catch {
    // not JSON: treat as hex
  }
  s = s.replace(/^0x/, "");
  if (!/^[0-9a-fA-F]+$/.test(s) || s.length % 2) return { ok: false, error: "Paste the output of `curl http://<enclave>:3000/get_attestation`." };
  if (s.length < 2000) return { ok: false, error: "That attestation is too short to be a Nitro attestation document." };
  return { ok: true, hex: s.toLowerCase() };
}

/** Same PTB as deploy/register-enclave.sh: verify the attestation on-chain, then register its key. */
export function registerEnclaveTx(packageId: string, enclaveConfigId: string, attestationHex: string): Transaction {
  const tx = new Transaction();
  const [doc] = tx.moveCall({ target: "0x2::nitro_attestation::load_nitro_attestation", arguments: [tx.pure.vector("u8", bytes(attestationHex)), tx.object("0x6")] });
  tx.moveCall({ target: `${packageId}::enclave::register_enclave`, typeArguments: [`${packageId}::enclave_app::CHEK`], arguments: [tx.object(enclaveConfigId), doc!] });
  return tx;
}
