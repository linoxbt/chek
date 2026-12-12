/**
 * Stores blobs on Walrus with the runner's own wallet, so Chek doesn't depend on public publishers
 * (on Testnet they answer 429 or time out under load; on Mainnet there are none).
 *
 * Each write registers the blob on Sui (paid in WAL, plus a small SUI tip for the upload relay), sends
 * the data through the upload relay (or straight to the storage nodes if the relay fails), and
 * certifies it. On Testnet, WAL is topped up from SUI through Walrus's exchange when it runs low.
 * If every Walrus path fails, the optional fallback (HTTP publishers) is tried last.
 */
import type { SuiGrpcClient } from "@mysten/sui/grpc";
import type { Keypair } from "@mysten/sui/cryptography";
import { Transaction, coinWithBalance } from "@mysten/sui/transactions";
import { walrus } from "@mysten/walrus";
import type { BlobStore } from "./ports.ts";
import { Serial } from "./serial.ts";

export interface WalTopUp {
  /** Walrus's Testnet SUI→WAL exchange: package and one exchange object. */
  exchangePackage: string;
  exchangeObject: string;
  walType: string;
  /** Top up when the WAL balance falls below this (FROST, 1e-9 WAL). */
  minWal: bigint;
  /** SUI (MIST) swapped for WAL on each top-up. */
  topUpMist: bigint;
}

/** Walrus Testnet defaults (from Walrus's client_config.yaml). */
export const TESTNET_WAL_TOP_UP: WalTopUp = {
  exchangePackage: "0x82593828ed3fcb8c6a235eac9abd0adbe9c5f9bbffa9b1e7a45cdd884481ef9f",
  exchangeObject: "0xf4d164ea2def5fe07dc573992a029e010dba09b1a8dcbc44c5c2e79567f39073",
  walType: "0x8270feb7375eee355e64fdb69c50abb6b5f9393a722883c1cf45f8e26048810a::wal::WAL",
  minWal: 200_000_000n,
  topUpMist: 300_000_000n,
};

type Exec = (tx: Transaction) => Promise<string>;

export class WalrusSdk implements BlobStore {
  private readonly relay;
  private readonly direct;
  /** One write at a time, so WAL top-ups and storage purchases don't race. */
  private readonly writes = new Serial();
  readonly log: string[] = [];

  constructor(
    client: SuiGrpcClient,
    private readonly signer: Keypair,
    /** Runs a transaction through the runner's shared queue; returns its digest once final. */
    private readonly exec: Exec,
    private readonly opts: {
      network: "testnet" | "mainnet";
      epochs: number;
      relayUrl?: string | undefined;
      relayMaxTipMist?: number;
      topUp?: WalTopUp | undefined;
      fallback?: BlobStore | undefined;
      aggregator: string;
    },
  ) {
    const base = { network: opts.network } as const;
    this.direct = client.$extend(walrus({ ...base, storageNodeClientOptions: { timeout: 60_000 } }));
    this.relay = opts.relayUrl
      ? client.$extend(walrus({ ...base, uploadRelay: { host: opts.relayUrl, sendTip: { max: opts.relayMaxTipMist ?? 10_000_000 }, timeout: 180_000 } }))
      : null;
  }

  put(data: Uint8Array): Promise<string> {
    return this.writes.run(() => this.write(data));
  }

  private async write(data: Uint8Array): Promise<string> {
    const errors: string[] = [];
    try {
      await this.ensureWal();
    } catch (e) {
      errors.push(`WAL top-up: ${msg(e)}`);
    }
    for (const [name, c] of [["relay", this.relay], ["storage nodes", this.direct]] as const) {
      if (!c) continue;
      try {
        return await this.writeWith(c, data);
      } catch (e) {
        errors.push(`${name}: ${msg(e)}`);
      }
    }
    if (this.opts.fallback) {
      try {
        return await this.opts.fallback.put(data);
      } catch (e) {
        errors.push(msg(e));
      }
    }
    const err = `Walrus: ${errors.join("; ")}`;
    this.remember(err);
    throw new Error(err);
  }

  private async writeWith(c: { walrus: { writeBlobFlow: (o: { blob: Uint8Array }) => Flow } }, data: Uint8Array): Promise<string> {
    const flow = c.walrus.writeBlobFlow({ blob: data });
    const { blobId } = await flow.encode();
    const reg = await this.exec(flow.register({ epochs: this.opts.epochs, owner: this.signer.toSuiAddress(), deletable: false }));
    await flow.upload({ digest: reg });
    await this.exec(flow.certify());
    return blobId;
  }

  private async ensureWal() {
    const t = this.opts.topUp;
    if (!t) return;
    const owner = this.signer.toSuiAddress();
    const { balance } = await this.direct.core.getBalance({ owner, coinType: t.walType });
    if (BigInt(balance.balance) >= t.minWal) return;
    const tx = new Transaction();
    const wal = tx.moveCall({
      target: `${t.exchangePackage}::wal_exchange::exchange_all_for_wal`,
      arguments: [tx.object(t.exchangeObject), coinWithBalance({ balance: t.topUpMist })],
    });
    tx.transferObjects([wal], owner);
    await this.exec(tx);
    this.remember(`topped up WAL with ${Number(t.topUpMist) / 1e9} SUI`);
  }

  async get(blobId: string): Promise<Uint8Array> {
    const resp = await fetch(`${this.opts.aggregator}/v1/blobs/${encodeURIComponent(blobId)}`);
    if (!resp.ok) throw new Error(`Walrus aggregator: HTTP ${resp.status}`);
    return new Uint8Array(await resp.arrayBuffer());
  }

  private remember(line: string) {
    console.log(`[walrus] ${line}`);
    this.log.push(`${new Date().toISOString()} ${line}`);
    if (this.log.length > 20) this.log.shift();
  }
}

interface Flow {
  encode(): Promise<{ blobId: string }>;
  register(o: { epochs: number; owner: string; deletable: boolean }): Transaction;
  upload(o: { digest: string }): Promise<unknown>;
  certify(): Transaction;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
