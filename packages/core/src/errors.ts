/** Move abort codes of chek::campaign (spec section 13), with the plain message screens show. */
export const MOVE_ERRORS = {
  1: { name: "EPaused", message: "Chek is not accepting new giveaways right now." },
  2: { name: "EBadParam", message: "Winners, close time or prize kind is out of range." },
  3: { name: "EWrongFee", message: "The creation fee doesn't match the current fee." },
  4: { name: "EWrongState", message: "This step isn't allowed at the giveaway's current stage." },
  5: { name: "ENotOrganizer", message: "This organizer key belongs to a different giveaway." },
  6: { name: "EWrongPrize", message: "The prize doesn't match this giveaway (kind, type or count)." },
  7: { name: "ENotFunded", message: "Fund the full prize (a multiple of the winner count) before opening." },
  8: { name: "EClosed", message: "The close time has already passed." },
  9: { name: "EBadSig", message: "The snapshot isn't signed by a registered Chek enclave." },
  10: { name: "EMismatch", message: "The snapshot was made for different giveaway settings." },
  11: { name: "EWindow", message: "The snapshot was fetched or committed outside its time window." },
  12: { name: "ETooEarly", message: "Too early for this step: wait until the giveaway has closed (48 hours after close for expiry)." },
  13: { name: "EBadProof", message: "That entrant is not the winner for this rank." },
  14: { name: "EPaid", message: "This prize has already been paid." },
  15: { name: "ENothingUnused", message: "There is no unused prize to reclaim." },
  16: { name: "EWrongEnclave", message: "The snapshot was signed by an enclave build registered after this giveaway was created." },
  17: { name: "ENotEligible", message: "This wallet doesn't meet an entry requirement (object, coin, deposit or answer)." },
  18: { name: "EDuplicate", message: "Already entered: this wallet, or the object used to qualify, has an entry." },
  19: { name: "EFull", message: "This giveaway has reached its entrant limit." },
} as const satisfies Record<number, { name: string; message: string }>;

export type MoveErrorCode = keyof typeof MOVE_ERRORS;

export function moveErrorMessage(code: number): string {
  const e = (MOVE_ERRORS as Record<number, { name: string; message: string }>)[code];
  return e ? e.message : `The transaction was rejected (code ${code}).`;
}

/** The plain message for a failed transaction's error text, if it carries a chek::campaign abort code. */
export function explainAbort(raw: string): string {
  if (!raw.includes("campaign")) return raw;
  const m = /abort[_ ]code:?\s*(\d+)/i.exec(raw) ?? /MoveAbort\b.*?,\s*(\d+)\s*\)/.exec(raw);
  return m ? moveErrorMessage(Number(m[1])) : raw;
}
