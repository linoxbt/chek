import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ReasonCode } from "@chek/core";
import { reader, short } from "../lib/app.ts";
import type { LiveEntry } from "../lib/reader.ts";
import { REASON_TEXT } from "../lib/verify-page.ts";
import { relTime, useNow } from "../lib/time.ts";
import { Empty } from "./states.tsx";
import { Dot, StatusWord } from "./ui.tsx";

/** How often this page asks the runner for the feed. The runner itself reads X once an hour. */
const POLL_MS = 10_000;

/** "every hour", "every 4 s" */
function every(ms: number) {
  if (ms >= 3_600_000) return ms === 3_600_000 ? "every hour" : `every ${Math.round(ms / 3_600_000)} hours`;
  if (ms >= 60_000) return `every ${Math.round(ms / 60_000)} min`;
  return `every ${Math.round(ms / 1000)} s`;
}

function useLiveFeed(id: string) {
  return useQuery({ queryKey: ["live", id], queryFn: () => reader.liveFeed(id), refetchInterval: POLL_MS, refetchIntervalInBackground: false });
}

/** Replies that arrived since the last render, so they can be highlighted. */
function useFresh(entries: LiveEntry[] | undefined) {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!entries) return;
    const ids = entries.map((e) => e.reply_id);
    if (seen.current) setFresh(new Set(ids.filter((x) => !seen.current!.has(x))));
    seen.current = new Set(ids);
  }, [entries]);
  return fresh;
}

const word = (e: LiveEntry) =>
  e.status === "eligible" ? { tone: "ok" as const, w: "eligible" } : e.status === "judging" ? { tone: "warn" as const, w: "awaiting judge" } : { tone: "bad" as const, w: (e.code ?? "excluded").toLowerCase() };

function Row({ e, fresh, now }: { e: LiveEntry; fresh: boolean; now: number }) {
  const s = word(e);
  return (
    <div className={`live-row${fresh ? " fresh" : ""}`} role="row">
      <span className="mono dim small">{relTime(e.created_at_ms, now)}</span>
      <span className="live-who">
        <a href={`https://x.com/i/status/${e.reply_id}`}>@{e.handle || "unknown"}</a>
        <span className="mono dim small">
          {e.address ? `${short(e.address)}${e.via?.startsWith("suins:") ? ` · ${e.via.slice(6)}` : ""}` : REASON_TEXT[e.code as ReasonCode] ?? ""}
        </span>
      </span>
      <StatusWord tone={s.tone}>{s.w}</StatusWord>
    </div>
  );
}

/** The full live list, for the Entrants tab of an open giveaway. */
export function LiveActivity({ campaignId }: { campaignId: string }) {
  const now = useNow(5000);
  const q = useLiveFeed(campaignId);
  const fresh = useFresh(q.data?.state === "live" ? q.data.entries : undefined);
  const [filter, setFilter] = useState<"all" | "in" | "out">("all");
  if (q.isPending) return <p className="dim">Connecting to the live feed…</p>;
  const f = q.data!;
  if (f.state === "unavailable") return <Empty title="Live entries aren't available yet">{f.reason} The official entrant list is published when the giveaway closes.</Empty>;
  const rows = f.entries.filter((e) => (filter === "all" ? true : filter === "in" ? e.status !== "excluded" : e.status === "excluded"));
  return (
    <section aria-label="Live entries">
      <div className="live-banner">
        <span className="mono-label ok-label">
          <Dot /> replies read from X {every(f.poll_ms ?? 3_600_000)}
          {f.updated_at > 0 && <> · last read {relTime(f.updated_at, now)}{(f.poll_ms ?? 0) >= 60_000 && !f.closed ? ` · next ${relTime(f.updated_at + f.poll_ms!, now)}` : ""}</>}
        </span>
        <span className="dim small">
          Provisional: replies checked against the rules as they arrive. The sealed enclave's snapshot at close is the official list
          {f.entries.some((e) => e.status === "judging") ? ", and the AI judge only runs then" : ""}.
        </span>
      </div>
      <div className="tiles stat-tiles live-tiles">
        <div className="tile"><span className="mono-label">Replies read</span><strong className="tile-v">{f.replies_seen}</strong><span className="mono small dim">as of {relTime(f.updated_at, now)}</span></div>
        <div className="tile"><span className="mono-label">Eligible so far</span><strong className="tile-v">{f.eligible}</strong><span className="mono small dim">meet the rules</span></div>
        <div className="tile"><span className="mono-label">Not counted</span><strong className="tile-v">{f.replies_seen - f.eligible}</strong><span className="mono small dim">with a reason</span></div>
      </div>
      <div className="toolbar">
        <div className="tabs" role="tablist">
          {(["all", "in", "out"] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={filter === k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>
              {k === "all" ? "All" : k === "in" ? "Eligible" : "Not counted"}
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <Empty title="No replies yet">Chek reads replies {every(f.poll_ms ?? 3_600_000)}; new ones appear here after the next read.</Empty>
      ) : (
        <div className="gtable live-table" role="table" aria-label="Live entries">
          {rows.map((e) => <Row key={e.reply_id} e={e} fresh={fresh.has(e.reply_id)} now={now} />)}
        </div>
      )}
    </section>
  );
}

/** A compact strip of the latest replies, for the Summary tab. */
export function LiveTicker({ campaignId, onOpen }: { campaignId: string; onOpen: () => void }) {
  const now = useNow(5000);
  const q = useLiveFeed(campaignId);
  const fresh = useFresh(q.data?.state === "live" ? q.data.entries : undefined);
  if (q.data?.state !== "live") return null;
  const f = q.data;
  return (
    <section className="card live-ticker" aria-label="Latest entries">
      <header className="card-head">
        <span className="mono-label ok-label"><Dot /> live entries</span>
        <span className="mono-label">{f.eligible} eligible · {f.replies_seen} replies</span>
      </header>
      <div className="live-table">
        {f.entries.slice(0, 5).map((e) => <Row key={e.reply_id} e={e} fresh={fresh.has(e.reply_id)} now={now} />)}
      </div>
      <button type="button" className="btn dark small" onClick={onOpen}>See all live entries →</button>
    </section>
  );
}
