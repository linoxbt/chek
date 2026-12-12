import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useCurrentAccount, useDAppKit } from "@mysten/dapp-kit-react";
import { explainAbort, Status, type Campaign } from "@chek/core";
import { config } from "../lib/config.ts";
import { chainIds, explorerTx, fmtSui, parseSui, short } from "../lib/app.ts";
import { sponsorTx } from "../lib/organizer.ts";
import { useNow } from "../lib/time.ts";

/** Who added to the prize, and (while entries are open) a way to add more. Coin prizes with sponsors allowed. */
export function SponsorCard({ campaign: c }: { campaign: Campaign }) {
  const now = useNow(1000);
  const account = useCurrentAccount();
  const dAppKit = useDAppKit();
  const qc = useQueryClient();
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  if (c.sponsorMin === null) return null;

  const total = c.sponsors.reduce((s, x) => s + x.amount, 0n);
  const open = (c.status === Status.OPEN && c.closesAt > now) || c.status === Status.DRAFT;
  const mist = parseSui(amount);
  const ok = mist !== null && mist >= c.sponsorMin && c.sponsors.length < 50;
  const me = config.demo ? null : account?.address ?? null;

  async function give() {
    if (!me || mist === null) return;
    setBusy(true);
    setError(null);
    try {
      const res = await dAppKit.signAndExecuteTransaction({ transaction: sponsorTx(chainIds, c.id, c.coinType, me, mist) });
      if (res.$kind === "FailedTransaction") throw new Error(explainAbort(res.FailedTransaction.status.error?.message ?? "The transaction failed."));
      setDone(res.Transaction.digest);
      setAmount("");
      await qc.invalidateQueries();
    } catch (e) {
      setError(e instanceof Error ? explainAbort(e.message) : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card sponsor-card" aria-label="Sponsors">
      <div className="card-head">
        <span className="mono-label">Sponsors</span>
        <span className="mono-label dim">{c.sponsors.length} · {fmtSui(total)} SUI added</span>
      </div>
      <p className="dim small">
        Anyone can add to this prize until entries close. If the giveaway is refunded, each sponsor gets back exactly what they gave; otherwise it all goes to
        the winners.
      </p>
      {c.sponsors.length > 0 && (
        <ul className="sponsor-list">
          {c.sponsors.map((s) => (
            <li key={s.address}>
              <span className="mono">{short(s.address)}</span>
              <span className="mono">{fmtSui(s.amount)} SUI</span>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <div className="sponsor-form">
          <label className="mono-label" htmlFor="sponsor-amount">Add to the prize (SUI)</label>
          <div className="row">
            <input id="sponsor-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={`at least ${fmtSui(c.sponsorMin)}`} />
            <button className="btn" disabled={!me || !ok || busy} onClick={give}>
              {busy ? "Confirm in your wallet…" : "Add"}
            </button>
          </div>
          {config.demo && <p className="dim small">Adding is off in demo mode. On Testnet this button signs one transaction.</p>}
          {!config.demo && !me && <p className="dim small">Connect a wallet to add to the prize.</p>}
          {amount && mist !== null && mist < c.sponsorMin && <p className="hint bad">The smallest sponsorship is {fmtSui(c.sponsorMin)} SUI.</p>}
          {error && <p className="hint bad">{error}</p>}
          {done && (
            <p className="hint ok">
              Added. <a href={explorerTx(done)}>View the transaction ↗</a>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
