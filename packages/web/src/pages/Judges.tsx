import { Link } from "react-router";
import { config } from "../lib/config.ts";
import { explorerObj } from "../lib/app.ts";
import { REPO, src, CONTRACT } from "../lib/source.ts";

const SAMPLE = "0x" + "0d".repeat(32);

/** A two-minute tour for hackathon reviewers. */
export function Judges() {
  const live = !config.demo && !!config.packageId;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="app-title">For judges: Chek in two minutes</h1>
          <p className="dim">
            Chek runs giveaways where nobody, including the organizer and Chek itself, can rig who wins. The prize is locked on Sui before entries open, Sui's on-chain randomness picks the winners, and anyone can check every step in the browser using only the chain and Walrus.
          </p>
        </div>
      </div>
      <ol className="tour">
        <li className="card">
          <span className="num mono">01</span>
          <div>
            <h2>Run a real draw: about 90 seconds, no wallet</h2>
            <p className="dim">Paste any Sui address. Chek locks a small Testnet prize, enters your ticket and two others, and Sui Random draws two winners about a minute later. Each step links to its transaction.</p>
            <Link className="btn coral" to="/try">Try a real draw</Link>
          </div>
        </li>
        <li className="card">
          <span className="num mono">02</span>
          <div>
            <h2>Verify a finished giveaway yourself</h2>
            <p className="dim">Open a settled giveaway and its Checks tab. Your browser recomputes the rules hash, the entrant list, the draw and every payout from the chain and Walrus; Chek's servers aren't involved.</p>
            <Link className="btn dark" to={`/g/${SAMPLE}?tab=checks&demo=1`}>Open the sample draw</Link>
          </div>
        </li>
        <li className="card">
          <span className="num mono">03</span>
          <div>
            <h2>See where every coin went</h2>
            <p className="dim">The Proof page lists every Chek transaction, labelled by who sent it: organizer, entrant, sponsor, or anyone (draws and payouts need no permission).</p>
            <Link className="btn dark" to="/proof">Open Proof</Link>
          </div>
        </li>
        <li className="card">
          <span className="num mono">04</span>
          <div>
            <h2>Try to break it</h2>
            <p className="dim">Eleven ways to cheat, from picking your friends to re-rolling the draw. Each one links to the contract line and the tests that stop it.</p>
            <Link className="btn dark" to="/break-it">Try to break it</Link>
          </div>
        </li>
      </ol>
      <div className="card facts">
        <h2 className="card-title">The facts</h2>
        <dl>
          <dt>Network</dt>
          <dd>Sui {config.network}{live ? "" : " (you're viewing sample data)"}</dd>
          {config.packageId && (
            <>
              <dt>Package ID</dt>
              <dd className="mono"><a href={explorerObj(config.packageId)} target="_blank" rel="noreferrer">{config.packageId}</a></dd>
            </>
          )}
          <dt>Source</dt>
          <dd><a href={REPO} target="_blank" rel="noreferrer">github.com/linoxbt/chek</a> · <a href={src(CONTRACT)} target="_blank" rel="noreferrer">the contract</a> · <a href={`${REPO}/actions`} target="_blank" rel="noreferrer">CI runs</a></dd>
          <dt>Tests</dt>
          <dd>161 Move tests, plus TypeScript, Rust enclave and Playwright browser suites, all run in CI on every commit</dd>
          <dt>Built on</dt>
          <dd>Sui Move and Sui Random · Walrus for rules and snapshots · Nautilus enclave on AWS Nitro for AI-judged draws · SuiNS</dd>
        </dl>
      </div>
    </div>
  );
}
