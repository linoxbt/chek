/**
 * POST /rules: stores a giveaway's rules on Walrus for the website, so organizers don't need WAL tokens or a
 * publisher of their own (on Mainnet there is no public one). It only accepts what the contract will use: a
 * small, canonical RulesV1 document. Anything else is refused, so the endpoint can't be used as free storage.
 */
import { parseCanonicalRules, toHex } from "@chek/core";
import type { BlobStore } from "./ports.ts";

export const MAX_RULES_BYTES = 8 * 1024;

export type UploadResult = { status: 200; body: { blobId: string; rulesHash: string } } | { status: 400 | 413 | 429 | 502; body: { error: string } };

export class RulesUploader {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly blobs: BlobStore,
    private readonly limit = { perWindow: 30, windowMs: 3600_000 },
    private readonly now: () => number = Date.now,
  ) {}

  async upload(ip: string, body: Uint8Array): Promise<UploadResult> {
    if (body.length > MAX_RULES_BYTES) return { status: 413, body: { error: `rules must be under ${MAX_RULES_BYTES} bytes` } };
    const t = this.now();
    const recent = (this.hits.get(ip) ?? []).filter((x) => t - x < this.limit.windowMs);
    if (recent.length >= this.limit.perWindow) return { status: 429, body: { error: "too many uploads; try again later" } };
    const parsed = parseCanonicalRules(new TextDecoder().decode(body));
    if (!parsed.ok) return { status: 400, body: { error: `not canonical Chek rules: ${parsed.errors.join("; ")}` } };
    recent.push(t);
    this.hits.set(ip, recent);
    try {
      const blobId = await this.blobs.put(body);
      return { status: 200, body: { blobId, rulesHash: toHex(parsed.hash) } };
    } catch (e) {
      return { status: 502, body: { error: `Walrus: ${e instanceof Error ? e.message : String(e)}` } };
    }
  }
}
