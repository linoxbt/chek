import { PRIZE_OBJECTS, type Campaign } from "./campaign.ts";
import { Status } from "./constants.ts";

/** What the badge says about a giveaway, from its on-chain state alone. */
export function badgeText(c: Campaign, now: number, coin: { symbol: string; decimals: number }): { prize: string; state: string; tone: "live" | "done" | "off" } {
  const units = (v: bigint) => {
    const base = 10n ** BigInt(coin.decimals);
    const whole = v / base;
    const frac = (v % base).toString().padStart(coin.decimals, "0").slice(0, 2).replace(/0+$/, "");
    return `${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""} ${coin.symbol}`;
  };
  const paid = c.winners.length > 0;
  const total = paid ? c.perWinner * BigInt(c.winners.length) : c.pool;
  const prize = c.prizeKind === PRIZE_OBJECTS ? `${c.k} NFT prize${c.k === 1 ? "" : "s"}` : units(total);
  const winners = `${c.k} winner${c.k === 1 ? "" : "s"}`;
  switch (c.status) {
    case Status.DRAFT:
      return { prize: `${prize} locked`, state: "draft", tone: "off" };
    case Status.OPEN:
      return { prize: `${prize} locked`, state: now <= c.closesAt ? `${winners} · open` : `${winners} · drawing`, tone: "live" };
    case Status.COMMITTED:
      return { prize: `${prize} locked`, state: `${winners} · drawing`, tone: "live" };
    case Status.DRAWN:
      return { prize: `${prize}`, state: "paying winners", tone: "live" };
    case Status.SETTLED:
      return paid ? { prize: `${prize} paid`, state: `${c.winners.length} winner${c.winners.length === 1 ? "" : "s"} · verified`, tone: "done" } : { prize, state: "no entrants · refunded", tone: "off" };
    case Status.EXPIRED:
      return { prize, state: "refunded", tone: "off" };
    default:
      return { prize, state: "cancelled", tone: "off" };
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Rough width of 11px Verdana-ish text; badges only need to be close. */
const textWidth = (s: string) => Math.ceil([...s].reduce((w, ch) => w + (/[ .·,]/.test(ch) ? 3.6 : /[A-Z0-9]/.test(ch) ? 7.4 : 6.4), 0));

/** A shields-style SVG: a coral "chek" tag, then the prize, then the state. */
export function badgeSvg(t: { prize: string; state: string; tone: "live" | "done" | "off" }): string {
  const tag = 64;
  const a = textWidth(t.prize) + 20;
  const b = textWidth(t.state) + 28;
  const w = tag + a + b;
  const dot = t.tone === "live" ? "#7CF29C" : t.tone === "done" ? "#F2555A" : "#8A8F98";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="28" viewBox="0 0 ${w} 28" role="img" aria-label="${esc(`Chek: ${t.prize}, ${t.state}`)}">
<title>${esc(`Chek: ${t.prize}, ${t.state}`)}</title>
<clipPath id="r"><rect width="${w}" height="28" rx="6"/></clipPath>
<g clip-path="url(#r)">
<rect width="${tag}" height="28" fill="#F2555A"/>
<rect x="${tag}" width="${a}" height="28" fill="#16181D"/>
<rect x="${tag + a}" width="${b}" height="28" fill="#22252C"/>
</g>
<path d="M12 14.5l3.2 3.2L22 10.8" fill="none" stroke="#16181D" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
<g font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" fill="#F4F4F5">
<text x="26" y="18" font-weight="700" fill="#16181D">chek</text>
<text x="${tag + 10}" y="18" font-weight="700">${esc(t.prize)}</text>
<circle cx="${tag + a + 10}" cy="14" r="3" fill="${dot}"/>
<text x="${tag + a + 18}" y="18" fill="#C9CBD1">${esc(t.state)}</text>
</g>
</svg>`;
}
