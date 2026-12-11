/**
 * The entrant's side: what the rules ask of a reply, how to write one the enclave will accept, and where
 * someone's entries ended up. Mirrors enclave/…/chek-core/src/filter.rs (extract_address, required text).
 */
import { SOURCE_ONCHAIN, Status, type Campaign, type RulesV1, type SnapshotDocument, type SnapshotEntrant } from "@chek/core";
import type { Reader } from "./reader.ts";

export interface Requirement {
  text: string;
  detail?: string;
}

/** SuiNS registration NFT types (the defining package's ID), by network. */
export const SUINS_TYPES = [
  "0x22fa05f21b1ad71442491220bb9338f7b7095fe35000ef88d5400d28523bdd93::suins_registration::SuinsRegistration",
  "0xd22b24490e0bae52676651b4f56660a5ff8022a2576e0089f79b3c88d44e08f0::suins_registration::SuinsRegistration",
];
export const isSuinsType = (t: string) => SUINS_TYPES.includes(t);
export const typeLabel = (t: string) => (isSuinsType(t) ? "a SuiNS name" : `an object of type ${t.split("::").slice(-2).join("::")}`);

/** The requirements set on an on-chain giveaway, as a checklist. */
export function describeOnchain(c: Campaign, r: RulesV1 | null, fmtSui: (m: bigint) => string): Requirement[] {
  const out: Requirement[] = [
    { text: "Enter with your wallet", detail: "One transaction in the Chek app. The prize is paid to the wallet that enters." },
  ];
  for (const t of c.reqs.objectTypes) {
    out.push({ text: `Own ${typeLabel(t)}`, detail: isSuinsType(t) ? "Any .sui name you hold. Each name can back one entry." : `Full type: ${t}. Each object can back one entry.` });
  }
  if (c.reqs.coinType) out.push({ text: `Hold at least ${c.reqs.coinMin.toString()} units of ${c.reqs.coinType.split("::").at(-1)}`, detail: `Coin type ${c.reqs.coinType}. It stays in your wallet.` });
  if (c.reqs.depositMist > 0n) out.push({ text: `Lock a ${fmtSui(c.reqs.depositMist)} SUI deposit`, detail: "Returned to every entrant, winner or not, once entries close." });
  if (c.mode === 1 && r?.rubric) out.push({ text: "Write an answer that meets the judge's rubric", detail: `An AI judge marks each answer pass or fail against: “${r.rubric.prompt}”` });
  out.push({ text: "One entry per wallet", detail: "The contract refuses a second entry from the same wallet." });
  return out;
}

/** The rules as a checklist an entrant can follow. */
export function describeRules(r: RulesV1): Requirement[] {
  if (r.platform === "sui") {
    const out: Requirement[] = [{ text: "Enter with your wallet in the Chek app", detail: "Requirements are listed on the giveaway and checked by the contract." }];
    if (r.mode === "judged" && r.rubric) out.push({ text: "Meet the judge's rubric", detail: `An AI judge marks each answer pass or fail against: “${r.rubric.prompt}”` });
    return out;
  }
  const out: Requirement[] = [
    { text: "Reply with your Sui address or SuiNS name", detail: "A full 0x address (64 hex digits) or a name like yeti.sui. Prizes are paid to it directly." },
  ];
  if (r.direct_replies_only) out.push({ text: "Reply directly to the giveaway post", detail: "Replies to other replies don't count." });
  if (r.required_text.length) out.push({ text: `Include ${r.required_text.map((t) => `“${t}”`).join(" and ")}`, detail: "Capital letters don't matter." });
  if (r.require_media) out.push({ text: "Attach an image or video" });
  if (r.min_account_age_days > 0) out.push({ text: `Use an X account at least ${r.min_account_age_days} day${r.min_account_age_days === 1 ? "" : "s"} old` });
  if (r.min_followers > 0) out.push({ text: `Have at least ${r.min_followers.toLocaleString()} follower${r.min_followers === 1 ? "" : "s"}` });
  if (r.mode === "judged" && r.rubric) out.push({ text: "Meet the judge's rubric", detail: `An AI judge marks each reply pass or fail against: “${r.rubric.prompt}”` });
  out.push({ text: "One entry per X account and per address", detail: "Only the first reply from an account, and the first use of an address, counts." });
  if (r.exclude_author_ids.length) out.push({ text: "The organizer's team accounts can't enter" });
  return out;
}

export type Identity = { kind: "address"; value: string } | { kind: "suins"; value: string };

const LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/** What the enclave will read as the entrant's address, or an explanation of why it won't. */
export function parseIdentity(input: string): { ok: true; id: Identity } | { ok: false; error: string } {
  const s = input.trim();
  if (!s) return { ok: false, error: "Enter your Sui address or SuiNS name." };
  if (/^0[xX]/.test(s)) {
    const hex = s.slice(2);
    if (!/^[0-9a-fA-F]+$/.test(hex)) return { ok: false, error: "That address has characters that aren't hex digits." };
    if (hex.length !== 64) return { ok: false, error: `A Sui address has 64 hex digits after 0x; this one has ${hex.length}. Paste the full address.` };
    return { ok: true, id: { kind: "address", value: `0x${hex.toLowerCase()}` } };
  }
  const name = s.replace(/^@/, "").toLowerCase();
  if (!name.endsWith(".sui")) return { ok: false, error: "Use a full 0x address or a name ending in .sui." };
  const labels = name.slice(0, -4).split(".");
  if (labels.some((l) => !LABEL.test(l))) return { ok: false, error: "SuiNS names use only lowercase letters, numbers and hyphens." };
  if (labels.at(-1)!.length < 3) return { ok: false, error: "The main part of a SuiNS name needs at least 3 characters." };
  return { ok: true, id: { kind: "suins", value: name } };
}

/** A reply that satisfies the text rules: the address or name, then any required words it doesn't already have. */
export function replyText(id: Identity, rules: RulesV1 | null, note = ""): string {
  const parts = [note.trim(), id.value].filter(Boolean);
  let text = parts.join(" ");
  for (const t of rules?.required_text ?? []) if (!text.toLowerCase().includes(t.toLowerCase())) text += ` ${t}`;
  return text;
}

/** X's composer, opened as a reply to the giveaway post. */
export function replyIntentUrl(postId: string, text: string): string {
  return `https://x.com/intent/post?in_reply_to=${encodeURIComponent(postId)}&text=${encodeURIComponent(text)}`;
}

export type EntrantQuery = { address: string } | { handle: string };

export function parseQuery(input: string): EntrantQuery | null {
  const s = input.trim();
  if (/^0[xX][0-9a-fA-F]{1,64}$/.test(s)) return { address: `0x${s.slice(2).toLowerCase().padStart(64, "0")}` };
  const h = s.replace(/^@/, "");
  if (/^[A-Za-z0-9_]{1,15}$/.test(h)) return { handle: h.toLowerCase() };
  return null;
}

export interface EntryResult {
  campaign: Campaign;
  entrant: SnapshotEntrant;
  /** 1-based winning rank, or null. */
  rank: number | null;
  paid: boolean;
  payoutDigest: string | undefined;
}

/**
 * Every snapshot this person appears in, newest first. Reads the snapshot files from Walrus (one per
 * giveaway with a snapshot) and, for wins, the payout events. Excluded replies carry no handle or address,
 * so they can't be found this way: the giveaway page finds them by reply link.
 */
export async function findEntries(reader: Reader, q: EntrantQuery, campaigns?: Campaign[]): Promise<EntryResult[]> {
  const list = campaigns ?? (await reader.campaigns());
  // On-chain Random Draws: the entry list is the giveaway object itself.
  const onchain = "address" in q
    ? await Promise.all(
        list
          .filter((c) => c.source === SOURCE_ONCHAIN && !c.snapshot && c.entries.includes(q.address))
          .map(async (c): Promise<EntryResult> => {
            const i = c.entries.indexOf(q.address);
            const r = c.winners.indexOf(i);
            const rank = r < 0 ? null : r + 1;
            const paid = rank !== null && !!c.paid[rank - 1];
            const payoutDigest = paid ? (await reader.history(c.id)).payouts.find((p) => p.rank === rank - 1)?.digest : undefined;
            const entrant: SnapshotEntrant = { i, reply_id: "", author_id: String(i), handle: "", address: q.address, via: "onchain", verdict: "" };
            return { campaign: c, entrant, rank, paid, payoutDigest };
          }),
      )
    : [];
  const all = list.filter((c) => c.snapshot && c.snapshot.n > 0);
  const dec = new TextDecoder();
  const results = await Promise.all(
    all.map(async (c): Promise<EntryResult | null> => {
      let doc: SnapshotDocument;
      try {
        doc = JSON.parse(dec.decode(await reader.blob(c.snapshot!.blobId))) as SnapshotDocument;
      } catch {
        return null;
      }
      const e = doc.entrants.find((x) => ("address" in q ? x.address === q.address : x.handle.toLowerCase() === q.handle));
      if (!e) return null;
      const r = c.winners.indexOf(e.i);
      const rank = r < 0 ? null : r + 1;
      const paid = rank !== null && !!c.paid[rank - 1];
      let payoutDigest: string | undefined;
      if (paid) payoutDigest = (await reader.history(c.id)).payouts.find((p) => p.rank === rank - 1)?.digest;
      return { campaign: c, entrant: e, rank, paid, payoutDigest };
    }),
  );
  return [...onchain, ...results.filter((x): x is EntryResult => x !== null)].sort((a, b) => b.campaign.closesAt - a.campaign.closesAt);
}

export const isEnterable = (c: Campaign, now: number) => c.status === Status.OPEN && c.closesAt > now;
