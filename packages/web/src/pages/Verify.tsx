import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Mode, SOURCE_ONCHAIN, Status, type Campaign, type ReasonCode } from "@chek/core";
import { lookupEntrant, REASON_TEXT, verifyCampaign, type VerifyReport } from "../lib/verify-page.ts";
import { config } from "../lib/config.ts";
import { countdown, useNow } from "../lib/time.ts";
import { Empty, Skeleton, SkeletonTiles } from "../components/states.tsx";
import { explorerObj, explorerTx, fmtSui, reader, short, xPost } from "../lib/app.ts";
import { Copy, modeName, prizeText, StatusBadge, when } from "../components/bits.tsx";
import { Console } from "../components/Console.tsx";
import { EnterCard } from "../components/EnterCard.tsx";
import { OnchainEnterCard } from "../components/OnchainEnterCard.tsx";
import { SponsorCard } from "../components/SponsorCard.tsx";
import { BadgeEmbed } from "../components/BadgeEmbed.tsx";
import { HowPicked } from "../components/HowPicked.tsx";
import { LiveActivity, LiveTicker } from "../components/LiveActivity.tsx";
import { describeOnchain, describeRules } from "../lib/participant.ts";
import { Dot, StatusWord } from "../components/ui.tsx";

type TabKey = "summary" | "entrants" | "checks" | "details";

export function Verify() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const now = useNow(1000);
  const q = useQuery({
    queryKey: ["verify", id],
    queryFn: () => verifyCampaign(reader, id),
    // On-chain entries arrive as transactions: keep an open giveaway's list current.
    refetchInterval: (query) => {
      const c = query.state.data?.campaign;
      return c && c.source === SOURCE_ONCHAIN && c.status === Status.OPEN ? 8000 : false;
    },
  });
  if (q.isPending) return <VerifySkeleton />;
  if (q.error) return <Empty title="Couldn't load this giveaway">{q.error instanceof Error ? q.error.message : String(q.error)}</Empty>;
  const r = q.data;
  const c = r.campaign;
  const failed = r.checks.filter((k) => k.state === "fail").length;
  const onchain = c.source === SOURCE_ONCHAIN;
  const tabs: { key: TabKey; label: string; count?: string }[] = [
    { key: "summary", label: "Summary" },
    ...(onchain && !r.doc
      ? [{ key: "entrants" as const, label: c.status === Status.OPEN ? "Live entries" : "Entrants", count: String(c.entries.length) }]
      : r.doc
      ? [{ key: "entrants" as const, label: "Entrants", count: String(r.doc.entrants.length + r.doc.excluded.length) }]
      : c.status === Status.OPEN
        ? [{ key: "entrants" as const, label: "Live entries", count: "live" }]
        : []),
    { key: "checks", label: "Checks", count: failed ? `${failed} failed` : `${r.checks.filter((k) => k.state === "pass").length}/${r.checks.length}` },
    { key: "details", label: "Details" },
  ];
  const tab = (tabs.find((t) => t.key === params.get("tab"))?.key ?? "summary") as TabKey;
  const open = c.status === Status.OPEN && c.closesAt > now;

  return (
    <article className="verify">
      <section className="hero hero-sm">
        <div className="halftone" aria-hidden />
        <div className="wrap">
          <div className="row">
            <StatusBadge status={c.status} />
            <span className="mono-label">{modeName(c.mode)}</span>
            {open && <span className="mono-label count">closes in {countdown(c.closesAt, now)}</span>}
          </div>
          <h1 className="page-title">{prizeText(c)} <span className="dim-h">for {c.k} winner{c.k === 1 ? "" : "s"}</span></h1>
          <p className="lede">{summary(r)}</p>
          <div className="actions">
            {c.postId !== "0" && <a className="btn dark small" href={xPost(c.postId)}>Post on X ↗</a>}
            <a className="btn dark small" href={explorerObj(c.id)}>Giveaway on Sui ↗</a>
            <Copy text={`${config.linkOrigin}/g/${c.id}`} label="Copy link" />
          </div>
        </div>
      </section>

      <div className="wrap">
        <div className="tabs page-tabs" role="tablist" aria-label="Giveaway sections">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={tab === t.key ? "on" : ""} onClick={() => setParams(t.key === "summary" ? {} : { tab: t.key }, { replace: true })}>
              {t.label} {t.count && <span className="mono">{t.count}</span>}
            </button>
          ))}
        </div>

        {tab === "summary" && (
          <>
            {c.status === Status.OPEN && (onchain ? <OnchainEnterCard campaign={c} rules={r.rules} /> : <EnterCard campaign={c} rules={r.rules} />)}
            {c.prizeKind === 0 && c.sponsorMin !== null && <SponsorCard campaign={c} />}
            {c.status === Status.OPEN && !onchain && <LiveTicker campaignId={c.id} onOpen={() => setParams({ tab: "entrants" }, { replace: true })} />}
            <Console report={r} chrome={false} />
            {(c.status === Status.OPEN || c.status === Status.DRAFT) && <HowPicked judged={c.mode === Mode.JUDGED} k={c.k} compact onchain={onchain} />}
            <div className="two">
              {r.doc && <Lookup report={r} />}
              {r.winners.length > 0 && (
                <section className="card">
                  <header className="card-head"><span className="mono-label">Winners</span><span className="mono-label">drawn by Sui Random</span></header>
                  <ol className="winners">
                    {r.winners.map((w) => (
                      <li key={w.rank}>
                        <span className="step-num mono small-num">{String(w.rank).padStart(2, "0")}</span>
                        <span className="who">
                          <strong>{w.entrant?.handle ? `@${w.entrant.handle}` : w.entrant ? `Entry #${Number(w.entrant.author_id) + 1}` : "?"}</strong>
                          <span className="mono dim small">{w.entrant ? short(w.entrant.address) : ""}</span>
                        </span>
                        {w.payout ? <a href={explorerTx(w.payout.digest)}><StatusWord tone="ok">paid</StatusWord></a> : <StatusWord tone={c.paid[w.rank - 1] ? "ok" : "warn"}>{c.paid[w.rank - 1] ? "paid" : "pending"}</StatusWord>}
                      </li>
                    ))}
                  </ol>
                </section>
              )}
            </div>
          </>
        )}

        {tab === "entrants" && r.doc && <Entrants report={r} />}
        {tab === "entrants" && !r.doc && onchain && <OnchainEntrants campaign={c} />}
        {tab === "entrants" && !r.doc && !onchain && c.status === Status.OPEN && <LiveActivity campaignId={c.id} />}

        {tab === "checks" && (
          <section>
            <p className="dim">These ran just now using only the Sui chain and Walrus storage. Chek's servers weren't asked anything.</p>
            <div className="card checks-card">
              <header className="card-head"><span className="mono-label">Full trace · {r.checks.length} checks</span><span className={`mono-label ${r.ok ? "ok-label" : "bad-label"}`}><Dot tone={r.ok ? "ok" : "bad"} /> {r.ok ? "all passing" : "attention"}</span></header>
              <ol className="checks">
                {r.checks.map((k, i) => (
                  <li key={k.id} className={k.state}>
                    <span className="mono dim">{String(i + 1).padStart(2, "0")}</span>
                    <div>
                      <strong>{k.title}</strong>
                      <p>{k.detail}</p>
                    </div>
                    <StatusWord tone={k.state === "pass" ? "ok" : k.state === "fail" ? "bad" : "warn"}>{k.state}</StatusWord>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        )}

        {tab === "details" && <BadgeEmbed campaign={c} />}
        {tab === "details" && (
          <section className="card tech">
            <header className="card-head"><span className="mono-label">On-chain and Walrus references</span></header>
            {r.rules && (
              <>
                <h3 className="h3">Rules</h3>
                <ul className="rules-list">
                  {(onchain ? describeOnchain(c, r.rules, fmtSui) : describeRules(r.rules)).map((q) => <li key={q.text}><strong>{q.text}</strong>{q.detail && <span className="dim small"> {q.detail}</span>}</li>)}
                </ul>
              </>
            )}
            <dl>
              <dt>Giveaway object</dt>
              <dd className="mono"><a href={explorerObj(c.id)}>{c.id}</a></dd>
              <dt>Organizer</dt>
              <dd className="mono">{c.organizer}</dd>
              <dt>Rules</dt>
              <dd className="mono">{c.rulesBlob} (hash {c.rulesHash})</dd>
              {c.snapshot && (
                <>
                  <dt>Snapshot file</dt>
                  <dd className="mono">{c.snapshot.blobId}</dd>
                  <dt>Merkle root</dt>
                  <dd className="mono">{c.snapshot.root}</dd>
                </>
              )}
              {r.enclave && (
                <>
                  <dt>Enclave</dt>
                  <dd className="mono"><a href={explorerObj(r.enclave.id)}>{r.enclave.id}</a> (config version {r.enclave.configVersion})</dd>
                  <dt>Enclave key</dt>
                  <dd className="mono">{r.enclave.publicKey}</dd>
                  {r.enclave.config.version === c.enclaveVersion &&
                    r.enclave.config.pcrs.map((p, i) => (
                      <div key={i} className="contents">
                        <dt>PCR{i}</dt>
                        <dd className="mono">{p}</dd>
                      </div>
                    ))}
                </>
              )}
            </dl>
            <p className="small dim">
              To compare the PCRs with a build of the published source, see <a href="https://github.com/linoxbt/chek/blob/main/docs/enclave-spike.md">the reproducible build guide</a>.
            </p>
          </section>
        )}
        <p className="back"><Link to="/giveaways">← All giveaways</Link></p>
      </div>
    </article>
  );
}

const PAGE = 25;

/** On-chain entrants, newest first, with winners marked. Read straight from the giveaway object. */
function OnchainEntrants({ campaign: c }: { campaign: Campaign }) {
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(0);
  const t = term.trim().toLowerCase();
  const rows = c.entries.map((address, i) => ({ address, i })).reverse().filter((e) => !t || e.address.includes(t));
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const p = Math.min(page, pages - 1);
  return (
    <section>
      <div className="toolbar">
        <p className="dim small">
          {c.status === Status.OPEN ? <><Dot tone="bad" /> Live: entries appear here within seconds of their transaction.</> : "Final entry list, recorded on the giveaway object."}
        </p>
        <div className="toolbar-right">
          <input className="search" value={term} onChange={(e) => { setTerm(e.target.value); setPage(0); }} placeholder="Filter by address" aria-label="Filter entrants" />
        </div>
      </div>
      {rows.length === 0 ? (
        <Empty title={c.entries.length ? "No matches" : "No entries yet"}>{c.entries.length ? "Try a different filter." : "Be the first: enter from the Summary tab."}</Empty>
      ) : (
        <div className="gtable etable" role="table" aria-label="Entrants">
          <div className="et-row gt-head mono-label" role="row"><span>#</span><span>Wallet</span><span>Deposit</span><span>Via</span><span>Result</span></div>
          {rows.slice(p * PAGE, p * PAGE + PAGE).map((e) => {
            const rank = c.winners.indexOf(e.i);
            return (
              <div className="et-row" role="row" key={e.i}>
                <span className="mono dim">{String(e.i + 1).padStart(3, "0")}</span>
                <span><a href={explorerObj(e.address).replace("/object/", "/account/")}>{short(e.address)}</a></span>
                <span className="mono dim">{c.reqs.depositMist === 0n ? "—" : e.i < c.depositsRefunded ? "returned" : "locked"}</span>
                <span className="mono dim">on-chain</span>
                <span>{rank >= 0 ? <StatusWord tone="ok">{`winner #${rank + 1}`}</StatusWord> : <StatusWord tone="idle">entrant</StatusWord>}</span>
              </div>
            );
          })}
        </div>
      )}
      {pages > 1 && (
        <div className="pager">
          <button type="button" className="btn dark small" disabled={p === 0} onClick={() => setPage(p - 1)}>← Newer</button>
          <span className="mono dim">{p + 1} / {pages}</span>
          <button type="button" className="btn dark small" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>Older →</button>
        </div>
      )}
    </section>
  );
}

/** Every entrant (with winners marked) and every excluded reply with its reason. */
function Entrants({ report }: { report: VerifyReport }) {
  const doc = report.doc!;
  const [view, setView] = useState<"in" | "out">("in");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(0);
  const t = term.trim().toLowerCase().replace(/^@/, "");
  const winners = report.campaign.winners;
  const ins = doc.entrants.filter((e) => !t || e.handle.toLowerCase().includes(t) || e.address.includes(t) || e.reply_id.includes(t));
  const outs = doc.excluded.filter((x) => !t || x.reply_id.includes(t) || x.code.toLowerCase().includes(t));
  const rows = view === "in" ? ins : outs;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const p = Math.min(page, pages - 1);
  return (
    <section>
      <div className="toolbar">
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={view === "in"} className={view === "in" ? "on" : ""} onClick={() => { setView("in"); setPage(0); }}>Counted <span className="mono">{doc.entrants.length}</span></button>
          <button type="button" role="tab" aria-selected={view === "out"} className={view === "out" ? "on" : ""} onClick={() => { setView("out"); setPage(0); }}>Not counted <span className="mono">{doc.excluded.length}</span></button>
        </div>
        <div className="toolbar-right">
          <input className="search" value={term} onChange={(e) => { setTerm(e.target.value); setPage(0); }} placeholder={view === "in" ? "Filter by @handle, address or reply" : "Filter by reply ID or reason"} aria-label="Filter entrants" />
        </div>
      </div>
      {rows.length === 0 ? (
        <Empty title="No matches">{view === "out" && doc.excluded.length === 0 ? "Every reply met the rules." : "Try a different filter."}</Empty>
      ) : view === "in" ? (
        <div className="gtable etable" role="table" aria-label="Entrants">
          <div className="et-row gt-head mono-label" role="row"><span>#</span><span>Entrant</span><span>Address</span><span>Via</span><span>Result</span></div>
          {(rows as typeof ins).slice(p * PAGE, p * PAGE + PAGE).map((e) => {
            const rank = winners.indexOf(e.i);
            return (
              <div className="et-row" role="row" key={e.i}>
                <span className="mono dim">{String(e.i + 1).padStart(3, "0")}</span>
                <span>{e.via === "onchain" ? <span className="mono">Entry #{Number(e.author_id) + 1}</span> : <a href={`https://x.com/i/status/${e.reply_id}`}>@{e.handle}</a>}</span>
                <span className="mono dim">{short(e.address)}</span>
                <span className="mono dim">{e.via}{e.verdict === "pass" && doc.ai ? " · ai pass" : ""}</span>
                <span>{rank >= 0 ? <StatusWord tone="ok">{`winner #${rank + 1}`}</StatusWord> : <StatusWord tone="idle">entrant</StatusWord>}</span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="gtable etable" role="table" aria-label="Replies not counted">
          <div className="et-row out gt-head mono-label" role="row"><span>Reply</span><span>Reason</span><span>Code</span></div>
          {(rows as typeof outs).slice(p * PAGE, p * PAGE + PAGE).map((x) => (
            <div className="et-row out" role="row" key={x.reply_id}>
              <span className="mono">{report.campaign.source === SOURCE_ONCHAIN ? `Entry #${Number(x.author_id) + 1}` : <a href={`https://x.com/i/status/${x.reply_id}`}>…{x.reply_id.slice(-8)}</a>}</span>
              <span className="dim">{x.reason ?? REASON_TEXT[x.code as ReasonCode] ?? x.code}</span>
              <span><StatusWord tone="bad">{x.code.toLowerCase()}</StatusWord></span>
            </div>
          ))}
        </div>
      )}
      {pages > 1 && (
        <div className="pager mono">
          <button type="button" className="btn dark small" disabled={p === 0} onClick={() => setPage(p - 1)}>← prev</button>
          <span className="dim">page {p + 1} of {pages}</span>
          <button type="button" className="btn dark small" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>next →</button>
        </div>
      )}
    </section>
  );
}

function VerifySkeleton() {
  return (
    <div aria-busy="true">
      <Skeleton h={22} w={140} r={999} />
      <div style={{ height: 16 }} />
      <Skeleton h={44} w="55%" />
      <div style={{ height: 12 }} />
      <Skeleton h={14} w="70%" />
      <div style={{ height: 28 }} />
      <SkeletonTiles />
      <div style={{ height: 12 }} />
      <div className="card"><Skeleton h={160} /></div>
      <p className="mono small dim" style={{ marginTop: 14 }}>Reading the chain and Walrus, then running every check in your browser…</p>
    </div>
  );
}

function summary(r: VerifyReport): string {
  const c = r.campaign;
  const s = c.snapshot;
  const onchain = c.source === SOURCE_ONCHAIN;
  if (c.status === Status.DRAFT) return "This giveaway is being set up. Its prize is locked but it has not been posted on X yet.";
  if (onchain && c.status === Status.OPEN) return `Open until ${when(c.closesAt)}. Enter with your wallet below; ${c.entries.length} ${c.entries.length === 1 ? "wallet has" : "wallets have"} entered. The prize is locked on-chain until the draw.`;
  if (onchain && !s) {
    const n = c.entries.length;
    if (n === 0) return "Nobody entered, so the prize went back to the organizer.";
    if (!r.ok) return `${n} wallets entered. Some checks below failed, so don't trust this result until they are explained.`;
    return `${n} wallet${n === 1 ? "" : "s"} entered on-chain and ${r.winners.length} winner${r.winners.length === 1 ? " was" : "s were"} drawn by Sui's randomness. No X account or enclave was involved.`;
  }
  if (c.status === Status.CANCELLED) return "The organizer cancelled this giveaway before it opened, and the prize went back to them.";
  if (c.status === Status.EXPIRED) return "No snapshot was committed within 48 hours of closing, so the prize went back to the organizer. Nobody was picked.";
  if (c.status === Status.OPEN) return `Open until ${when(c.closesAt)}. Reply to the post with your Sui address or SuiNS name to enter. The prize is locked on-chain until then.`;
  if (!s) return "";
  const how = c.mode === Mode.JUDGED ? `${s.n} replies passed the rules and the AI judge` : `${s.n} replies met the rules`;
  const head = `${s.repliesSeen} people replied and ${how}.`;
  if (!r.ok) return `${head} Some checks below failed, so don't trust this result until they are explained.`;
  if (c.status === Status.COMMITTED) return `${head} The draw comes next.`;
  if (s.n === 0) return `${head} With no entrants, the prize goes back to the organizer.`;
  return `${head} ${r.winners.length} winner${r.winners.length === 1 ? " was" : "s were"} drawn at random on-chain. Every check below passed.`;
}

function Lookup({ report }: { report: VerifyReport }) {
  const [q, setQ] = useState("");
  const res = q ? lookupEntrant(report.doc!, report.campaign.winners, q) : null;
  return (
    <section className="card lookup">
      <header className="card-head"><span className="mono-label">Was I counted?</span><span className="mono-label">search the snapshot</span></header>
      <input placeholder="@handle, Sui address or your reply's link" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find an entry" />
      {res?.kind === "entrant" && (
        <p className="ok">
          @{res.entrant.handle} is entrant #{res.entrant.i + 1} with address <span className="mono">{short(res.entrant.address)}</span>
          {res.entrant.via === "suins" ? " (from a SuiNS name)" : ""}.{res.winnerRank ? ` Winner #${res.winnerRank}!` : ""}
        </p>
      )}
      {res?.kind === "excluded" && (
        <p className="bad">
          That reply was not counted: {res.text} <span className="mono dim small">({res.code})</span>
        </p>
      )}
      {res?.kind === "none" && <p className="dim">No match. If you think your reply was left out, paste its link: excluded replies are listed by link only.</p>}
    </section>
  );
}
