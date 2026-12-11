import { config } from "./config.ts";

/**
 * Stores the rules on Walrus. With a runner configured, through its POST /rules (it pays for storage and
 * accepts only canonical rules; on Mainnet there's no public publisher). Otherwise through the publisher.
 */
export async function putBlob(data: Uint8Array): Promise<string> {
  if (config.runnerUrl) {
    const resp = await fetch(`${config.runnerUrl}/rules`, { method: "POST", headers: { "content-type": "application/json" }, body: new Blob([data as BlobPart]) });
    const body = (await resp.json().catch(() => ({}))) as { blobId?: string; error?: string };
    if (!resp.ok || !body.blobId) throw new Error(`Couldn't store the rules: ${body.error ?? `HTTP ${resp.status}`}`);
    return body.blobId;
  }
  const resp = await fetch(`${config.walrusPublisher}/v1/blobs?epochs=${config.walrusEpochs}`, { method: "PUT", body: new Blob([data as BlobPart]) });
  if (!resp.ok) throw new Error(`Walrus upload failed (HTTP ${resp.status})`);
  const j = (await resp.json()) as { newlyCreated?: { blobObject: { blobId: string } }; alreadyCertified?: { blobId: string } };
  const id = j.newlyCreated?.blobObject.blobId ?? j.alreadyCertified?.blobId;
  if (!id) throw new Error("Walrus returned no blob ID");
  return id;
}

export async function getBlob(blobId: string): Promise<Uint8Array> {
  const resp = await fetch(`${config.walrusAggregator}/v1/blobs/${encodeURIComponent(blobId)}`);
  if (!resp.ok) throw new Error(`Walrus read failed (HTTP ${resp.status})`);
  return new Uint8Array(await resp.arrayBuffer());
}
