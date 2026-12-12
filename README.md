# Chek

Provably fair giveaways on Sui. The prize is escrowed on-chain before entries open, entrants join
with one wallet transaction (or, optionally, by replying to an X post), Sui's on-chain randomness
picks the winners, and prizes are paid straight to the winners' wallets. Anyone can check every step.

**Two ways to enter**, chosen per giveaway:

- **In the Chek app (default, no X needed).** Entries are recorded on the giveaway object itself.
  Organizers can require a SuiNS name, holding an NFT or a minimum coin balance, and a refundable
  deposit. A Random Draw needs no enclave, AWS or AI: the contract draws from its own entry list.
  A Judged Draw adds a written answer per entry, which the attested enclave judges against the
  published rubric after close ([docs/onchain-entries.md](docs/onchain-entries.md)).
- **By replying on X.** An attested Nautilus enclave reads the replies, applies the rules and
  signs the entrant list. This needs the X API, which is paid.

The full design is in the Chek Build Specification v1.0.

**Live on Sui Testnet:** https://chek-giveaways.netlify.app · package `0xd54229c23cbf9242ec295f61f7998232fbcbe86daa6c6a28f941a46b1989104c` ([deploy/testnet.json](deploy/testnet.json)) · runner [status](https://runner-production-7a6a3ecb.up.railway.app/status). Add `?demo=1` for the sample draw. Snapshots wait for the AWS enclave; until then giveaways can be created and opened, and refund after the 48 h commit window.

**See it for yourself:** [run a real draw with no wallet](https://chek-giveaways.netlify.app/try) · [every transaction](https://chek-giveaways.netlify.app/proof) · [try to break it](https://chek-giveaways.netlify.app/break-it) · [for judges](https://chek-giveaways.netlify.app/judges) ([docs/proof-features.md](docs/proof-features.md))

**Setup:** [docs/setup-guide.md](docs/setup-guide.md) (X, Anthropic and AWS keys, the enclave, Google sign-in) · [docs/mainnet.md](docs/mainnet.md)

## Build phases

| Phase | Dates (2026) | Status |
| --- | --- | --- |
| 0. Foundations: repo, shared encoding library, test vectors, CI | 26–27 Nov | Done |
| 1. Move package | 27 Nov – 2 Dec | Contract and 88 unit tests pass; open: gas-equality check (AC10, needs Testnet) and a randomized conservation test |
| 2. Enclave spike and go/no-go | 26 Nov – 2 Dec | Code, scripts and runbook ready; the run needs AWS, X and Anthropic accounts ([runbook](docs/enclave-spike.md)) |
| 3. Snapshot engine | 3–9 Dec | Code complete and tested with mocks ([API](docs/snapshot-api.md)); live run needs the Phase 2 enclave and API accounts |
| 4. Runner | 6–11 Dec | Code complete, tested with fakes ([docs](docs/runner.md)); live run needs Testnet deploy and enclave |
| 5. Judged Draw and web app | 10–14 Dec | Web app and Verify page done, tested on demo data at 375 px and desktop ([docs](docs/web.md)); live use needs the Testnet deploy |
| 6. Testnet hardening | 12–16 Dec | Contract, runner and website live on Testnet ([deploy/testnet.json](deploy/testnet.json)); live activity feed and participant pages built; waits on the enclave for end-to-end draws |
| 7. Mainnet and submission | 16–28 Dec | Ready to publish once funded: Walrus write path through the runner, Mainnet enclave build flag, [runbook](docs/mainnet.md) |

## Repository layout

```
packages/core/        TypeScript: canonical rules JSON, Blake2b-256, BCS leaves, Merkle tree, Move error map, Verify checks
packages/web/         React app: create, post and open giveaways, public list, Verify page
packages/runner/      Node service: snapshot, Walrus upload, commit, draw, payouts, refunds
enclave/chek-enclave/ Nautilus template + Chek enclave app; src/chek-core is the Rust twin of packages/core
deploy/               Testnet/Mainnet publish, enclave config and registration scripts
move/chek/            Sui Move package: config, enclave_app, snapshot, merkle, campaign
move/enclave/         Vendored Nautilus enclave package
fixtures/vectors.json Shared test vectors all three must reproduce
docs/                 Rules and encoding reference, contract reference
```

## Develop

Requirements: Node 20+, pnpm 10, Rust stable, and the Sui CLI for Move.

```sh
pnpm install
pnpm typecheck && pnpm test          # TypeScript
(cd enclave/chek-enclave/src/chek-core && cargo test)  # Rust
(cd move/chek && sui move test)       # Move
pnpm --filter @chek/web dev           # web app on demo data (no env needed)
pnpm vectors                          # regenerate shared vectors after changing an encoding
```

## License

MIT
