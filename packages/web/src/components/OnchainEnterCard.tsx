import { useState } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentAccount, useDAppKit } from "@mysten/dapp-kit-react";
import { explainAbort, Mode, type Campaign, type RulesV1 } from "@chek/core";
import { config } from "../lib/config.ts";
import { chainIds, fmtSui, reader } from "../lib/app.ts";
import { enterTx } from "../lib/organizer.ts";
import { describeOnchain, typeLabel } from "../lib/participant.ts";
import { countdown, useNow } from "../lib/time.ts";
import { Dot } from "./ui.tsx";

const MAX_ANSWER = 500;

/** For an open giveaway with on-chain entries: what's required, whether this wallet meets it, and Enter. */
export function OnchainEnterCard({ campaign: c, rules }: { campaign: Campaign; rules: RulesV1 | null }) {
  const now = useNow(1000);
  const account = useCurrentAccount();
  const dAppKit = useDAppKit();
  const qc = useQueryClient();
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const me = config.demo ? null : account?.address ?? null;
  const judged = c.mode === Mode.JUDGED;
  const closed = c.closesAt <= now;
  const reqs = describeOnchain(c, rules, fmtSui);

  // What this wallet holds against each requirement.
  const holdings = useQuery({
    queryKey: ["holdings", c.id, me],
    enabled: !!me,
    queryFn: async () => {
      const objects = await Promise.all(c.reqs.objectTypes.map(async (type) => ({ type, ids: await reader.ownedOfType(me!, type) })));
      const coin = c.reqs.coinType ? await reader.balance(me!, c.reqs.coinType) : null;
      const sui = await reader.balance(me!, "0x2::sui::SUI");
      return { objects, coin, sui };
    },
  });

  const entered = me ? c.entries.indexOf(me) : -1;
  const h = holdings.data;
  const missing: string[] = [];
  if (h) {
    for (const o of h.objects) if (o.ids.length === 0) missing.push(`Own ${typeLabel(o.type)}`);
    if (c.reqs.coinType && (h.coin ?? 0n) < c.reqs.coinMin) missing.push(`Hold at least ${c.reqs.coinMin} units of ${c.reqs.coinType.split("::").at(-1)}`);
    if (h.sui < c.reqs.depositMist) missing.push(`Have ${fmtSui(c.reqs.depositMist)} SUI for the deposit, plus gas`);
  }
  const answerOk = !judged || (answer.trim().length > 0 && new TextEncoder().encode(answer).length <= MAX_ANSWER);
  const full = c.entries.length >= c.maxEntrants;
  const canEnter = !!me && !!h && missing.length === 0 && entered < 0 && answerOk && !closed && !full;

  async function enter() {
    if (!me || !h) return;
    setError(null);
    setBusy(true);
    try {
      const tx = enterTx(chainIds, {
        campaignId: c.id,
        coinType: c.coinType,
        sender: me,
        objectIds: h.objects.map((o) => ({ type: o.type, id: o.ids[0]! })),
        coin: c.reqs.coinType ? { type: c.reqs.coinType, min: c.reqs.coinMin } : null,
        depositMist: c.reqs.depositMist,
        answer: judged ? answer.trim() : "",
      });
      const res = await dAppKit.signAndExecuteTransaction({ transaction: tx });
      if (res.$kind === "FailedTransaction") throw new Error(explainAbort(res.FailedTransaction.status.error?.message ?? "The transaction failed."));
      setDone(res.Transaction.digest);
      await qc.invalidateQueries();
    } catch (e) {
      setError(e instanceof Error ? explainAbort(e.message) : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card enter-card" aria-label="How to enter">
      <header className="card-head">
        <span className="mono-label">How to enter</span>
        <span className="mono-label count"><Dot tone={closed ? "idle" : "bad"} /> {closed ? "closed" : `closes in ${countdown(c.closesAt, now)}`}</span>
      </header>
      <div className="enter-grid">
        <div>
          <h3>Enter with your wallet. One transaction.</h3>
          <p className="dim small">
            Your entry is recorded on the giveaway itself, so anyone can count the entrants. {c.entries.length} {c.entries.length === 1 ? "wallet has" : "wallets have"} entered so far.
          </p>
          <ol className="reqs">
            {reqs.map((r) => (
              <li key={r.text}>
                <span className="tick" aria-hidden>✓</span>
                <div>
                  <strong>{r.text}</strong>
                  {r.detail && <span className="dim small">{r.detail}</span>}
                </div>
              </li>
            ))}
          </ol>
        </div>
        <div className="composer">
          {judged && (
            <label className="field">
              <span className="label">Your answer</span>
              <textarea rows={4} value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={MAX_ANSWER} placeholder="Write your entry for the judge" />
              <span className="hint">Up to {MAX_ANSWER} bytes. It is stored on-chain with your entry and judged after close.</span>
            </label>
          )}
          {config.demo ? (
            <p className="hint">Entering is off in demo mode. On Testnet this button signs one transaction.</p>
          ) : !me ? (
            <p className="hint">Connect a wallet to enter.</p>
          ) : entered >= 0 || done ? (
            <p className="ok-note" role="status">
              You're in{entered >= 0 ? ` as entry #${entered + 1}` : ""}.{" "}
              {c.reqs.depositMist > 0n && "Your deposit comes back after entries close. "}
              Check <Link to={`/entries?q=${me}`}>My entries</Link> after the draw.
            </p>
          ) : holdings.isPending ? (
            <p className="hint">Checking your wallet…</p>
          ) : (
            missing.length > 0 && (
              <ul className="problems" aria-label="Missing requirements">
                {missing.map((m) => <li key={m}>Missing: {m}</li>)}
              </ul>
            )
          )}
          {full && <p className="hint bad">This giveaway is full.</p>}
          {error && <p className="error" role="alert">{error}</p>}
          {!config.demo && me && entered < 0 && !done && (
            <div className="row">
              <button type="button" className="btn coral" disabled={!canEnter || busy} onClick={() => void enter()}>
                {busy ? "Confirm in your wallet…" : c.reqs.depositMist > 0n ? `Enter · lock ${fmtSui(c.reqs.depositMist)} SUI` : "Enter giveaway"}
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
