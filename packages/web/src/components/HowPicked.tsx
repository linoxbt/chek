/** How winners are chosen, in four plain steps. `judged` adds the AI step. */
export function HowPicked({ judged, k, compact = false }: { judged: boolean; k?: number; compact?: boolean }) {
  const steps: [string, string][] = [
    ["Rules first", "When the giveaway closes, a sealed enclave reads every reply and keeps the ones that meet the published rules: address, required words, account age, followers, media, one entry per account and per address."],
    ...(judged ? ([["AI judge: pass or fail", "Each qualifying reply is checked against the organizer's rubric. It's a yes or no, never a ranking: passing only gets you into the draw."]] as [string, string][]) : []),
    ["The list is locked", "The enclave signs the final entrant list and its fingerprint (a Merkle root) goes on-chain. Nobody can add, remove or reorder entries after that."],
    ["Sui picks at random", `Sui's on-chain randomness draws ${k ? `${k} winner${k === 1 ? "" : "s"}` : "the winners"} from that list. Every entrant has exactly the same chance, and no one, not the organizer, not Chek, can predict or redo the draw.`],
  ];
  return (
    <section className={`card how-picked${compact ? " compact" : ""}`} aria-label="How winners are picked">
      <header className="card-head"><span className="mono-label">How winners are picked</span><span className="mono-label">equal odds for every entrant</span></header>
      <ol className="mini-steps">
        {steps.map(([t, d], i) => (
          <li key={t}><em>{String(i + 1).padStart(2, "0")}</em><div><strong>{t}</strong><span className="dim small">{d}</span></div></li>
        ))}
      </ol>
    </section>
  );
}
