import { Link } from "react-router";
import { CONTRACT, moveTest, src } from "../lib/source.ts";

interface Attack {
  who: string;
  try: string;
  why: string;
  code: { label: string; href: string };
  tests: string[];
}

const ATTACKS: Attack[] = [
  {
    who: "Organizer",
    try: "Pick my friends as the winners.",
    why: "The draw function takes no list of winners. It asks Sui's on-chain randomness (the Random object, run by the validators) for indexes into the entry list, inside an entry function nobody else can wrap.",
    code: { label: "draw_entries in campaign.move", href: src(CONTRACT, 769) },
    tests: ["each_entrant_wins_at_the_expected_rate", "every_ordering_is_equally_likely", "winners_are_distinct_and_in_range"],
  },
  {
    who: "Organizer",
    try: "Draw again until a friend wins.",
    why: "A giveaway can be drawn once. After the draw its state moves on and a second draw aborts. Sui also refuses transactions that inspect a random result and then carry on, so a draw can't be tried and quietly thrown away.",
    code: { label: "draw_with state check", href: src(CONTRACT, 761) },
    tests: ["draw_twice_aborts", "onchain_draw_before_close_aborts"],
  },
  {
    who: "Organizer",
    try: "Change the rules after people enter.",
    why: "The rules file's hash is fixed when the giveaway is created, and entry requirements freeze when entries open. A Judged Draw snapshot built on different rules is rejected.",
    code: { label: "require_object and friends (draft only)", href: src(CONTRACT, 486) },
    tests: ["requirements_are_frozen_after_open", "commit_rejects_other_rules_hash"],
  },
  {
    who: "Organizer",
    try: "Open entries without really having the prize.",
    why: "Entries can't open until the prize is locked in the giveaway object. From then on only the contract moves it, and only to winners or back as a refund.",
    code: { label: "open_entries", href: src(CONTRACT, 516) },
    tests: ["open_entries_needs_the_prize", "open_rejects_empty_pool", "fund_after_open_aborts", "cancel_after_open_aborts"],
  },
  {
    who: "Organizer",
    try: "Keep part of the prize.",
    why: "Every MIST locked goes to a winner or back to whoever put it in. A randomized test checks this over many prize sizes, winner counts and entrant counts, including expiry and fewer entrants than prizes.",
    code: { label: "return_pool", href: src(CONTRACT, 1023) },
    tests: ["prize_is_conserved_for_every_k_and_n", "prize_accounting_case_00", "fewer_entrants_than_winners_splits_pool_and_returns_remainder"],
  },
  {
    who: "Organizer",
    try: "Never run the draw, and sit on the prize.",
    why: "Anyone can trigger the draw once entries close, and anyone can deliver prizes, so winners need no gas. An X giveaway that never gets its snapshot can be expired by anyone after 48 hours, refunding the prize. An on-chain giveaway can't be expired back to the organizer instead of drawn.",
    code: { label: "expire", href: src(CONTRACT, 741) },
    tests: ["expire_after_48_hours_refunds", "onchain_draw_cannot_be_expired_back_to_the_organizer"],
  },
  {
    who: "Organizer",
    try: "Keep the sponsors' money if nobody enters.",
    why: "Each sponsor's amount is recorded. On a refund every sponsor gets back exactly what they put in, and only the rest goes to the organizer.",
    code: { label: "sponsor and return_pool", href: src(CONTRACT, 1023) },
    tests: ["sponsors_get_their_own_money_back_when_nobody_enters", "sponsorship_is_paid_to_the_winner", "sponsorship_closes_with_entries"],
  },
  {
    who: "Entrant",
    try: "Enter many times from one wallet.",
    why: "The contract keeps every entering wallet and every payout wallet in a set. A second entry by either aborts. An NFT used to qualify can back only one entry.",
    code: { label: "enter_to duplicate check", href: src(CONTRACT, 590) },
    tests: ["entering_twice_aborts", "a_payout_wallet_cannot_enter_again", "one_object_backs_only_one_entry"],
  },
  {
    who: "Entrant",
    try: "Enter after the deadline, or without meeting the requirements.",
    why: "The contract checks the clock, the required NFT or coin balance, the allowlist proof and the exact deposit before it records an entry.",
    code: { label: "enter_to checks", href: src(CONTRACT, 576) },
    tests: ["entering_after_close_aborts", "entering_without_the_required_object_aborts", "coin_holder_below_minimum_aborts", "someone_elses_allowlist_proof_aborts", "wrong_deposit_aborts"],
  },
  {
    who: "Anyone",
    try: "Get paid twice, or pay someone who didn't win.",
    why: "Each prize slot is marked paid once, and it can only go to the address the draw chose for that rank.",
    code: { label: "distribute_entry_coin", href: src(CONTRACT, 885) },
    tests: ["onchain_payout_twice_aborts", "distribute_twice_aborts", "distribute_rejects_a_non_winner", "distribute_rejects_another_address"],
  },
  {
    who: "Anyone",
    try: "Hand the contract a fake AI-judged entrant list.",
    why: "A Judged Draw list must be signed by an enclave registered with the exact build fingerprints (PCRs) on-chain. For on-chain entries it must also cover every entry. Tampered or partial lists are rejected.",
    code: { label: "commit_verified", href: src(CONTRACT, 663) },
    tests: ["commit_rejects_a_bad_signature", "commit_tampered", "judged_onchain_snapshot_must_count_every_entry", "commit_rejects_an_enclave_from_another_config_version"],
  },
];

/** Every way someone might cheat, why it fails, and the code and tests that stop it. */
export function BreakIt() {
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="app-title">Try to break it</h1>
          <p className="dim">
            Chek is built so nobody has to trust the organizer, the entrants or Chek itself. Here's each way someone might cheat, why it fails, and the line of contract code and the tests that stop it. Every test runs in CI on each commit.
          </p>
        </div>
      </div>
      <ol className="attacks">
        {ATTACKS.map((a, i) => (
          <li key={i} className="card attack">
            <div className="attack-head">
              <span className="num mono">{String(i + 1).padStart(2, "0")}</span>
              <span className={`role-chip role-${a.who === "Organizer" ? "organizer" : a.who === "Entrant" ? "entrant" : "anyone"}`}>{a.who}</span>
              <h2>"{a.try}"</h2>
            </div>
            <p><span className="mono-label fail-label">Why it fails</span> {a.why}</p>
            <p className="attack-refs small">
              <a href={a.code.href} target="_blank" rel="noreferrer">{a.code.label} ↗</a>
              {a.tests.map((t) => (
                <a key={t} className="mono" href={moveTest(t)} target="_blank" rel="noreferrer">{t}</a>
              ))}
            </p>
          </li>
        ))}
      </ol>
      <div className="card">
        <h2 className="card-title">Found a way?</h2>
        <p className="dim">
          Open an issue on <a href="https://github.com/linoxbt/chek/issues" target="_blank" rel="noreferrer">GitHub</a>. Want to watch it hold up? <Link to="/try">Run a real draw</Link> or read every transaction on the <Link to="/proof">Proof</Link> page.
        </p>
      </div>
    </div>
  );
}
