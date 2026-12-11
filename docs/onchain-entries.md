# On-chain entries

A giveaway created with `platform: "sui"` rules takes entries as Sui transactions instead of X replies.
Nothing in this path calls the X API.

## Organizer setup (draft only, frozen once entries open)

| Call | Effect |
| --- | --- |
| `use_onchain_entries` | Switches the draft to on-chain entries |
| `require_object<C, T>` | Entrant must own an object of type `T` (an NFT, a SuiNS registration). Each object can back one entry. Up to 3 types. |
| `require_coin<C, T>(min)` | Entrant must show a `Coin<T>` worth at least `min` |
| `require_deposit(mist)` | Entrant locks this much SUI (≤ 10 SUI); returned after the draw, winner or not |
| `require_allowlist(root)` | Entrant must be in a Merkle allowlist (contract only; the web app has no list publisher yet) |
| `open_entries` | Opens the giveaway; requirements can no longer change |

## Entering

One transaction: `begin_entry` returns a ticket, each `prove_*` call stamps one requirement, and `enter`
checks the ticket, the deposit, the time window, the cap and that the wallet has not entered before.
In a Judged Draw `enter` also stores the entrant's answer (1–500 bytes).

## Drawing

- **Random Draw:** after close anyone calls `draw_entries`; Sui Random picks `k` distinct entries.
  Payouts go to `entry_list[winner]`. No enclave, no snapshot.
- **Judged Draw:** after close the runner asks the enclave for a snapshot. The enclave reads the
  campaign object and its answers table from Sui GraphQL itself (it checks the object type, the
  source, mode, open and close times, and that the chain read is past close), judges the first
  `max_judged` answers against the rubric, and signs a snapshot whose leaves use the entry index as
  `author_id`. `commit_snapshot` additionally checks that `replies_seen` equals the number of entries
  on-chain. Verify in the browser checks that every passed entrant is the wallet recorded at that
  entry number and that every entry is accounted for exactly once.

## Deposits

After the draw (or if nobody entered) the runner calls `refund_deposits` in batches of 100, in entry
order, until every deposit is back.
