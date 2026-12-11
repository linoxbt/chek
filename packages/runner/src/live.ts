/**
 * Live activity feed: while a giveaway is open, poll X for new replies and run the rules over them
 * provisionally, so entrants and the organizer can watch entries arrive. The enclave's snapshot at close
 * is still the only list that counts; this feed is a preview of it.
 *
 * Replies are read once an hour by default (LIVE_POLL_MS). Each poll fetches only replies newer than the last
 * one seen, and one more poll after close catches the last stretch before the feed stops.
 *
 * Cost: each reply is read here once (incrementally, with since_id) and again by the enclave at close,
 * so X costs roughly double. LIVE_FEED=off turns it off.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { parseCanonicalRules, runFilter, Status, toHex, type Campaign, type FilterContext, type Reply, type RulesV1, type Verdict, SOURCE_ONCHAIN } from "@chek/core";

export const X_API = "https://api.x.com";
const RECENT_WINDOW_MS = 7 * 24 * 3600_000 - 60_000; // recent search reaches back 7 days
const SETTLE_MS = 30_000;

export interface LiveEntry {
  reply_id: string;
  author_id: string;
  handle: string;
  created_at_ms: number;
  /** The address the reply resolves to, when it has one. */
  address: string | null;
  via: string | null;
  /** eligible: counted so far · judging: passes the rules, waits for the AI judge at close · excluded: see code */
  status: "eligible" | "judging" | "excluded";
  code?: string;
}

export interface CampaignFeed {
  campaign_id: string;
  post_id: string;
  post_author_id: string | null;
  since_id: string | null;
  replies: Reply[];
  names: Record<string, string | null>;
  updated_at: number;
  closed: boolean;
}

export interface FeedView {
  campaign_id: string;
  provisional: true;
  /** How often the runner reads new replies from X, in ms. */
  poll_ms: number;
  updated_at: number;
  closed: boolean;
  replies_seen: number;
  eligible: number;
  entries: LiveEntry[];
}

export interface XRecent {
  postAuthor(postId: string): Promise<string>;
  /** Replies newer than `sinceId` (or since `startMs`), and the newest ID seen. */
  repliesSince(postId: string, sinceId: string | null, startMs: number): Promise<{ replies: Reply[]; newest: string | null }>;
}

export interface Names {
  resolve(name: string): Promise<string | null>;
}

/** Mirrors the enclave's parse_search_page (x.rs): parent from referenced_tweets, media from attachments, authors from includes. */
export function parseRecentPage(v: unknown): { replies: Reply[]; next: string | null } {
  const page = v as {
    data?: { id: string; author_id: string; created_at: string; text?: string; referenced_tweets?: { type: string; id: string }[]; attachments?: { media_keys?: string[] } }[];
    includes?: { users?: { id: string; username?: string; created_at?: string; public_metrics?: { followers_count?: number } }[] };
    meta?: { next_token?: string };
  };
  const users = new Map((page.includes?.users ?? []).map((u) => [u.id, u]));
  const unescape = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const replies: Reply[] = (page.data ?? []).map((t) => {
    const u = users.get(t.author_id);
    return {
      reply_id: t.id,
      parent_id: t.referenced_tweets?.find((r) => r.type === "replied_to")?.id ?? null,
      created_at_ms: Date.parse(t.created_at),
      text: unescape(t.text ?? ""),
      has_media: (t.attachments?.media_keys?.length ?? 0) > 0,
      // An author X did not expand counts as brand-new with no followers, as in the enclave.
      author: u
        ? { id: t.author_id, handle: u.username ?? "", created_at_ms: u.created_at ? Date.parse(u.created_at) : Number.MAX_SAFE_INTEGER, followers: u.public_metrics?.followers_count ?? 0 }
        : { id: t.author_id, handle: "", created_at_ms: Number.MAX_SAFE_INTEGER, followers: 0 },
    };
  });
  return { replies, next: page.meta?.next_token ?? null };
}

export class XHttpRecent implements XRecent {
  constructor(private readonly bearer: string) {}

  private async get(url: string): Promise<unknown> {
    const r = await fetch(url, { headers: { authorization: `Bearer ${this.bearer}` }, signal: AbortSignal.timeout(20_000) });
    if (r.status === 429) throw new Error("X rate limit; will retry next poll");
    if (!r.ok) throw new Error(`X ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r.json();
  }

  async postAuthor(postId: string) {
    const v = (await this.get(`${X_API}/2/tweets/${postId}?tweet.fields=author_id`)) as { data?: { author_id?: string } };
    if (!v.data?.author_id) throw new Error(`post ${postId} not found`);
    return v.data.author_id;
  }

  async repliesSince(postId: string, sinceId: string | null, startMs: number) {
    const base =
      `${X_API}/2/tweets/search/recent?query=${encodeURIComponent(`conversation_id:${postId} is:reply`)}&max_results=100` +
      "&tweet.fields=author_id,created_at,referenced_tweets,attachments&expansions=author_id,attachments.media_keys" +
      "&user.fields=username,created_at,public_metrics" +
      (sinceId ? `&since_id=${sinceId}` : `&start_time=${new Date(Math.max(startMs, Date.now() - RECENT_WINDOW_MS)).toISOString()}`);
    const replies: Reply[] = [];
    let next: string | null = null;
    do {
      const page = parseRecentPage(await this.get(next ? `${base}&next_token=${next}` : base));
      replies.push(...page.replies);
      next = page.next;
    } while (next);
    const newest = replies.reduce<string | null>((m, r) => (m === null || BigInt(r.reply_id) > BigInt(m) ? r.reply_id : m), sinceId);
    return { replies, newest };
  }
}

/** SuiNS through Sui GraphQL, like the enclave (suins.rs). */
export class GraphqlNames implements Names {
  constructor(private readonly url: string) {}
  async resolve(name: string) {
    const r = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "query($n: String!) { address(name: $n) { address } }", variables: { n: name } }),
      signal: AbortSignal.timeout(15_000),
    });
    const v = (await r.json()) as { data?: { address?: { address?: string } | null }; errors?: { message: string }[] };
    if (v.errors?.length) {
      if (v.errors.every((e) => e.message.includes("Name Service"))) return null;
      throw new Error(`SuiNS: ${v.errors[0]!.message}`);
    }
    return v.data?.address?.address ?? null;
  }
}

/** The rules applied to everything seen so far, as the enclave would at close (AI verdicts pending). */
export function view(c: Campaign, rules: RulesV1, f: CampaignFeed, pollMs = 3_600_000): FeedView {
  const ctx: FilterContext = {
    post_id: c.postId,
    post_author_id: f.post_author_id ?? "",
    opened_at_ms: c.openedAt,
    closes_at_ms: c.closesAt,
    max_entrants: c.maxEntrants,
    max_judged: c.maxJudged,
    max_replies_read: c.maxRepliesRead,
  };
  // The judge only runs in the enclave at close: give everyone a provisional pass and mark them "judging".
  const pending: Record<string, Verdict> = Object.fromEntries(f.replies.map((r) => [r.reply_id, { pass: true, reason: "" }]));
  const out = runFilter(ctx, rules, f.replies, f.names, pending);
  const byId = new Map(f.replies.map((r) => [r.reply_id, r]));
  const judged = rules.mode === "judged";
  const entries: LiveEntry[] = [
    ...out.entrants.map((e): LiveEntry => {
      const r = byId.get(e.reply_id)!;
      return { reply_id: e.reply_id, author_id: e.author_id, handle: e.handle, created_at_ms: r.created_at_ms, address: e.address, via: e.via, status: judged ? "judging" : "eligible" };
    }),
    ...out.excluded.map((x): LiveEntry => {
      const r = byId.get(x.reply_id);
      return { reply_id: x.reply_id, author_id: x.author_id, handle: r?.author.handle ?? "", created_at_ms: r?.created_at_ms ?? 0, address: null, via: null, status: "excluded", code: x.code };
    }),
  ].sort((a, b) => b.created_at_ms - a.created_at_ms);
  return { campaign_id: c.id, provisional: true, poll_ms: pollMs, updated_at: f.updated_at, closed: f.closed, replies_seen: out.replies_seen, eligible: out.entrants.length, entries };
}

export interface LiveDeps {
  x: XRecent;
  names: Names;
  campaign: (id: string) => Promise<Campaign>;
  rules: (c: Campaign) => Promise<RulesV1>;
  now?: () => number;
}

export class LiveFeed {
  private feeds: Record<string, CampaignFeed>;
  private readonly rulesCache = new Map<string, RulesV1>();
  private readonly now: () => number;

  constructor(
    private readonly deps: LiveDeps,
    private readonly file: string | null,
    private readonly pollMs = 3_600_000,
  ) {
    this.now = deps.now ?? Date.now;
    this.feeds = file && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, CampaignFeed>) : {};
  }

  /** Polls every open giveaway among `ids` once. Errors for one giveaway don't stop the others. */
  async tick(ids: string[]): Promise<string[]> {
    const errors: string[] = [];
    for (const id of ids) {
      if (this.feeds[id]?.closed) continue;
      try {
        await this.poll(id);
      } catch (e) {
        errors.push(`${id.slice(0, 10)}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (this.file) writeFileSync(this.file, JSON.stringify(this.feeds));
    return errors;
  }

  private async poll(id: string) {
    const c = await this.deps.campaign(id);
    // On-chain entries are read from the chain by the website; nothing to fetch from X.
    if (c.source === SOURCE_ONCHAIN) return;
    if (c.status !== Status.OPEN) {
      if (this.feeds[id]) this.feeds[id]!.closed = true;
      return;
    }
    const now = this.now();
    const f = (this.feeds[id] ??= { campaign_id: id, post_id: c.postId, post_author_id: null, since_id: null, replies: [], names: {}, updated_at: 0, closed: false });
    f.post_author_id ??= await this.deps.x.postAuthor(c.postId);
    const { replies, newest } = await this.deps.x.repliesSince(c.postId, f.since_id, c.openedAt);
    const known = new Set(f.replies.map((r) => r.reply_id));
    for (const r of replies) if (!known.has(r.reply_id)) f.replies.push(r);
    f.since_id = newest;
    for (const r of replies) {
      const name = /\b0x[0-9a-fA-F]{64}\b/.test(r.text) ? null : (r.text.toLowerCase().match(/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.sui\b/)?.[0] ?? null);
      if (name && !(name in f.names)) f.names[name] = await this.deps.names.resolve(name);
    }
    f.updated_at = now;
    if (now > c.closesAt + SETTLE_MS) f.closed = true;
  }

  async view(id: string): Promise<FeedView | null> {
    const f = this.feeds[id];
    if (!f) return null;
    const c = await this.deps.campaign(id);
    let rules = this.rulesCache.get(id);
    if (!rules) {
      rules = await this.deps.rules(c);
      this.rulesCache.set(id, rules);
    }
    return view(c, rules, f, this.pollMs);
  }
}

/** Rules from Walrus, checked against the hash on-chain (the same check the Verify page makes). */
export function rulesFromBlob(get: (blobId: string) => Promise<Uint8Array>) {
  return async (c: Campaign): Promise<RulesV1> => {
    const parsed = parseCanonicalRules(new TextDecoder().decode(await get(c.rulesBlob)));
    if (!parsed.ok) throw new Error(`rules for ${c.id} are not canonical`);
    if (toHex(parsed.hash) !== c.rulesHash) throw new Error(`rules for ${c.id} don't match the on-chain rules_hash`);
    return parsed.rules;
  };
}
