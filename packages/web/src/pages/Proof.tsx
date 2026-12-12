import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { config } from "../lib/config.ts";
import { explorerTx, reader, short } from "../lib/app.ts";
import { ErrorBox } from "../components/bits.tsx";
import { Empty, SkeletonRows } from "../components/states.tsx";
import type { LedgerRow } from "../lib/ledger.ts";

const ROLES: { key: "all" | LedgerRow["role"]; label: string }[] = [
  { key: "all", label: "Everything" },
  { key: "organizer", label: "Organizers" },
  { key: "entrant", label: "Entrants" },
  { key: "sponsor", label: "Sponsors" },
  { key: "anyone", label: "Draws & payouts" },
];
const ROLE_WORD: Record<LedgerRow["role"], string> = { organizer: "organizer", entrant: "entrant", sponsor: "sponsor", anyone: "anyone" };

const sui = (m: bigint) => {
  const w = m / 1_000_000_000n;
  const f = (m % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "").slice(0, 3);
  return f ? `${w}.${f}` : `${w}`;
};

/** Every Chek transaction, newest first, labelled by who sent it. Read straight from the chain. */
export function Proof() {
  const q = useQuery({ queryKey: ["ledger"], queryFn: () => reader.ledger(300), refetchInterval: 15_000 });
  const [role, setRole] = useState<(typeof ROLES)[number]["key"]>("all");
  const rows = useMemo(() => (q.data ?? []).filter((r) => role === "all" || r.role === role), [q.data, role]);
  const moved = useMemo(() => {
    const d = q.data ?? [];
    const sum = (k: string) => d.filter((r) => r.kind === k).reduce((a, r) => a + (r.amountMist ?? 0n), 0n);
    return { locked: sum("Funded") + sum("Sponsored"), paid: sum("Paid"), returned: sum("Reclaimed") + sum("DepositsRefunded") };
  }, [q.data]);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="app-title">Proof</h1>
          <p className="dim">
            Every Chek transaction on Sui {config.network}, newest first, read straight from the chain. Each row links to its transaction, so nothing here has to be taken on trust.
          </p>
        </div>
      </div>
      <div className="tiles">
        <div className="tile"><span className="mono-label">SUI locked</span><strong className="tile-v">{sui(moved.locked)}</strong><span className="mono small dim">prizes + sponsors</span></div>
        <div className="tile"><span className="mono-label">SUI paid to winners</span><strong className="tile-v">{sui(moved.paid)}</strong><span className="mono small dim">by anyone, no winner gas</span></div>
        <div className="tile"><span className="mono-label">SUI returned</span><strong className="tile-v">{sui(moved.returned)}</strong><span className="mono small dim">refunds, sponsors, deposits</span></div>
        <div className="tile"><span className="mono-label">Transactions</span><strong className="tile-v">{new Set((q.data ?? []).map((r) => r.digest)).size}</strong><span className="mono small dim">latest {q.data?.length ?? 0} events</span></div>
      </div>
      <div className="toolbar">
        <div className="tabs" role="tablist">
          {ROLES.map((x) => (
            <button key={x.key} type="button" role="tab" aria-selected={role === x.key} className={role === x.key ? "on" : ""} onClick={() => setRole(x.key)}>
              {x.label} <span className="mono">{(q.data ?? []).filter((r) => x.key === "all" || r.role === x.key).length}</span>
            </button>
          ))}
        </div>
      </div>
      {q.error ? (
        <ErrorBox error={q.error} />
      ) : q.isLoading ? (
        <SkeletonRows n={6} />
      ) : rows.length === 0 ? (
        <Empty title="No transactions yet" action={{ to: "/create", label: "New giveaway" }}>Nothing has happened on this network yet. The first giveaway shows up here as soon as its prize is locked.</Empty>
      ) : (
        <div className="ledger" role="table" aria-label="Chek transactions">
          <div className="lg-row lg-head mono-label" role="row">
            <span role="columnheader">What happened</span>
            <span role="columnheader">Giveaway</span>
            <span role="columnheader">Sent by</span>
            <span role="columnheader">Transaction</span>
          </div>
          {rows.map((r, i) => (
            <div key={`${r.digest}-${i}`} className="lg-row" role="row">
              <span role="cell" className="lg-what">{r.what}{r.to && <span className="dim"> → <span className="mono">{short(r.to)}</span></span>}</span>
              <span role="cell"><Link className="mono" to={`/g/${r.campaignId}`}>{short(r.campaignId)}</Link></span>
              <span role="cell"><span className={`role-chip role-${r.role}`}>{ROLE_WORD[r.role]}</span> <span className="mono dim">{short(r.sender)}</span></span>
              <span role="cell"><a className="mono" href={explorerTx(r.digest)} target="_blank" rel="noreferrer">{short(r.digest)} ↗</a></span>
            </div>
          ))}
        </div>
      )}
      <p className="dim small">
        "Anyone" means the step needs no permission: the runner usually sends it, but any wallet could, and the contract decides where the money goes. See <Link to="/break-it">Try to break it</Link>.
      </p>
    </div>
  );
}
