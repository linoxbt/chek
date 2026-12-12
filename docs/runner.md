# Runner

`packages/runner` moves every giveaway from close to payout. It is a convenience, not a trust
point: every step it takes can be taken by anyone, and if it stops, campaigns refund after 48 h.

## What it does each tick (default every 15 s)

1. Reads new `Created` events for the package and adds those campaigns.
2. For each active campaign, reads its object from Sui and takes the next step (`src/plan.ts`):

| Campaign state | Step |
| --- | --- |
| OPEN, before close + 30 s | wait |
| OPEN, close + 30 s to close + 6 h | ask the enclave for a snapshot |
| OPEN, holding a signed snapshot, before close + 48 h | `commit_snapshot` |
| OPEN, after close + 48 h | `expire` |
| COMMITTED | `draw` |
| DRAWN | `distribute_*` for unpaid ranks (50 per transaction), then `reclaim_unused*` |
| CANCELLED, EXPIRED, or SETTLED with no entrants, object prizes left | `refund_objects` |
| anything else settled | retire the campaign |

Up to six steps per campaign per tick, so a healthy close-to-paid run takes one tick (NFR2).

## What it checks before committing

- The rules blob on Walrus hashes to the campaign's `rules_hash` (before calling the enclave).
- The enclave's public key is the registered `Enclave<CHEK>`'s key, and that enclave's config
  version is the one the campaign pinned (otherwise `commit_snapshot` would abort EWrongEnclave).
- Every Verify-page check passes (`verifySnapshotResponse`): signature, payload bytes, document
  hash, document ↔ payload fields, entrants' Merkle root.
- The payload's campaign fields equal the campaign's.
- The snapshot document reads back from Walrus with the same hash.

## Failures

Retries back off from 1 s, doubling, up to 10 min. After 6 failures in a row, or at once for a
permanent problem (a check above failing, HTTP 400/401 from the enclave), it alerts once
(log, and Telegram when configured). A 409 from the enclave (too early) waits a minute. A Move
abort meaning someone else already took the step (EWrongState, EPaid, ENothingUnused) is not a
failure. A held snapshot survives transient commit failures and is dropped on an abort that can
never succeed (EBadSig, EMismatch, EWindow, EWrongEnclave).

## State

`STATE_FILE` (JSON) caches the event cursor, the campaign list and snapshots held for commit.
It is not a record: chain plus Walrus can rebuild everything, and losing it costs at most one
repeated enclave request (cached by the enclave for an hour). No Redis: see the note below.

## Configuration

| Variable | Required | Default |
| --- | --- | --- |
| `NETWORK` | | `testnet` |
| `PACKAGE_ID`, `ENCLAVE_ID` | yes | from `deploy/<network>.json` (`package_id`, last `enclaves[].enclave_id`) |
| `ENCLAVE_URL`, `ENCLAVE_HMAC_KEY` | yes | the enclave's private address; the key in its secret |
| `RUNNER_KEY` | yes | `suiprivkey…` of a funded address (it pays gas) |
| `SUI_GRPC_URL` | | public full node for the network |
| `WALRUS_MODE` | | `sdk`: the runner stores blobs on Walrus itself, paying from its own wallet (WAL for storage, a small SUI tip for the upload relay). On Testnet it swaps SUI for WAL through Walrus's exchange when WAL runs low (0.3 SUI at a time). `http`: public or private publishers only |
| `WALRUS_UPLOAD_RELAY` | | Walrus's upload relay for the network (`upload-relay.testnet.walrus.space`, `upload-relay.mainnet.walrus.space`). Empty: send straight to the storage nodes. In `sdk` mode the runner tries the relay, then the storage nodes, then the publishers |
| `WALRUS_PUBLISHER`, `WALRUS_AGGREGATOR` | publisher in `http` mode on Mainnet | public Testnet endpoints. `WALRUS_PUBLISHER` can list several URLs separated by commas; uploads try each in turn and back off twice (2 s, 6 s) when publishers answer 429 or 5xx. In `sdk` mode they are the last resort |
| `WALRUS_EPOCHS` | | 53 on Testnet (its maximum), 26 on Mainnet (~1 year) |
| `POLL_MS`, `STATE_FILE`, `PORT` | | 15000, `./runner-state.json`, 8080 |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | | alerts to Telegram |

Run with `pnpm --filter @chek/runner start`. `GET /health` and `GET /status` (per-campaign
state, last step, last error; no secrets) are served on `PORT`.

## Decisions to confirm

- **No Redis/BullMQ (spec section 17).** Every step reads chain state first and repeating one is
  harmless, so one runner needs no job queue or locks. Two runners would only duplicate
  transactions that abort. Add a lock if you ever run several.
- **gRPC, not JSON-RPC.** `@mysten/sui` 3.x has removed JSON-RPC, so the runner uses
  `SuiGrpcClient`. Public full nodes have since switched JSON-RPC off too, so the enclave resolves SuiNS
  names through Sui GraphQL (`address(name:)` on graphql.testnet.sui.io), which closed risk A4.
- **Blob IDs on-chain** (`rules_blob`, `blob_id`) are the UTF-8 bytes of the Walrus blob ID string.

## Deploying (Railway)

`railway.json` at the repository root builds `packages/runner/Dockerfile` (from the repository root, so the
workspace's `@chek/core` comes along) and health-checks `/health`. Mount a volume at `/data`: it holds the
state file and, unless `RUNNER_KEY` is set, the runner's own signing key, created on first start (the log and
`/status` show its address; fund it with SUI for gas). The key never leaves the volume.

| Variable | Needed | Notes |
| --- | --- | --- |
| `PACKAGE_ID` | yes | From `deploy/<network>.json` |
| `NETWORK` | no | `testnet` (default) or `mainnet` |
| `ENCLAVE_URL`, `ENCLAVE_ID`, `ENCLAVE_HMAC_KEY` | once the enclave runs | Without them the runner waits on snapshots; giveaways still expire and refund after the 48 h commit window, and draws and payouts still run |
| `RUNNER_KEY` | no | A `suiprivkey…` to use instead of the volume key |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | no | Operator alerts |
| `X_BEARER_TOKEN` | for the live feed | Turns on the live activity feed |
| `LIVE_FEED`, `LIVE_POLL_MS` | no | `off` disables the feed; how often replies are read (default 3 600 000 ms = 1 hour) |
| `CONFIG_ID`, `ENCLAVE_CONFIG_ID` | for Try a real draw | Public object IDs from `deploy/testnet.json`; Testnet only ([docs](proof-features.md)) |
| `TRY_DEMO`, `TRY_DAILY` | no | `off` disables Try a real draw; draws allowed per day (default 20) |

## Live activity feed

While a giveaway is open, the runner polls X recent search once an hour (`LIVE_POLL_MS`), plus once more after close, (`conversation_id:<post> is:reply`, incrementally
with `since_id`) and runs the rules over everything seen so far with `runFilter` from `@chek/core`, the
TypeScript port of the enclave's filter that is cross-checked against it. SuiNS names resolve through Sui
GraphQL, as in the enclave. The rules come from Walrus and must match the on-chain `rules_hash`. Judged Draw
entries show as "awaiting judge": the AI only runs in the enclave at close. `GET /feed/<campaign id>`
serves it to the website with CORS; it's public, read-only data about public replies.

It is provisional by design. The enclave's signed snapshot at close is the only entrant list that counts.
Each reply is read twice (here and by the enclave), so X read costs roughly double; `LIVE_FEED=off` stops it.

## Rules uploads

`POST /rules` stores a giveaway's rules on Walrus for the website, so organizers need no WAL and no publisher
of their own (Mainnet has no public publisher). It accepts only a canonical RulesV1 document under 8 KB,
rate-limited per IP (30 per hour), and returns `{ blobId, rulesHash }`. The runner pays for this storage
from its own wallet (`WALRUS_MODE=sdk`), so keep it funded: on Mainnet with WAL as well as SUI.

All transactions the runner signs (draws, payouts, refunds, Try a real draw, Walrus storage) go through one
queue, one at a time, because they share one signer and its gas coin.
