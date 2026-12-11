# Web app (`packages/web`)

React + Vite. Pages:

The visual design follows the Hexioa Web3 infrastructure template on the Framer Marketplace: near-black surfaces,
a coral brand colour, green/amber/red status words like log lines, mono uppercase labels, a halftone dot glow, bento
cards, numbered step cards, a console in a browser-window frame and an FAQ. It is rebuilt in plain CSS
(`src/styles.css`) with Chek's own content, logo and components, and no template assets or copy. The console
(`src/components/Console.tsx`) is built from a real Verify report: stat tiles, the replies → eligible → winners
funnel and the on-chain trace. Fonts: Plus Jakarta Sans and JetBrains Mono, bundled from `@fontsource-variable`
(OFL). The template's display face, Pliant, is commercial, so it isn't used.

Two layouts. The landing page (`/`) is the marketing site and the only page with a footer. Everything else
runs inside the app shell: a sidebar (Workspace, Organizer, Resources, network status) and a top bar with the
wallet button, no footer. On phones the sidebar becomes a drawer.

| Route | Layout | Page |
| --- | --- | --- |
| `/` | landing | Hero, the four guarantees (driven by the latest verified draw), how it works, console preview, live board, FAQ |
| `/app` | app | Overview: open giveaways, SUI locked, payouts, entrants verified, latest verified draw, recent giveaways |
| `/giveaways` | app | All giveaways with Open / Drawing / Paid out / Refunded tabs; `?f=open` is “Enter a giveaway” |
| `/create` | app | Rules form → canonical rules uploaded to Walrus → one transaction: `create`, `fund_coin` or `deposit_object` × k, `share`, cap to sender |
| `/mine` | app | Giveaways whose `OrganizerCap` the connected wallet holds; drafts open on the post step |
| `/entries` | app | My entries: search by wallet, address or @handle; wins with payout transactions, counted entries, giveaways still open |
| `/g/:id/post` | app | Giveaway link and suggested post text, then paste the post link → `open` (or `cancel`) |
| `/g/:id` | app | Verify page. Open giveaways lead with “How to enter”: the rules as a checklist and a reply composer that writes a reply the enclave accepts (full 0x address or valid SuiNS name, plus any required words) and opens X with it. Then the console, winners, “Was I counted?” and every check |

`/g/<id>` is the public link organizers post on X and the enclave checks for (MD9), so it must not move.

## Verify page checks

All run in the browser from Sui gRPC and the Walrus aggregator only (NFR8); Chek's servers are not asked.
The logic is `src/lib/verify-page.ts`.

1. **Rules**: the Walrus rules document is canonical and hashes to the `rules_hash` fixed at creation; mode matches.
2. **Enclave**: the committing enclave's `config_version` equals the version the giveaway pinned. PCRs are shown under Technical details.
3. **Signature**: checked on-chain by `commit_snapshot` (the page links the transaction). The signature itself is not stored on-chain, so the browser does not recheck it.
4. **Snapshot file**: hash matches `snapshot_hash`, canonical JSON, fields match the committed `SnapshotRef` and campaign, Merkle root rebuilt from the entrants.
5. **Link**: the post contains the giveaway link (`linked`). A missing link is a failed check: the draw can still be fair, but nothing ties the post to this giveaway.
6. **AI rubric** (Judged Draw): Blake2b-256 of the rubric prompt and the model match the document's `ai` block.
7. **Draw**: `min(k, n)` distinct winners, each with a valid Merkle proof against the root.
8. **Payouts**: each `Paid` event went to the winning entrant's address, for `per_winner` on coin prizes.

"Was I counted?" finds an entrant by @handle, address, or reply link. Excluded replies carry no handle in the
snapshot (privacy and size), so they are found by reply link only. The page shows the reason code in plain words.

## Configuration

Build-time `VITE_*` variables (`src/lib/config.ts`): `VITE_NETWORK`, `VITE_SUI_GRPC_URL`, `VITE_PACKAGE_ID`,
`VITE_CONFIG_ID`, `VITE_ENCLAVE_CONFIG_ID`, `VITE_WALRUS_PUBLISHER`, `VITE_WALRUS_AGGREGATOR`,
`VITE_WALRUS_EPOCHS`, `VITE_LINK_ORIGIN`, and for Google sign-in `VITE_ENOKI_API_KEY` (an Enoki *public* key) and
`VITE_GOOGLE_CLIENT_ID`.

With a package ID the app reads the chain; `?demo=1` / `?demo=0` (or the sidebar switch, remembered per browser)
flips between the chain and the sample data. Until the chain has a settled giveaway, the landing page's
showcase uses the sample draw and says so.

## Google sign-in (FR19)

When both `VITE_ENOKI_API_KEY` and `VITE_GOOGLE_CLIENT_ID` are set, "Sign in with Google" (zkLogin through
Enoki) appears in the wallet dialog next to browser wallets; otherwise it's off. Enoki's code is a separate
chunk loaded only in that case. In the Enoki portal, enable Google for the network and add the site's origin;
in Google Cloud, add the same origin to the OAuth client's authorised JavaScript origins.

With no `VITE_PACKAGE_ID`, or with `VITE_DEMO=1`, the app runs on **demo data**: a settled Judged Draw built from
`fixtures/snapshot-e2e.json`, which the Rust enclave pipeline produced in its tests, plus an open giveaway and a draft.
The checks run for real on that data. Demo mode makes no network calls and turns off creating and opening.

## Known limits

- Rules are uploaded through the public Walrus Testnet publisher. Mainnet needs our own publisher or an upload relay (Phase 7).
- Bundle: each page is its own chunk; React (108 kB gzipped) and the Sui SDK and wallet kit (167 kB gzipped) are
  long-lived vendor chunks; the app itself is about 13 kB gzipped plus the page you open.

## Tests

`pnpm --filter @chek/web test` runs the unit tests (Vitest, `test/`). `pnpm --filter @chek/web e2e` builds the app
in demo mode and runs the Playwright suite in `e2e/` on desktop and phone viewports: landing and app layouts,
footer only on the landing page, all 12 checks on the sample draw, the entrants tab, "Was I counted?", filters,
the go-to box, the phone menu, the create form and the brand assets. CI runs both.
