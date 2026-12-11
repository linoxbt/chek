import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { GrpcChain, HttpEnclave, OperatorAlerts, WalrusHttp } from "./adapters.ts";
import { loadConfig } from "./config.ts";
import { Runner } from "./runner.ts";
import { FileState } from "./state.ts";
import { GraphqlNames, LiveFeed, rulesFromBlob, XHttpRecent } from "./live.ts";
import { MAX_RULES_BYTES, RulesUploader } from "./rules-upload.ts";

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
const walrus = new WalrusHttp(cfg.walrusPublisher, cfg.walrusAggregator, cfg.walrusEpochs);
const chain = new GrpcChain(client, cfg.packageId, signer);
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
    await runner.tick();
    lastTickError = null;
  } catch (e) {
    lastTickError = e instanceof Error ? e.message : String(e);
    console.error(`[tick] ${lastTickError}`);
  }
  lastTick = Date.now();
  setTimeout(loop, cfg.pollMs);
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
  if (url === "/health") return json(res, 200, { ok: lastTickError === null, lastTick });
  if (url === "/status")
    return json(res, 200, { network: cfg.network, packageId: cfg.packageId, signer: signer.toSuiAddress(), enclave: cfg.enclave ? cfg.enclave.id : null, liveFeed: !!live, liveErrors, lastTick, lastTickError, campaigns: Object.fromEntries(runner.view) });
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

