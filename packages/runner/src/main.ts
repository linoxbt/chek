import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { GrpcChain, HttpEnclave, OperatorAlerts, WalrusHttp } from "./adapters.ts";
import { Serial } from "./serial.ts";
import { TESTNET_WAL_TOP_UP, WalrusSdk } from "./walrus-sdk.ts";
import { loadConfig } from "./config.ts";
import { Runner } from "./runner.ts";
import { FileState } from "./state.ts";
import { GraphqlNames, LiveFeed, rulesFromBlob, XHttpRecent } from "./live.ts";
import { MAX_RULES_BYTES, RulesUploader } from "./rules-upload.ts";
import { badgeSvg, badgeText } from "@chek/core";
import { DEFAULT_TRY, TRY_RULES_TEXT, TryDemo } from "./try.ts";
import type { Keypair } from "@mysten/sui/cryptography";
import type { Transaction } from "@mysten/sui/transactions";

const cfg = loadConfig();
const client = new SuiGrpcClient({ network: cfg.network, baseUrl: cfg.suiGrpcUrl });
/** RUNNER_KEY wins; otherwise the key lives next to the state file (a persistent volume), created on first start. */
function loadSigner(): Ed25519Keypair {
  if (cfg.runnerKey) return Ed25519Keypair.fromSecretKey(cfg.runnerKey);
  if (existsSync(cfg.keyFile)) return Ed25519Keypair.fromSecretKey(readFileSync(cfg.keyFile, "utf8").trim());
  const kp = new Ed25519Keypair();
  writeFileSync(cfg.keyFile, kp.getSecretKey(), { mode: 0o600 });
  console.log(`created a new runner key in ${cfg.keyFile}; fund ${kp.toSuiAddress()} with SUI for gas`);
  return kp;
}
const signer = loadSigner();
const alerts = new OperatorAlerts(cfg.telegram);
/** Every transaction the runner signs goes through this queue: one signer, one gas coin. */
const txs = new Serial();
const chain = new GrpcChain(client, cfg.packageId, signer, txs);
const publishers = cfg.walrusPublisher ? new WalrusHttp(cfg.walrusPublisher, cfg.walrusAggregator, cfg.walrusEpochs) : undefined;
const walrusSdk =
  cfg.walrusMode === "sdk"
    ? new WalrusSdk(client, signer, (tx) => chain.execute(tx), {
        network: cfg.network,
        epochs: cfg.walrusEpochs,
        relayUrl: cfg.walrusRelay || undefined,
        topUp: cfg.network === "testnet" ? TESTNET_WAL_TOP_UP : undefined,
        fallback: publishers,
        aggregator: cfg.walrusAggregator,
      })
    : null;
const walrus = walrusSdk ?? publishers!;
const stateFile = new FileState(cfg.stateFile);
const runner = new Runner(
  chain,
  cfg.enclave ? new HttpEnclave(cfg.enclave.url, cfg.enclave.hmacKey) : null,
  walrus,
  alerts,
  stateFile,
  { ids: { packageId: cfg.packageId, enclaveId: cfg.enclave?.id ?? "" } },
);

const live = cfg.live
  ? new LiveFeed(
      { x: new XHttpRecent(cfg.live.xBearer), names: new GraphqlNames(cfg.live.graphqlUrl), campaign: (id) => chain.campaign(id), rules: rulesFromBlob((b) => walrus.get(b)) },
      cfg.stateFile.replace(/[^/]*$/, "") + "live-feed.json",
      cfg.live.pollMs,
    )
  : null;
let liveErrors: string[] = [];
const uploader = new RulesUploader(walrus);

/** A second runner-held key: the payout address of the second house ticket in "try a real draw". */
function houseKey(): Ed25519Keypair {
  const file = cfg.keyFile.replace(/[^/]*$/, "") + "house.key";
  if (existsSync(file)) return Ed25519Keypair.fromSecretKey(readFileSync(file, "utf8").trim());
  const kp = new Ed25519Keypair();
  writeFileSync(file, kp.getSecretKey(), { mode: 0o600 });
  return kp;
}
/** Runs `tx` with the runner paying gas; with `as`, `as` is the sender and both sign (a sponsored transaction). */
function runTx(tx: Transaction, as?: Keypair) {
  return txs.run(() => sendTx(tx, as));
}
async function sendTx(tx: Transaction, as?: Keypair) {
  let result;
  if (as) {
    tx.setGasOwner(signer.toSuiAddress());
    const bytes = await tx.build({ client });
    const [a, b] = await Promise.all([as.signTransaction(bytes), signer.signTransaction(bytes)]);
    result = await client.executeTransaction({ transaction: bytes, signatures: [a.signature, b.signature], include: { effects: true } });
  } else {
    result = await client.signAndExecuteTransaction({ transaction: tx, signer, include: { effects: true } });
  }
  if (result.$kind === "FailedTransaction") throw new Error(result.FailedTransaction.status.error?.message ?? "transaction failed");
  await client.waitForTransaction({ result });
  const created = result.Transaction.effects?.changedObjects.find((o) => o.idOperation === "Created" && o.outputOwner?.$kind === "Shared");
  return { digest: result.Transaction.digest, createdShared: created?.objectId ?? null };
}
let tryRulesBlob: string | null = null;
const tryDemo = cfg.tryDemo
  ? new TryDemo(
      { packageId: cfg.packageId, configId: cfg.tryDemo.configId, enclaveConfigId: cfg.tryDemo.enclaveConfigId },
      {
        now: () => Date.now(),
        run: runTx,
        rulesBlob: async () => (tryRulesBlob ??= await walrus.put(new TextEncoder().encode(TRY_RULES_TEXT))),
        runnerAddress: signer.toSuiAddress(),
        houseAddress: houseKey().toSuiAddress(),
      },
      { ...DEFAULT_TRY, globalPerDay: cfg.tryDemo.globalPerDay },
    )
  : null;
const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type" };

async function liveLoop() {
  if (!live) return;
  try {
    const s = stateFile.load();
    liveErrors = await live.tick(s.campaigns.filter((id) => !s.done.includes(id)));
    for (const e of liveErrors) console.error(`[live] ${e}`);
  } catch (e) {
    console.error(`[live] ${e instanceof Error ? e.message : String(e)}`);
  }
  setTimeout(liveLoop, cfg.live!.pollMs);
}

let lastTick = 0;
let lastTickError: string | null = null;

async function loop() {
  try {
    // Sequential with the runner's own transactions, so the two never spend the same gas coin at once.
    if (tryDemo) await tryDemo.step();
    await runner.tick();
    lastTickError = null;
  } catch (e) {
    lastTickError = e instanceof Error ? e.message : String(e);
    console.error(`[tick] ${lastTickError}`);
  }
  lastTick = Date.now();
  setTimeout(loop, cfg.pollMs);
}

/** Badge images, cached for 30 s so a busy README doesn't turn into chain reads. */
const badgeCache = new Map<string, { at: number; svg: string }>();
const coinCache = new Map<string, { symbol: string; decimals: number }>();
async function coinInfo(coinType: string) {
  if (coinType.endsWith("::sui::SUI")) return { symbol: "SUI", decimals: 9 };
  const hit = coinCache.get(coinType);
  if (hit) return hit;
  const { coinMetadata } = await client.getCoinMetadata({ coinType });
  const info = { symbol: coinMetadata?.symbol ?? coinType.split("::").at(-1)!, decimals: coinMetadata?.decimals ?? 0 };
  coinCache.set(coinType, info);
  return info;
}
async function badge(id: string): Promise<string> {
  const hit = badgeCache.get(id);
  if (hit && Date.now() - hit.at < 30_000) return hit.svg;
  const c = await chain.campaign(id);
  const svg = badgeSvg(badgeText(c, Date.now(), await coinInfo(c.coinType)));
  badgeCache.set(id, { at: Date.now(), svg });
  if (badgeCache.size > 1000) badgeCache.delete(badgeCache.keys().next().value!);
  return svg;
}

// /health for the platform; /status for the operator; /feed/<campaign id> for the website (public, read-only).
// None of them include secrets.
const json = (res: import("node:http").ServerResponse, code: number, body: unknown, cors = false) => {
  res.writeHead(code, { "content-type": "application/json", ...(cors ? { ...CORS, "cache-control": "public, max-age=5" } : {}) });
  res.end(JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
};
createServer((req, res) => {
  const url = req.url ?? "/";
  if (req.method === "OPTIONS") {
    res.writeHead(204, { ...CORS, "access-control-max-age": "86400" });
    return res.end();
  }
  if (url === "/rules" && req.method === "POST") {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size <= MAX_RULES_BYTES + 1) chunks.push(c);
    });
    req.on("end", () => {
      const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",")[0]!.trim();
      uploader
        .upload(ip, new Uint8Array(Buffer.concat(chunks)))
        .then((r) => json(res, r.status, r.body, true))
        .catch((e) => json(res, 500, { error: e instanceof Error ? e.message : String(e) }, true));
    });
    return;
  }
  if (url === "/try" && req.method === "POST") {
    if (!tryDemo) return json(res, 503, { error: "Try-it is off on this runner." }, true);
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size <= 1024) chunks.push(c);
    });
    req.on("end", () => {
      const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "").split(",")[0]!.trim();
      let address = "";
      try {
        address = String((JSON.parse(Buffer.concat(chunks).toString("utf8")) as { address?: unknown }).address ?? "");
      } catch {
        /* falls through to the address check */
      }
      const r = tryDemo.request(address, ip);
      json(res, r.status, "job" in r ? r.job : { error: r.error }, true);
    });
    return;
  }
  const tj = /^\/try\/([0-9a-f-]{36})\/?$/.exec(url);
  if (tj) {
    const job = tryDemo?.job(tj[1]!);
    return job ? json(res, 200, job, true) : json(res, 404, { error: "no such draw" }, true);
  }
  if (url === "/health") return json(res, 200, { ok: lastTickError === null, lastTick });
  if (url === "/status")
    return json(res, 200, { network: cfg.network, packageId: cfg.packageId, signer: signer.toSuiAddress(), enclave: cfg.enclave ? cfg.enclave.id : null, liveFeed: !!live, tryDemo: !!tryDemo, walrus: cfg.walrusMode, walrusLog: walrusSdk?.log ?? [], liveErrors, lastTick, lastTickError, campaigns: Object.fromEntries(runner.view) });
  const b = /^\/badge\/(0x[0-9a-f]{64})(\.svg)?\/?$/.exec(url);
  if (b) {
    badge(b[1]!)
      .then((svg) => {
        res.writeHead(200, { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=60", ...CORS });
        res.end(svg);
      })
      .catch(() => json(res, 404, { error: "no such giveaway" }, true));
    return;
  }
  const m = /^\/feed\/(0x[0-9a-f]{64})\/?$/.exec(url);
  if (m) {
    if (!live) return json(res, 503, { error: "live feed is off (no X token configured)" }, true);
    live
      .view(m[1]!)
      .then((v) => (v ? json(res, 200, v, true) : json(res, 404, { error: "no live feed for this giveaway yet" }, true)))
      .catch((e) => json(res, 500, { error: e instanceof Error ? e.message : String(e) }, true));
    return;
  }
  json(res, 404, { error: "not found" });
}).listen(cfg.port, () => console.log(`runner ${signer.toSuiAddress()} on ${cfg.network}${cfg.enclave ? "" : " (no enclave: snapshots wait)"}${live ? ", live feed on" : ""}, status on :${cfg.port}`));

void loop();
void liveLoop();

