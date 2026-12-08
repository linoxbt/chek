#!/usr/bin/env node
/**
 * Publish Chek to Sui with the TypeScript SDK, for machines without the Sui CLI.
 *
 *   node scripts/deploy.mjs --bytecode bytecode.json --key deployer.key --admin 0x… [--network testnet] [--out ../../deploy/testnet.json] [--dry]
 *
 * bytecode.json comes from the "bytecode" CI workflow (sui move build --dump-bytecode-as-base64
 * --with-unpublished-dependencies). Two transactions:
 *   1. publish; the UpgradeCap goes straight to --admin
 *   2. enclave_app::create_config with placeholder PCRs (0xff…, which no enclave can attest to), then AdminCap and
 *      PcrAdmin go to --admin. Swap in the real PCRs later with enclave_app::update_pcrs (deploy/create-enclave-config.sh).
 * The deployer key file holds a suiprivkey… string and is never printed.
 */
import fs from "node:fs";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]?.startsWith("--") || all[i + 1] === undefined ? "1" : all[i + 1]]] : acc), []),
);
const network = args.network ?? "testnet";
const admin = args.admin;
if (!/^0x[0-9a-f]{64}$/.test(admin ?? "")) throw new Error("--admin must be a full 0x… address (66 chars)");
const bytecode = JSON.parse(fs.readFileSync(args.bytecode, "utf8"));
const kp = Ed25519Keypair.fromSecretKey(fs.readFileSync(args.key, "utf8").trim());
const sender = kp.toSuiAddress();
const client = new SuiGrpcClient({ network, baseUrl: `https://fullnode.${network}.sui.io:443` });
const PLACEHOLDER = Array(48).fill(0xff);
const json = (v) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2);

async function run(tx, label) {
  tx.setSender(sender);
  const sim = await client.core.simulateTransaction({ transaction: tx, include: { effects: true, objectTypes: true } });
  const t = sim.Transaction ?? sim.FailedTransaction;
  const g = t.effects.gasUsed;
  const cost = BigInt(g.computationCost) + BigInt(g.storageCost) - BigInt(g.storageRebate);
  console.log(`${label}: simulated ${sim.$kind}, net gas ${Number(cost) / 1e9} SUI`);
  if (sim.$kind !== "Transaction") throw new Error(`${label} would fail: ${json(t.effects.status)}`);
  if (args.dry) return { effects: t.effects, objectTypes: t.objectTypes, dry: true };
  const res = await client.signAndExecuteTransaction({ transaction: tx, signer: kp, include: { effects: true, objectTypes: true } });
  if (res.$kind !== "Transaction") throw new Error(`${label} failed: ${json(res.FailedTransaction.effects.status)}`);
  await client.waitForTransaction({ result: res });
  console.log(`${label}: ${res.Transaction.digest}`);
  return { effects: res.Transaction.effects, objectTypes: res.Transaction.objectTypes, digest: res.Transaction.digest };
}

const bal = await client.core.getBalance({ owner: sender });
console.log(`deployer ${sender} on ${network}: ${Number(bal.balance.balance) / 1e9} SUI`);

// 1. publish
const pub = new Transaction();
const [upgradeCap] = pub.publish({ modules: bytecode.modules, dependencies: bytecode.dependencies });
pub.transferObjects([upgradeCap], admin);
const p = await run(pub, "publish");
if (p.dry) {
  console.log("dry run: stopping before create_config (it needs the published package)");
  process.exit(0);
}
const created = p.effects.changedObjects.filter((o) => o.idOperation === "Created");
const typeOf = (id) => p.objectTypes?.[id] ?? "";
const find = (suffix) => created.find((o) => typeOf(o.objectId).endsWith(suffix))?.objectId;
const packageId = created.find((o) => o.outputState === "PackageWrite")?.objectId;
const out = {
  network,
  publisher: sender,
  admin,
  publish_digest: p.digest,
  package_id: packageId,
  config_id: find("::config::Config"),
  admin_cap_id: find("::config::AdminCap"),
  pcr_admin_id: find("::enclave_app::PcrAdmin"),
  upgrade_cap_ids: created.filter((o) => typeOf(o.objectId).endsWith("::package::UpgradeCap")).map((o) => o.objectId),
};
for (const [k, v] of Object.entries(out)) if (v === undefined) throw new Error(`publish: could not find ${k} in effects`);

// 2. enclave config with placeholder PCRs, then hand the caps over
const cfg = new Transaction();
cfg.moveCall({
  target: `${packageId}::enclave_app::create_config`,
  arguments: [cfg.object(out.pcr_admin_id), cfg.pure.string("chek-enclave"), cfg.pure.vector("u8", PLACEHOLDER), cfg.pure.vector("u8", PLACEHOLDER), cfg.pure.vector("u8", PLACEHOLDER)],
});
cfg.transferObjects([cfg.object(out.admin_cap_id), cfg.object(out.pcr_admin_id)], admin);
const c = await run(cfg, "create_config + hand over caps");
const cCreated = c.effects.changedObjects.filter((o) => o.idOperation === "Created");
out.enclave_config_id = cCreated.find((o) => (c.objectTypes?.[o.objectId] ?? "").includes("::enclave::EnclaveConfig<"))?.objectId;
out.config_digest = c.digest;
out.pcrs = "placeholder 0xff…ff (48 bytes each): no enclave can register until update_pcrs sets the real values";
out.enclaves = [];
if (args.out) fs.writeFileSync(args.out, json(out) + "\n");
console.log(json(out));
