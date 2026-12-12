import { useState } from "react";
import { useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useCurrentAccount, useDAppKit } from "@mysten/dapp-kit-react";
import { LIMITS } from "@chek/core";
import { config } from "../lib/config.ts";
import { Tag } from "../components/ui.tsx";
import { buildRules, DEFAULT_FORM, estimateXCostUsd, type RulesForm } from "../lib/rules-form.ts";
import { createCoinGiveawayTx, createObjectGiveawayTx } from "../lib/organizer.ts";
import { putBlob } from "../lib/walrus.ts";
import { chainIds, createdCampaignId, fmtSui, parseSui, reader } from "../lib/app.ts";
import { ErrorBox, Field } from "../components/bits.tsx";
import { HowPicked } from "../components/HowPicked.tsx";
import { SUINS_TYPES } from "../lib/participant.ts";

const toLocalInput = (ms: number) => {
  const d = new Date(ms);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

export function Create() {
  const account = useCurrentAccount();
  const dAppKit = useDAppKit();
  const navigate = useNavigate();
  const fee = useQuery({ queryKey: ["fee"], queryFn: () => reader.feeMist() });
  const [form, setForm] = useState<RulesForm>(DEFAULT_FORM);
  const [k, setK] = useState(3);
  const [prizeKind, setPrizeKind] = useState<"coin" | "objects">("coin");
  const [amount, setAmount] = useState("10");
  const [objectType, setObjectType] = useState("");
  const [objectIds, setObjectIds] = useState("");
  const [closes, setCloses] = useState(() => toLocalInput(Date.now() + 24 * 3600_000));
  // On-chain entry requirements.
  const [needSuins, setNeedSuins] = useState(false);
  const [nftTypes, setNftTypes] = useState("");
  const [coinType, setCoinType] = useState("");
  const [coinMin, setCoinMin] = useState("");
  const [deposit, setDeposit] = useState("");
  const [sponsorsOn, setSponsorsOn] = useState(false);
  const [sponsorMin, setSponsorMin] = useState("0.1");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const set = <K extends keyof RulesForm>(key: K, v: RulesForm[K]) => setForm((f) => ({ ...f, [key]: v }));

  const onchain = form.source === "sui";
  const built = buildRules(form);
  const suinsType = SUINS_TYPES[config.network === "mainnet" ? 1 : 0]!;
  const extraTypes = nftTypes.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean);
  const objectTypes = [...new Set([...(needSuins ? [suinsType] : []), ...extraTypes])];
  const depositMist = deposit.trim() ? parseSui(deposit) : 0n;
  const sponsorMinMist = sponsorsOn ? parseSui(sponsorMin) : null;
  const coinMinUnits = coinMin.trim() && /^\d+$/.test(coinMin.trim()) ? BigInt(coinMin.trim()) : null;
  const closesAt = new Date(closes).getTime();
  const mist = parseSui(amount);
  const ids = objectIds.split(/\s+/).filter(Boolean);
  const problems: string[] = [];
  if (!built.ok) problems.push(...built.errors);
  if (!(k >= LIMITS.K_MIN && k <= LIMITS.K_MAX && Number.isInteger(k))) problems.push(`Winners must be a whole number from ${LIMITS.K_MIN} to ${LIMITS.K_MAX}.`);
  const now = Date.now();
  if (!(closesAt >= now + LIMITS.CLOSE_MIN_MS + 5 * 60_000)) problems.push("Close time must be at least 6 minutes from now.");
  if (!(closesAt <= now + LIMITS.CLOSE_MAX_MS - 5 * 60_000)) problems.push("Close time must be within 30 days.");
  if (prizeKind === "coin" && (mist === null || mist < BigInt(k))) problems.push("Enter the SUI prize amount (it is split evenly between the winners).");
  if (prizeKind === "coin" && sponsorsOn && (sponsorMinMist === null || sponsorMinMist <= 0n)) problems.push("Enter the smallest amount a sponsor can add, in SUI.");
  if (prizeKind === "objects" && ids.length !== k) problems.push(`List exactly ${k} object IDs, one per winner, in rank order.`);
  if (prizeKind === "objects" && !/^0x[0-9a-fA-F]+::\w+::\w+/.test(objectType)) problems.push("Enter the object type, like 0x…::module::Name.");
  if (onchain) {
    if (objectTypes.length > 3) problems.push("At most 3 required object types (the SuiNS requirement counts as one).");
    if (extraTypes.some((t) => !/^0x[0-9a-fA-F]+::\w+::\w+$/.test(t))) problems.push("Required object types look like 0x…::module::Name, separated by commas.");
    if (coinType.trim() && !/^0x[0-9a-fA-F]+::\w+::\w+$/.test(coinType.trim())) problems.push("The required coin type looks like 0x…::module::NAME.");
    if (coinType.trim() && (coinMinUnits === null || coinMinUnits <= 0n)) problems.push("Enter the minimum coin balance in its smallest units (a whole number above 0).");
    if (depositMist === null || depositMist > 10_000_000_000n) problems.push("The deposit must be a SUI amount of at most 10 SUI (or empty for none).");
  }

  async function submit() {
    setError(null);
    if (!account || !built.ok || problems.length) return;
    try {
      setBusy("Uploading the rules to Walrus…");
      const rulesBlob = await putBlob(new TextEncoder().encode(built.text));
      const p = {
        mode: form.mode === "judged" ? 1 : 0,
        k,
        closesAt,
        rulesBlob,
        rulesHash: built.hash,
        feeMist: fee.data ?? 0n,
        sender: account.address,
        onchain: onchain
          ? { depositMist: depositMist ?? 0n, objectTypes, coin: coinType.trim() && coinMinUnits ? { type: coinType.trim(), min: coinMinUnits } : null }
          : undefined,
        sponsorMin: prizeKind === "coin" && sponsorsOn ? (sponsorMinMist ?? undefined) : undefined,
      } as const;
      const tx = prizeKind === "coin" ? createCoinGiveawayTx(chainIds, p, "0x2::sui::SUI", mist!) : createObjectGiveawayTx(chainIds, p, objectType.trim(), ids);
      setBusy("Confirm in your wallet…");
      const res = await dAppKit.signAndExecuteTransaction({ transaction: tx });
      if (res.$kind === "FailedTransaction") throw new Error(res.FailedTransaction.status.error?.message ?? "The transaction failed.");
      const id = createdCampaignId(res.Transaction.effects);
      if (!id) throw new Error(`Created, but the giveaway ID was not found in transaction ${res.Transaction.digest}.`);
      // On-chain giveaways open in the same transaction; X giveaways still need their post.
      navigate(onchain ? `/g/${id}` : `/g/${id}/post`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  }

  const cost = estimateXCostUsd(500);
  return (
    <form className="create wrap" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Tag>New giveaway</Tag>
      <h1 className="page-title">Lock a prize. Let the chain pick.</h1>
      <p className="lede">Set the prize and the rules. The rules are published to Walrus and their hash is locked into the giveaway, so they can't change later.</p>
      <fieldset>
        <legend>Where do people enter?</legend>
        <div className="toggle" role="radiogroup">
          <button type="button" role="radio" aria-checked={onchain} className={onchain ? "on" : ""} onClick={() => set("source", "sui")}>
            <strong>In the Chek app</strong>
            <span>People enter with their wallet, in one transaction. Share the link anywhere: X, Discord, Telegram. Opens as soon as you create it.</span>
          </button>
          <button type="button" role="radio" aria-checked={!onchain} className={!onchain ? "on" : ""} onClick={() => set("source", "x")}>
            <strong>Replies on X</strong>
            <span>People reply to your X post. The replies are read by Chek's enclave when it closes.</span>
          </button>
        </div>
      </fieldset>

      <fieldset>
        <legend>How winners are picked</legend>
        <div className="toggle" role="radiogroup">
          <button type="button" role="radio" aria-checked={form.mode === "draw"} className={form.mode === "draw" ? "on" : ""} onClick={() => set("mode", "draw")}>
            <strong>Random Draw</strong>
            <span>Every {onchain ? "entrant" : "reply that meets the rules"} has an equal chance.</span>
          </button>
          <button type="button" role="radio" aria-checked={form.mode === "judged"} className={form.mode === "judged" ? "on" : ""} onClick={() => set("mode", "judged")}>
            <strong>Judged Draw</strong>
            <span>An AI judge marks each {onchain ? "written answer" : "reply"} pass or fail against your rubric, then winners are drawn at random from the passes.</span>
          </button>
        </div>
        {form.mode === "judged" && (
          <Field label="Rubric" hint="One plain sentence the judge applies to each reply, like “The reply includes an original drawing of a cat.” It is published with the rules.">
            <textarea rows={3} value={form.rubric} onChange={(e) => set("rubric", e.target.value)} maxLength={2000} />
          </Field>
        )}
      </fieldset>

      <HowPicked judged={form.mode === "judged"} k={k} compact onchain={onchain} />

      <fieldset>
        <legend>Prize</legend>
        <Field label="Winners">
          <input type="number" min={1} max={100} value={k} onChange={(e) => setK(Number(e.target.value))} />
        </Field>
        <div className="toggle compact" role="radiogroup">
          <button type="button" role="radio" aria-checked={prizeKind === "coin"} className={prizeKind === "coin" ? "on" : ""} onClick={() => setPrizeKind("coin")}>SUI</button>
          <button type="button" role="radio" aria-checked={prizeKind === "objects"} className={prizeKind === "objects" ? "on" : ""} onClick={() => setPrizeKind("objects")}>NFTs / objects</button>
        </div>
        {prizeKind === "coin" ? (
          <Field label="Total prize (SUI)" hint={mist !== null && k > 0 ? `Each winner gets about ${fmtSui(mist / BigInt(k))} SUI.` : undefined}>
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        ) : null}
        {prizeKind === "coin" && (
          <div className="sponsor-opt">
            <label className="check">
              <input type="checkbox" checked={sponsorsOn} onChange={(e) => setSponsorsOn(e.target.checked)} />
              <span>
                <strong>Let others add to the prize</strong>
                <span className="dim small"> Anyone can top up the pool until entries close. If the giveaway is refunded, each sponsor gets back exactly what they gave; otherwise it all goes to the winners.</span>
              </span>
            </label>
            {sponsorsOn && (
              <Field label="Smallest sponsorship (SUI)" hint="Stops dust: at most 50 sponsors per giveaway.">
                <input inputMode="decimal" value={sponsorMin} onChange={(e) => setSponsorMin(e.target.value)} />
              </Field>
            )}
          </div>
        )}
        {prizeKind === "coin" ? null : (
          <>
            <Field label="Object type">
              <input value={objectType} onChange={(e) => setObjectType(e.target.value)} placeholder="0x…::nft::Nft" className="mono" />
            </Field>
            <Field label={`Object IDs (${ids.length}/${k})`} hint="One per line. The first goes to winner #1, and so on.">
              <textarea rows={Math.min(6, Math.max(2, k))} value={objectIds} onChange={(e) => setObjectIds(e.target.value)} className="mono" />
            </Field>
          </>
        )}
      </fieldset>

      <fieldset>
        <legend>Who can enter</legend>
        <Field label="Closes">
          <input type="datetime-local" value={closes} onChange={(e) => setCloses(e.target.value)} />
        </Field>
        {onchain ? (
          <>
            <p className="hint">Every requirement is checked by the contract when someone enters. Leave all of them empty to let any wallet enter once.</p>
            <label className="check"><input type="checkbox" checked={needSuins} onChange={(e) => setNeedSuins(e.target.checked)} /> Must own a SuiNS name (.sui). Each name can back one entry.</label>
            <Field label="Must own an NFT or object of type" hint="Up to 3 types, separated by commas, like 0x…::collection::Nft. Each object can back one entry, so passing one NFT around doesn't buy extra entries.">
              <input value={nftTypes} onChange={(e) => setNftTypes(e.target.value)} placeholder="0x…::collection::Nft" className="mono" />
            </Field>
            <div className="two">
              <Field label="Must hold coin (type)" hint="Optional, like 0x…::usdc::USDC. The coin stays in the entrant's wallet.">
                <input value={coinType} onChange={(e) => setCoinType(e.target.value)} placeholder="0x…::module::COIN" className="mono" />
              </Field>
              <Field label="Minimum balance (smallest units)" hint="For a 6-decimal coin, 1000000 = 1 coin.">
                <input inputMode="numeric" value={coinMin} onChange={(e) => setCoinMin(e.target.value)} disabled={!coinType.trim()} />
              </Field>
            </div>
            <Field label="Refundable deposit (SUI)" hint="Optional. Each entrant locks this; everyone gets it back after entries close. Makes farming with many wallets expensive.">
              <input inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} placeholder="0.1" />
            </Field>
          </>
        ) : (
          <>
        <Field label="Minimum X account age (days)">
              <input type="number" min={0} value={form.minAccountAgeDays} onChange={(e) => set("minAccountAgeDays", Number(e.target.value))} />
            </Field>
            <Field label="Minimum followers">
              <input type="number" min={0} value={form.minFollowers} onChange={(e) => set("minFollowers", Number(e.target.value))} />
            </Field>
            <Field label="Required text" hint="Comma-separated; the reply must contain each, ignoring case. Leave empty for none.">
              <input value={form.requiredText} onChange={(e) => set("requiredText", e.target.value)} placeholder="#sui, gm" />
            </Field>
            <label className="check"><input type="checkbox" checked={form.requireMedia} onChange={(e) => set("requireMedia", e.target.checked)} /> Reply must include an image or video</label>
            <label className="check"><input type="checkbox" checked={form.directRepliesOnly} onChange={(e) => set("directRepliesOnly", e.target.checked)} /> Only direct replies to the post</label>
            <Field label="Exclude X user IDs" hint="Team or partner accounts, as numeric IDs. Your own account is always excluded.">
              <input value={form.excludeAuthorIds} onChange={(e) => set("excludeAuthorIds", e.target.value)} className="mono" />
            </Field>
          </>
        )}
      </fieldset>

      <section className="card summary">
        <p>
          Chek fee: <strong>{fee.data === undefined ? "…" : `${fmtSui(fee.data)} SUI`}</strong> plus gas.
          {!onchain && <> The X data for a snapshot of 500 replies costs Chek about ${cost.low.toFixed(2)}–${cost.high.toFixed(2)}.</>}
        </p>
        <p className="small muted">
          {onchain
            ? form.mode === "judged"
              ? "The prize is locked when you create it and entries open straight away. After close, Chek's enclave judges the answers; if no result is committed within 48 hours, anyone can return the prize to you."
              : "The prize is locked when you create it and entries open straight away. After close, anyone can trigger the draw; no X account or enclave is involved. If nobody enters, the prize comes back to you."
            : "The prize is locked in the giveaway when you create it. If no snapshot is committed within 48 hours of closing, anyone can return it to you."}
        </p>
        {problems.length > 0 && (
          <ul className="problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        )}
        {error !== null && <ErrorBox error={error} />}
        {config.demo ? (
          <p className="muted">Creating is off in demo mode.</p>
        ) : !account ? (
          <p>Connect a wallet to create.</p>
        ) : (
          <button type="submit" className="btn coral" disabled={problems.length > 0 || busy !== null}>{busy ?? (onchain ? "Create, lock prize and open" : "Create and lock prize")}</button>
        )}
      </section>
    </form>
  );
}
