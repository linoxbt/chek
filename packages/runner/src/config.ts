/** Runner configuration from the environment (spec section 17). Secrets come only from here. */
export interface Config {
  network: "testnet" | "mainnet";
  suiGrpcUrl: string;
  packageId: string;
  /** Absent until the enclave is registered: snapshots wait, everything else runs. */
  enclave: { id: string; url: string; hmacKey: string } | null;
  /** suiprivkey… from RUNNER_KEY, or null to load/create one in keyFile. */
  runnerKey: string | null;
  keyFile: string;
  /** "sdk" (default): the runner stores blobs itself with its wallet, through the upload relay. "http": publishers only. */
  walrusMode: "sdk" | "http";
  /** Upload relay for sdk mode; empty to send straight to the storage nodes. */
  walrusRelay: string;
  /** HTTP publishers (comma-separated); in sdk mode, the last resort. May be empty in sdk mode. */
  walrusPublisher: string;
  walrusAggregator: string;
  walrusEpochs: number;
  pollMs: number;
  stateFile: string;
  port: number;
  telegram?: { token: string; chatId: string };
  /** Live activity feed: on when an X bearer token is set, unless LIVE_FEED=off. */
  live: { xBearer: string; pollMs: number; graphqlUrl: string } | null;
  /** "Try a real draw": on Testnet when CONFIG_ID and ENCLAVE_CONFIG_ID are set, unless TRY_DEMO=off. */
  tryDemo: { configId: string; enclaveConfigId: string; globalPerDay: number } | null;
}

const DEFAULTS = {
  testnet: {
    suiGrpcUrl: "https://fullnode.testnet.sui.io:443",
    walrusRelay: "https://upload-relay.testnet.walrus.space",
    walrusPublisher: "https://publisher.walrus-testnet.walrus.space",
    walrusAggregator: "https://aggregator.walrus-testnet.walrus.space",
  },
  mainnet: {
    suiGrpcUrl: "https://fullnode.mainnet.sui.io:443",
    walrusRelay: "https://upload-relay.mainnet.walrus.space",
    walrusPublisher: "",
    walrusAggregator: "https://aggregator.walrus-mainnet.walrus.space",
  },
} as const;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const need = (k: string) => {
    const v = env[k];
    if (!v) throw new Error(`${k} must be set`);
    return v;
  };
  const network = (env.NETWORK ?? "testnet") as Config["network"];
  if (network !== "testnet" && network !== "mainnet") throw new Error("NETWORK must be testnet or mainnet");
  const d = DEFAULTS[network];
  const walrusMode = (env.WALRUS_MODE ?? "sdk") as Config["walrusMode"];
  if (walrusMode !== "sdk" && walrusMode !== "http") throw new Error("WALRUS_MODE must be sdk or http");
  const walrusPublisher = env.WALRUS_PUBLISHER ?? d.walrusPublisher;
  // Mainnet has no public publisher (spec section 12): in http mode, set WALRUS_PUBLISHER to your own.
  if (walrusMode === "http" && !walrusPublisher) throw new Error("WALRUS_PUBLISHER must be set when WALRUS_MODE=http on mainnet");
  return {
    network,
    suiGrpcUrl: env.SUI_GRPC_URL ?? d.suiGrpcUrl,
    packageId: need("PACKAGE_ID"),
    enclave: env.ENCLAVE_URL ? { id: need("ENCLAVE_ID"), url: env.ENCLAVE_URL, hmacKey: need("ENCLAVE_HMAC_KEY") } : null,
    runnerKey: env.RUNNER_KEY || null,
    keyFile: env.KEY_FILE ?? `${(env.STATE_FILE ?? "./runner-state.json").replace(/[^/]*$/, "") || "./"}runner.key`,
    walrusMode,
    walrusRelay: env.WALRUS_UPLOAD_RELAY ?? d.walrusRelay,
    walrusPublisher,
    walrusAggregator: env.WALRUS_AGGREGATOR ?? d.walrusAggregator,
    walrusEpochs: Number(env.WALRUS_EPOCHS ?? (network === "mainnet" ? 26 : 53)),
    pollMs: Number(env.POLL_MS ?? 15_000),
    stateFile: env.STATE_FILE ?? "./runner-state.json",
    port: Number(env.PORT ?? 8080),
    ...(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID ? { telegram: { token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID } } : {}),
    live:
      env.X_BEARER_TOKEN && env.LIVE_FEED !== "off"
        ? { xBearer: env.X_BEARER_TOKEN, pollMs: Number(env.LIVE_POLL_MS ?? 3_600_000), graphqlUrl: env.SUI_GRAPHQL_URL ?? `https://graphql.${network}.sui.io/graphql` }
        : null,
    tryDemo:
      network === "testnet" && env.CONFIG_ID && env.ENCLAVE_CONFIG_ID && env.TRY_DEMO !== "off"
        ? { configId: env.CONFIG_ID, enclaveConfigId: env.ENCLAVE_CONFIG_ID, globalPerDay: Number(env.TRY_DAILY ?? 20) }
        : null,
  };
}
