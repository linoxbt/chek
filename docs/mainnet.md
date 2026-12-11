# Mainnet launch runbook

The contract, runner and website are network-agnostic; Mainnet is configuration plus three things only the
owner can provide: Mainnet SUI, WAL for Walrus storage, and the enclave. Testnet is live and stays as the
staging environment (`deploy/testnet.json`).

## What it needs

| Item | Amount (estimate) | Used for |
| --- | --- | --- |
| SUI in the deployer (`0x9a4e…4054`, or any key you choose) | ~1.3 SUI | Publishing (~1.2 SUI storage, measured on Testnet) and the enclave-config transaction |
| SUI for the runner | ~0.5 SUI to start | Gas for expire, commit, draw and payout transactions |
| SUI + WAL for the Walrus publisher wallet | ~0.5 SUI + ~5 WAL to start | Storing rules (organizers) and snapshots (runner). Monitor and top up |
| The enclave, built with `--features chek,mainnet` | Phase 2 (AWS, X, Anthropic) | Snapshots. Without it, Mainnet giveaways can open but refund after 48 h |
| The giveaway link domain (`chek.app` today) | Decision | The enclave only counts posts that link to this host |

Keep users off Mainnet until the enclave is registered: before that, no giveaway can be drawn.

## Steps

1. **Publish.** Get Mainnet bytecode from the `bytecode` workflow (same Move sources as Testnet), then:
   `node packages/runner/scripts/deploy.mjs --network mainnet --bytecode bytecode.json --key deployer.key --admin <your address> --out deploy/mainnet.json`
   It dry-runs first, publishes, creates the EnclaveConfig with placeholder PCRs, and hands AdminCap,
   PcrAdmin and UpgradeCap to `--admin`.
2. **Walrus publisher.** On Railway, a private service running the official Walrus publisher
   (`walrus publisher`, Mainnet config) with its own wallet funded with SUI and WAL. Keep it on the private
   network only: the runner's `POST /rules` is the public door, and it accepts only canonical rules files.
3. **Runner.** A second Railway service (or environment): `NETWORK=mainnet`, `PACKAGE_ID` from
   `deploy/mainnet.json`, `STATE_FILE=/data/runner-state.json`, `WALRUS_PUBLISHER=http://<publisher>.railway.internal:<port>`,
   a `/data` volume. Fund the address it logs.
4. **Enclave.** Build with `--features chek,mainnet` (SuiNS via graphql.mainnet.sui.io), run `update_pcrs` from
   the admin wallet with the real PCRs, register the enclave, then give the runner `ENCLAVE_URL`, `ENCLAVE_ID` and
   `ENCLAVE_HMAC_KEY`.
5. **Website.** A Netlify site (or the production context) built with `VITE_NETWORK=mainnet`, the Mainnet
   `VITE_PACKAGE_ID`, `VITE_CONFIG_ID`, `VITE_ENCLAVE_CONFIG_ID` and the Mainnet `VITE_RUNNER_URL`. Rules go
   through the runner, so no public publisher is needed.
6. **Smoke test** with a small SUI giveaway end to end before announcing.
