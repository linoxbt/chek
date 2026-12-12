import { useState } from "react";
import { badgeSvg, badgeText, type Campaign } from "@chek/core";
import { config } from "../lib/config.ts";

const SITE = "https://chek-giveaways.netlify.app";

/** The live prize badge: an image served by the runner from chain data, plus copy-paste snippets. */
export function BadgeEmbed({ campaign: c }: { campaign: Campaign }) {
  const [copied, setCopied] = useState<string | null>(null);
  const live = !config.demo && !!config.runnerUrl;
  if (!live && !config.demo) return null;
  const img = `${config.runnerUrl}/badge/${c.id}.svg`;
  // Sample data isn't on any chain, so the demo draws the same badge in the browser.
  const preview = live ? img : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(badgeSvg(badgeText(c, Date.now(), { symbol: "SUI", decimals: 9 })))}`;
  const page = `${SITE}/g/${c.id}`;
  const snippets = [
    { key: "Markdown", text: `[![Prize locked on Chek](${img})](${page})` },
    { key: "HTML", text: `<a href="${page}"><img src="${img}" alt="Prize locked on Chek" height="28"></a>` },
  ];
  async function copy(key: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 1500);
  }
  return (
    <section className="card badge-card" aria-label="Live prize badge">
      <div className="card-head">
        <span className="mono-label">Live prize badge</span>
      </div>
      <p className="dim small">Put the locked prize on your site or README. The image reads the giveaway from Sui each time it loads.</p>
      <a href={page} className="badge-preview">
        <img src={preview} alt="Prize locked on Chek" height={28} />
      </a>
      {!live && <p className="dim small">With live data you get a snippet to paste here.</p>}
      {live && snippets.map((s) => (
        <div className="snippet" key={s.key}>
          <span className="mono-label dim">{s.key}</span>
          <code className="mono">{s.text}</code>
          <button className="btn dark small" onClick={() => copy(s.key, s.text)}>{copied === s.key ? "Copied" : "Copy"}</button>
        </div>
      ))}
    </section>
  );
}
