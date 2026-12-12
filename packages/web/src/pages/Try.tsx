import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useCurrentAccount } from "@mysten/dapp-kit-react";
import { Status } from "@chek/core";
import { config } from "../lib/config.ts";
import { explorerObj, explorerTx, reader, short } from "../lib/app.ts";
import { countdown, useNow } from "../lib/time.ts";

interface TryJob {
  id: string;
  address: string;
  status: "queued" | "running" | "open" | "failed";
  campaignId: string | null;
  closesAt: number | null;
  steps: { label: string; digest: string }[];
  yourEntry: number | null;
  error: string | null;
}

const isAddress = (a: string) => /^0x[0-9a-f]{64}$/.test(a);

async function startTry(address: string): Promise<TryJob> {
  const r = await fetch(`${config.runnerUrl}/try`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address }) });
  const body = (await r.json().catch(() => ({}))) as Partial<TryJob> & { error?: string };
  if (!r.ok || !body.id) throw new Error(body.error ?? `The runner answered ${r.status}.`);
  return body as TryJob;
}

/** "Try a real draw": no wallet, no sign-in. Paste an address and watch a real Testnet giveaway run end to end. */
export function Try() {
  const account = useCurrentAccount();
  const [params, setParams] = useSearchParams();
  const jobId = params.get("job");
  const [address, setAddress] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (account && !address) setAddress(account.address);
  }, [account, address]);

  const available = !config.demo && config.network === "testnet" && !!config.runnerUrl;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const a = address.trim().toLowerCase();
    if (!isAddress(a)) return setErr("Paste a full Sui address: 0x followed by 64 hex characters.");
    setErr(null);
    setBusy(true);
    try {
      const job = await startTry(a);
      setParams({ job: job.id });
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="app-title">Try a real draw</h1>
          <p className="dim">
            No wallet, no sign-in, no SUI. Paste any Sui address and Chek runs a real giveaway on Sui Testnet with your ticket in it: the prize is locked, three tickets enter, Sui Random draws two winners, and the prize is paid. Every step links to its transaction.
          </p>
        </div>
      </div>
      {!available ? (
        <div className="card">
          <h2 className="card-title">Live on Testnet only</h2>
          <p className="dim">
            {config.demo
              ? "You're viewing sample data, so nothing here touches the chain. Switch off the sample to run a real draw on Sui Testnet."
              : "This network doesn't offer free draws. They run on Sui Testnet."}
          </p>
          <p>
            Meanwhile, the sample <Link to={`/g/${"0x" + "0d".repeat(32)}?demo=1`}>on-chain giveaway</Link> shows a finished draw with every check.
          </p>
        </div>
      ) : jobId ? (
        <TryProgress jobId={jobId} onAgain={() => setParams({})} />
      ) : (
        <form className="card try-form" onSubmit={submit}>
          <label className="mono-label" htmlFor="try-addr">Your Sui address</label>
          <input id="try-addr" className="mono" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x…" spellCheck={false} autoComplete="off" />
          {err && <p className="error" role="alert">{err}</p>}
          <button className="btn coral" type="submit" disabled={busy}>{busy ? "Starting…" : "Run a real draw"}</button>
          <ul className="try-facts dim small">
            <li>Prize: 0.02 SUI on Testnet, 0.01 SUI to each of 2 winners. Your odds are 2 in 3.</li>
            <li>Entries stay open for about a minute and a quarter (the contract's minimum is one minute), then Sui Random draws.</li>
            <li>Chek pays all the gas. A few free draws per address and per day.</li>
          </ul>
        </form>
      )}
    </div>
  );
}

function TryProgress({ jobId, onAgain }: { jobId: string; onAgain: () => void }) {
  const now = useNow(1000);
  const job = useQuery({
    queryKey: ["try", jobId],
    queryFn: async (): Promise<TryJob> => {
      const r = await fetch(`${config.runnerUrl}/try/${jobId}`);
      const body = (await r.json().catch(() => ({}))) as Partial<TryJob> & { error?: string };
      if (!r.ok || !body.id) throw new Error(body.error === "no such draw" || !body.error ? "That draw isn't known to the runner any more (it may have restarted)." : body.error);
      return body as TryJob;
    },
    refetchInterval: (q) => (q.state.data?.status === "open" || q.state.data?.status === "failed" ? false : 2000),
  });
  const j = job.data;
  const campaign = useQuery({
    queryKey: ["campaign", j?.campaignId],
    queryFn: () => reader.campaign(j!.campaignId!),
    enabled: !!j?.campaignId,
    refetchInterval: (q) => (q.state.data?.status === Status.SETTLED ? false : 4000),
  });
  const c = campaign.data;
  const history = useQuery({
    queryKey: ["history", j?.campaignId, c?.status],
    queryFn: () => reader.history(j!.campaignId!),
    enabled: !!c && c.status >= Status.DRAWN,
  });

  if (job.error) return <div className="card"><p className="error" role="alert">{(job.error as Error).message}</p><button className="btn dark" onClick={onAgain}>Start again</button></div>;
  if (!j) return <div className="card"><p className="dim">Loading…</p></div>;

  const drawn = !!c && c.status >= Status.DRAWN && c.winners.length > 0;
  const youWon = drawn && j.yourEntry !== null && c!.winners.includes(j.yourEntry);
  const pay = history.data?.payouts.find((p) => p.to === j.address);
  const steps: { label: string; digest?: string; state: "done" | "now" | "todo" }[] = [
    ...(j.status === "queued" ? [{ label: "Waiting for a free slot", state: "now" as const }] : []),
    ...(j.status === "running" && j.steps.length === 0 ? [{ label: "Locking the prize", state: "now" as const }] : []),
    ...j.steps.map((s) => ({ label: s.label, digest: s.digest, state: "done" as const })),
    ...(j.status === "running" && j.steps.length > 0 && j.steps.length < 4 ? [{ label: "Entering the next ticket", state: "now" as const }] : []),
  ];
  if (j.status === "open") {
    const closes = j.closesAt ?? 0;
    steps.push(closes > now && !drawn ? { label: `Entries close in ${countdown(closes, now)}`, state: "now" } : { label: "Entries closed", state: "done" });
    steps.push(drawn ? { label: `Sui Random drew entries ${c!.winners.map((w) => `#${w + 1}`).join(" and ")}`, ...(history.data?.drawnDigest ? { digest: history.data.drawnDigest } : {}), state: "done" } : { label: "Sui Random draws the winners", state: closes > now ? "todo" : "now" });
    for (const p of history.data?.payouts ?? []) steps.push({ label: `Prize #${p.rank + 1} paid to ${p.to === j.address ? "you" : short(p.to)}`, digest: p.digest, state: "done" });
    if (drawn && c!.status !== Status.SETTLED) steps.push({ label: "Paying the winners", state: "now" });
  }

  return (
    <div className="card try-progress">
      <div className="try-head">
        <span className="mono-label">Paying out to</span> <span className="mono">{short(j.address)}</span>
        {j.campaignId && <> · <Link to={`/g/${j.campaignId}`}>Open the giveaway</Link> · <a href={explorerObj(j.campaignId)} target="_blank" rel="noreferrer">on Suiscan ↗</a></>}
      </div>
      <ol className="try-steps">
        {steps.map((s, i) => (
          <li key={i} className={s.state}>
            <span className="try-dot" aria-hidden />
            <span>{s.label}</span>
            {s.digest && <a className="mono small" href={explorerTx(s.digest)} target="_blank" rel="noreferrer">{short(s.digest)} ↗</a>}
          </li>
        ))}
      </ol>
      {j.status === "failed" && <p className="error" role="alert">This draw couldn't be set up: {j.error}</p>}
      {drawn && (
        <div className={`try-result ${youWon ? "won" : ""}`}>
          {youWon ? (
            <><strong>You won.</strong> {pay ? "0.01 SUI is in your wallet on Testnet." : "Your prize is on its way."}</>
          ) : (
            <><strong>Not this time.</strong> Your ticket was entry #1; Sui Random picked {c!.winners.map((w) => `#${w + 1}`).join(" and ")}. Nobody, not even Chek, could change that.</>
          )}{" "}
          <Link to={`/g/${j.campaignId}?tab=checks`}>Check the draw yourself →</Link>
        </div>
      )}
      {(drawn || j.status === "failed") && <button className="btn dark" onClick={onAgain}>Run another</button>}
    </div>
  );
}
