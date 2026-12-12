import { bcs } from "@mysten/bcs";
import { fromHex, toHex } from "./hash.ts";

export const PRIZE_COIN = 0;
export const PRIZE_OBJECTS = 1;

/** Where entries come from: replies to an X post (via the enclave) or transactions in the Chek app. */
export const SOURCE_X = 0;
export const SOURCE_ONCHAIN = 1;

const Address = bcs.fixedArray(32, bcs.u8()).transform({
  input: (hex: string) => Array.from(fromHex(hex.replace(/^0x/, "").padStart(64, "0"))),
  output: (bytes: number[]) => `0x${toHex(Uint8Array.from(bytes))}`,
});
const Bytes = bcs.vector(bcs.u8());

/** `std::type_name::TypeName { name: String }` */
const TypeName = bcs.struct("TypeName", { name: bcs.string() });

const SnapshotRef = bcs.struct("SnapshotRef", {
  enclave_id: Address,
  fetched_at: bcs.u64(),
  n: bcs.u32(),
  replies_seen: bcs.u32(),
  root: Bytes,
  snapshot_hash: Bytes,
  blob_id: Bytes,
  linked: bcs.bool(),
  post_author_id: bcs.u64(),
  request_counter: bcs.u64(),
});

const Table = bcs.struct("Table", { id: Address, size: bcs.u64() });

const RequirementsBcs = bcs.struct("Requirements", {
  deposit_mist: bcs.u64(),
  object_types: bcs.vector(TypeName),
  coin_type: bcs.option(TypeName),
  coin_min: bcs.u64(),
  allowlist_root: bcs.option(Bytes),
});

/** BCS layout of `chek::campaign::Campaign<C>`, field for field (move/chek/sources/campaign.move). */
export const CampaignBcs = bcs.struct("Campaign", {
  id: Address,
  organizer: Address,
  mode: bcs.u8(),
  status: bcs.u8(),
  k: bcs.u16(),
  created_at: bcs.u64(),
  closes_at: bcs.u64(),
  rules_blob: Bytes,
  rules_hash: Bytes,
  post_id: bcs.u64(),
  opened_at: bcs.u64(),
  prize_kind: bcs.u8(),
  prize_type: bcs.option(TypeName),
  pool: bcs.struct("Balance", { value: bcs.u64() }),
  deposited: bcs.u16(),
  per_winner: bcs.u64(),
  remainder: bcs.u64(),
  unused_pending: bcs.bool(),
  max_entrants: bcs.u32(),
  max_judged: bcs.u32(),
  max_replies_read: bcs.u32(),
  enclave_version: bcs.u64(),
  snapshot: bcs.option(SnapshotRef),
  winners: bcs.vector(bcs.u32()),
  paid: bcs.vector(bcs.bool()),
  source: bcs.u8(),
  reqs: RequirementsBcs,
  entry_list: bcs.vector(Address),
  entered: Table,
  used_objects: Table,
  deposits: bcs.struct("Balance", { value: bcs.u64() }),
  deposits_refunded: bcs.u32(),
  answers: Table,
  sponsor_min: bcs.option(bcs.u64()),
  sponsors: bcs.vector(Address),
  sponsored: bcs.vector(bcs.u64()),
});

/** What an on-chain entrant must show (`chek::campaign::Requirements`). */
export interface Requirements {
  /** Refundable SUI deposit per entrant, in MIST (0 = none). */
  depositMist: bigint;
  /** Object types the entrant must own, fully qualified (an NFT collection, a SuiNS registration…). */
  objectTypes: string[];
  /** Coin the entrant must hold at least `coinMin` of. */
  coinType: string | null;
  coinMin: bigint;
  /** Merkle root (hex) of the allowed addresses. */
  allowlistRoot: string | null;
}

/** `enclave::enclave::Enclave<T>` */
export const EnclaveBcs = bcs.struct("Enclave", {
  id: Address,
  pk: Bytes,
  config_version: bcs.u64(),
  owner: Address,
});

export interface Campaign {
  id: string;
  /** Coin type argument `C` of `Campaign<C>`. */
  coinType: string;
  organizer: string;
  mode: number;
  status: number;
  k: number;
  createdAt: number;
  closesAt: number;
  /** Walrus blob ID of the rules document (stored on-chain as its UTF-8 bytes). */
  rulesBlob: string;
  rulesHash: string;
  postId: string;
  openedAt: number;
  prizeKind: number;
  /** Object prize type `P`, fully qualified with 0x. */
  prizeType: string | null;
  pool: bigint;
  deposited: number;
  perWinner: bigint;
  remainder: bigint;
  unusedPending: boolean;
  maxEntrants: number;
  maxJudged: number;
  maxRepliesRead: number;
  enclaveVersion: number;
  snapshot: null | {
    enclaveId: string;
    fetchedAt: number;
    n: number;
    repliesSeen: number;
    root: string;
    snapshotHash: string;
    blobId: string;
    linked: boolean;
    /** X user ID of the post's author, as the enclave saw it (decimal string). */
    postAuthorId: string;
  };
  winners: number[];
  paid: boolean[];
  /** SOURCE_X or SOURCE_ONCHAIN. */
  source: number;
  reqs: Requirements;
  /** On-chain entrants in entry order; a Random Draw's winner indices point into this list. */
  entries: string[];
  depositsHeld: bigint;
  depositsRefunded: number;
  /** Object ID of the Table holding Judged Draw answers by entry index. */
  answersTableId: string;
  /** Smallest sponsorship accepted, or null if sponsors are not allowed. */
  sponsorMin: bigint | null;
  /** Sponsors in order of first gift, with the total each gave. Refunded to them if the prize is. */
  sponsors: { address: string; amount: bigint }[];
}

const dec = new TextDecoder();

/** `0x…::campaign::Campaign<0x2::sui::SUI>` → `0x2::sui::SUI`. */
export function coinTypeOf(objectType: string): string {
  const m = /::campaign::Campaign<(.+)>$/.exec(objectType);
  if (!m) throw new Error(`not a Campaign: ${objectType}`);
  return m[1]!;
}

/** TypeName strings carry the address without 0x. */
export function qualifyType(name: string): string {
  return name.startsWith("0x") ? name : `0x${name}`;
}

export function parseCampaign(objectType: string, content: Uint8Array): Campaign {
  const c = CampaignBcs.parse(content);
  return {
    id: c.id,
    coinType: coinTypeOf(objectType),
    organizer: c.organizer,
    mode: c.mode,
    status: c.status,
    k: c.k,
    createdAt: Number(c.created_at),
    closesAt: Number(c.closes_at),
    rulesBlob: dec.decode(Uint8Array.from(c.rules_blob)),
    rulesHash: toHex(Uint8Array.from(c.rules_hash)),
    postId: c.post_id,
    openedAt: Number(c.opened_at),
    prizeKind: c.prize_kind,
    prizeType: c.prize_type ? qualifyType(c.prize_type.name) : null,
    pool: BigInt(c.pool.value),
    deposited: c.deposited,
    perWinner: BigInt(c.per_winner),
    remainder: BigInt(c.remainder),
    unusedPending: c.unused_pending,
    maxEntrants: c.max_entrants,
    maxJudged: c.max_judged,
    maxRepliesRead: c.max_replies_read,
    enclaveVersion: Number(c.enclave_version),
    snapshot: c.snapshot
      ? {
          enclaveId: c.snapshot.enclave_id,
          fetchedAt: Number(c.snapshot.fetched_at),
          n: c.snapshot.n,
          repliesSeen: c.snapshot.replies_seen,
          root: toHex(Uint8Array.from(c.snapshot.root)),
          snapshotHash: toHex(Uint8Array.from(c.snapshot.snapshot_hash)),
          blobId: dec.decode(Uint8Array.from(c.snapshot.blob_id)),
          linked: c.snapshot.linked,
          postAuthorId: c.snapshot.post_author_id,
        }
      : null,
    winners: c.winners,
    paid: c.paid,
    source: c.source,
    reqs: {
      depositMist: BigInt(c.reqs.deposit_mist),
      objectTypes: c.reqs.object_types.map((t) => qualifyType(t.name)),
      coinType: c.reqs.coin_type ? qualifyType(c.reqs.coin_type.name) : null,
      coinMin: BigInt(c.reqs.coin_min),
      allowlistRoot: c.reqs.allowlist_root ? toHex(Uint8Array.from(c.reqs.allowlist_root)) : null,
    },
    entries: c.entry_list,
    depositsHeld: BigInt(c.deposits.value),
    depositsRefunded: c.deposits_refunded,
    answersTableId: c.answers.id,
    sponsorMin: c.sponsor_min === null || c.sponsor_min === undefined ? null : BigInt(c.sponsor_min),
    sponsors: c.sponsors.map((address, k) => ({ address, amount: BigInt(c.sponsored[k] ?? 0) })),
  };
}

/** Who won rank `rank` of an on-chain Random Draw (winner indices point into the entry list). */
export function onchainWinner(c: Campaign, rank: number): string | null {
  if (c.source !== SOURCE_ONCHAIN || c.snapshot) return null;
  const i = c.winners[rank];
  return i === undefined ? null : (c.entries[i] ?? null);
}
