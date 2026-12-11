/** Build-time configuration (Vite env). With no PACKAGE_ID the app runs on built-in demo data. */
export interface WebConfig {
  network: "testnet" | "mainnet";
  grpcUrl: string;
  packageId: string;
  configId: string;
  enclaveConfigId: string;
  enclaveId: string;
  walrusPublisher: string;
  walrusAggregator: string;
  walrusEpochs: number;
  /** Showing built-in sample data instead of the chain. */
  demo: boolean;
  /** The build knows a deployed package, so live mode is available. */
  canGoLive: boolean;
  /** Runner base URL, for the live activity feed. Empty: no live feed. */
  runnerUrl: string;
  /** Google sign-in through Enoki (FR19): both set, or Google login stays off. Public values, not secrets. */
  enokiApiKey: string;
  googleClientId: string;
  /** Origin of giveaway links in posts (MD9). */
  linkOrigin: string;
}

const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env ?? {};

const DEMO_KEY = "chek-demo";

/** ?demo=1 / ?demo=0 in the URL, remembered in this browser. */
function demoChosen(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const q = new URLSearchParams(window.location.search).get("demo");
    if (q === "1" || q === "0") window.localStorage.setItem(DEMO_KEY, q);
    return window.localStorage.getItem(DEMO_KEY) === "1";
  } catch {
    return false;
  }
}

/** Switch between sample data and the live chain. The data source is fixed at load, so this reloads. */
export function setDemo(on: boolean, to?: string) {
  try {
    window.localStorage.setItem(DEMO_KEY, on ? "1" : "0");
  } catch {
    // private mode: the URL parameter below still works for this page load
  }
  const url = new URL(to ?? window.location.pathname, window.location.origin);
  url.searchParams.set("demo", on ? "1" : "0");
  window.location.assign(url.toString());
}

export const config: WebConfig = {
  network: env.VITE_NETWORK === "mainnet" ? "mainnet" : "testnet",
  grpcUrl: env.VITE_SUI_GRPC_URL ?? (env.VITE_NETWORK === "mainnet" ? "https://fullnode.mainnet.sui.io:443" : "https://fullnode.testnet.sui.io:443"),
  packageId: env.VITE_PACKAGE_ID ?? "",
  configId: env.VITE_CONFIG_ID ?? "",
  enclaveConfigId: env.VITE_ENCLAVE_CONFIG_ID ?? "",
  enclaveId: env.VITE_ENCLAVE_ID ?? "",
  walrusPublisher: env.VITE_WALRUS_PUBLISHER ?? "https://publisher.walrus-testnet.walrus.space",
  walrusAggregator: env.VITE_WALRUS_AGGREGATOR ?? "https://aggregator.walrus-testnet.walrus.space",
  walrusEpochs: Number(env.VITE_WALRUS_EPOCHS ?? 53),
  canGoLive: !!env.VITE_PACKAGE_ID,
  demo: env.VITE_DEMO === "1" || !env.VITE_PACKAGE_ID || demoChosen(),
  runnerUrl: (env.VITE_RUNNER_URL ?? "").replace(/\/$/, ""),
  enokiApiKey: env.VITE_ENOKI_API_KEY ?? "",
  googleClientId: env.VITE_GOOGLE_CLIENT_ID ?? "",
  linkOrigin: env.VITE_LINK_ORIGIN ?? "https://chek.app",
};
