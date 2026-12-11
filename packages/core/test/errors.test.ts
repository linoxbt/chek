import { describe, expect, it } from "vitest";
import { explainAbort, MOVE_ERRORS, moveErrorMessage } from "../src/index.ts";

describe("Move error map", () => {
  it("covers every chek::campaign abort code, 1 to 19", () => {
    expect(Object.keys(MOVE_ERRORS).map(Number)).toEqual(Array.from({ length: 19 }, (_, i) => i + 1));
  });
  it("explains abort codes in failed-transaction text", () => {
    expect(explainAbort("MoveAbort in 3rd command, abort code: 18, in '0xabc::campaign::enter' (instruction 40)")).toMatch(/Already entered/);
    expect(explainAbort("MoveAbort(MoveLocation { module: ModuleId { address: abc, name: Identifier(\"campaign\") }, function: 9 }, 17)")).toMatch(/entry requirement/);
    expect(explainAbort("InsufficientGas")).toBe("InsufficientGas");
  });
  it("falls back to the code for anything unknown", () => {
    expect(moveErrorMessage(4)).toMatch(/current stage/);
    expect(moveErrorMessage(77)).toMatch(/code 77/);
  });
});
