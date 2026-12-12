# Proof features

Four features that let anyone, including a hackathon reviewer with no wallet, see that Chek's money moves
only the way the contract says.

## Try a real draw (`/try`)

Paste any Sui address, press one button, and watch a real giveaway run on Sui Testnet:

1. The runner creates a 0.02 SUI on-chain Random Draw for 2 winners, funds it and opens entries (one
   transaction). Entries stay open 75 seconds; the contract's minimum is 1 minute.
2. Three tickets enter. Yours pays out to the address you pasted; two house tickets pay out to Chek's own
   wallets. Each ticket is signed by a fresh throwaway key with the runner paying gas (a sponsored
   transaction), and uses `enter_to` so the prize goes to your address, not the throwaway key.
3. After close, the runner's normal loop calls `draw_entries` (Sui Random) and delivers the prizes.

Every step links to its transaction. Your odds are 2 in 3, exactly as the contract computes them.

Limits (in the runner): 2 per address and 4 per IP a day, 20 a day overall (`TRY_DAILY`), and at most 3
being set up at once. It runs only on Testnet, and only when the runner has `CONFIG_ID` and
`ENCLAVE_CONFIG_ID` (public object IDs from `deploy/testnet.json`). `TRY_DEMO=off` turns it off.
Runner API: `POST /try {"address": "0x…"}` returns the job; `GET /try/<id>` returns its progress.

## Proof ledger (`/proof`)

Every event the `campaign` module has emitted, newest first, read straight from a Sui full node
(`listEvents` filtered by module). Each row says what happened in plain words, which giveaway, who sent the
transaction (organizer, entrant, sponsor, or "anyone" for permissionless steps like draws and payouts) and
links to the transaction. Totals at the top: SUI locked, paid to winners, and returned.

## Co-funding

An organizer can let others add to a coin prize: tick "Let others add to the prize" when creating it
(`allow_sponsors` with a minimum amount). Anyone can then `sponsor` the giveaway while it's a draft or open,
up to 50 sponsors. The contract records each sponsor's total. If the giveaway is refunded (nobody entered,
cancelled, or expired), each sponsor gets back exactly what they put in and the rest goes to the organizer.
Otherwise it all goes to the winners. Tests: `sponsors_get_their_own_money_back_when_nobody_enters`,
`sponsorship_is_paid_to_the_winner`, `sponsorship_closes_with_entries`.

## Live prize badge

`GET <runner>/badge/<giveaway id>.svg` returns a small image ("90 SUI locked · 3 winners · open", then
"paid · verified") rendered from the giveaway's on-chain state, cached for 30 seconds. The giveaway's
Details tab has Markdown and HTML snippets to paste into a site or README.

## For judges (`/judges`) and Try to break it (`/break-it`)

`/judges` is a two-minute tour: run a real draw, verify a finished giveaway, read the ledger, try to break
it. `/break-it` lists eleven ways someone might cheat (picking friends, re-rolling, changing rules, keeping
the prize, never drawing, entering twice, faking the AI-judged list…), why each fails, and links to the
contract line and the Move tests that stop it.
