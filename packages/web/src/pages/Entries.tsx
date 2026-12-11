import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useCurrentAccount } from "@mysten/dapp-kit-react";
import { Status } from "@chek/core";
import { config } from "../lib/config.ts";
import { explorerTx, fmtSui, reader, short } from "../lib/app.ts";
import { findEntries, isEnterable, parseQuery, type EntryResult } from "../lib/participant.ts";
import { countdown, useNow } from "../lib/time.ts";
import { ErrorBox, modeName, prizeText, StatusBadge, when } from "../components/bits.tsx";
import { Empty, SkeletonRows } from "../components/states.tsx";
import { StatusWord } from "../components/ui.tsx";

function outcome(e: EntryResult): { tone: "ok" | "warn" | "idle"; word: string; text: string } {
  const c = e.campaign;
  if (e.rank !== null) {
    const coin = c.coinType.split("::").pop();
    const prize = c.prizeKind === 0 ? `${fmtSui(c.perWinner)} ${coin}` : "an object prize";
    return e.paid ? { tone: "ok", word: `won #${e.rank}`, text: `Paid ${prize} to ${short(e.entrant.address)}` } : { tone: "warn", word: `won #${e.rank}`, text: `${prize} is being paid out` };
  }
  if (c.status === Status.COMMITTED) return { tone: "warn", word: "counted", text: "You're in. The draw comes next." };
  return { tone: "idle", word: "counted", text: "You were in the draw but weren't picked this time." };
}

export function Entries() {
  const now = useNow(1000);
  const account = useCurrentAccount();
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get("q") ?? "";
  const [input, setInput] = useState(fromUrl);
  useEffect(() => {
    if (!fromUrl && !config.demo && account?.address) setInput(account.address);
  }, [account?.address, fromUrl]);
  const query = parseQuery(fromUrl);
  const list = useQuery({ queryKey: ["campaigns"], queryFn: () => reader.campaigns() });
  const entries = useQuery({
    queryKey: ["entries", fromUrl],
    enabled: !!query && list.isSuccess,
    queryFn: () => findEntries(reader, query!, list.data),
  });
  const open = (list.data ?? []).filter((c) => isEnterable(c, now)).sort((a, b) => a.closesAt - b.closesAt);

  function submit(e: FormEvent) {
    e.preventDefault();
    setParams(input.trim() ? { q: input.trim() } : {});
  }

  const wins = entries.data?.filter((x) => x.rank !== null) ?? [];
  const won = wins.filter((x) => x.paid && x.campaign.prizeKind === 0).reduce((s, x) => s + x.campaign.perWinner, 0n);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="app-title">My entries</h1>
          <p className="dim">Find the giveaways you entered, whether you were counted, and anything you won.</p>
        </div>
      </div>

      <form className="entries-search card" onSubmit={submit} role="search">
        <label className="field">
          <span className="label">Your Sui address or X @handle</span>
          <div className="row nowrap">
            <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={config.demo ? "try @user23" : "0x… or @handle"} spellCheck={false} />
            <button type="submit" className="btn coral">Search</button>
          </div>
          <span className="hint">
            {!config.demo && account ? "Your connected wallet's address is filled in. " : ""}
            Search by the address you replied with to catch entries made through a SuiNS name.
          </span>
        </label>
        {fromUrl && !query && <p className="error">That isn't an address or an X handle.</p>}
      </form>

      {query && (entries.isPending || list.isPending) && <SkeletonRows n={3} />}
      {entries.error && <ErrorBox error={entries.error} />}
      {entries.data && (
        <>
          <div className="tiles stat-tiles">
            <div className="tile"><span className="mono-label">Entered</span><strong className="tile-v">{entries.data.length}</strong><span className="mono small dim">giveaways with a snapshot</span></div>
            <div className="tile"><span className="mono-label">Won</span><strong className="tile-v">{wins.length}</strong><span className="mono small dim">drawn by Sui Random</span></div>
            <div className="tile"><span className="mono-label">SUI received</span><strong className="tile-v">{fmtSui(won)}</strong><span className="mono small dim">paid to your address</span></div>
            <div className="tile"><span className="mono-label">Open now</span><strong className="tile-v">{open.length}</strong><span className="mono small dim">you can still enter</span></div>
          </div>
          {entries.data.length === 0 ? (
            <Empty title="No entries found yet">
              Entries show up once a giveaway closes and its snapshot is taken. If your reply was left out, open the giveaway and paste your reply's link into “Was I counted?” to see why.
            </Empty>
          ) : (
            <div className="gtable entries-table" role="table" aria-label="Your entries">
              {entries.data.map((e) => {
                const o = outcome(e);
                return (
                  <div key={e.campaign.id} className={`entry-row${e.rank ? " win" : ""}`} role="row">
                    <Link to={`/g/${e.campaign.id}`} className="entry-main">
                      <strong>{prizeText(e.campaign)}</strong>
                      <span className="dim small">{modeName(e.campaign.mode)} · entrant #{e.entrant.i + 1} of {e.campaign.snapshot?.n} · closed {when(e.campaign.closesAt)}</span>
                    </Link>
                    <span className="small">{o.text}</span>
                    <span className="entry-status">
                      <StatusWord tone={o.tone}>{o.word}</StatusWord>
                      {e.payoutDigest && <a className="mono small" href={explorerTx(e.payoutDigest)}>tx ↗</a>}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      <section className="block">
        <div className="block-head">
          <h2 className="h-block">Open now: enter with one reply</h2>
          <Link className="mono small" to="/giveaways?f=open">all open →</Link>
        </div>
        {list.isPending ? (
          <SkeletonRows n={2} />
        ) : open.length === 0 ? (
          <Empty title="Nothing open right now">New giveaways appear here as soon as they open.</Empty>
        ) : (
          <ul className="cards">
            {open.slice(0, 6).map((c) => (
              <li key={c.id}>
                <Link to={`/g/${c.id}`} className="card g-card">
                  <div className="row between"><StatusBadge status={c.status} /><span className="mono small count">{countdown(c.closesAt, now)}</span></div>
                  <strong className="g-prize">{prizeText(c)}</strong>
                  <span className="dim">{c.k} winner{c.k === 1 ? "" : "s"} · {modeName(c.mode)}</span>
                  <span className="coral-link">How to enter →</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
