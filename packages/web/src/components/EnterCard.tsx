import { useState } from "react";
import { Link } from "react-router";
import { useCurrentAccount } from "@mysten/dapp-kit-react";
import type { Campaign, RulesV1 } from "@chek/core";
import { config } from "../lib/config.ts";
import { describeRules, parseIdentity, replyIntentUrl, replyText } from "../lib/participant.ts";
import { countdown, useNow } from "../lib/time.ts";
import { Copy } from "./bits.tsx";
import { Dot } from "./ui.tsx";

/** For an open giveaway: what the rules ask, and a reply ready to post on X. */
export function EnterCard({ campaign: c, rules }: { campaign: Campaign; rules: RulesV1 | null }) {
  const now = useNow(1000);
  const account = useCurrentAccount();
  const [who, setWho] = useState("");
  const [note, setNote] = useState("");
  const value = who || (config.demo ? "" : account?.address ?? "");
  const parsed = value ? parseIdentity(value) : null;
  const text = parsed?.ok ? replyText(parsed.id, rules, note) : "";
  const reqs = rules ? describeRules(rules) : [];
  const closed = c.closesAt <= now;

  return (
    <section className="card enter-card" aria-label="How to enter">
      <header className="card-head">
        <span className="mono-label">How to enter</span>
        <span className="mono-label count"><Dot tone={closed ? "idle" : "bad"} /> {closed ? "closed" : `closes in ${countdown(c.closesAt, now)}`}</span>
      </header>
      <div className="enter-grid">
        <div>
          <h3>Reply to the post on X. That's the whole entry.</h3>
          <p className="dim small">No wallet signature, no fee. Your reply is read once, when the giveaway closes, by the sealed enclave.</p>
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
          <label className="field">
            <span className="label">Your Sui address or SuiNS name</span>
            <input value={value} onChange={(e) => setWho(e.target.value)} placeholder="0x… or yourname.sui" spellCheck={false} aria-invalid={parsed ? !parsed.ok : undefined} />
            {!config.demo && account && !who && <span className="hint">Filled in from your connected wallet.</span>}
            {parsed && !parsed.ok && <span className="hint bad">{parsed.error}</span>}
          </label>
          <label className="field">
            <span className="label">Anything else to say (optional)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="gm! here's my drawing" maxLength={200} />
          </label>
          <div className="field">
            <span className="label">Your reply</span>
            <pre className="reply-preview" aria-live="polite">{text || "Your reply appears here once your address is valid."}</pre>
          </div>
          <div className="row">
            {text && !closed ? (
              <a className="btn coral" href={replyIntentUrl(c.postId, text)} target="_blank" rel="noreferrer">
                Reply on X <span aria-hidden>↗</span>
              </a>
            ) : (
              <button type="button" className="btn coral" disabled>
                Reply on X <span aria-hidden>↗</span>
              </button>
            )}
            {text && <Copy text={text} label="Copy reply" />}
          </div>
          {rules?.require_media && <p className="hint">Attach your image or video in X before posting.</p>}
          <p className="hint">After it closes, check <Link to="/entries">My entries</Link> to see whether you were counted and if you won.</p>
        </div>
      </div>
    </section>
  );
}
