import { describe, expect, it } from "vitest";
import { Status } from "@chek/core";
import { badgeSvg, badgeText } from "@chek/core";
import { campaign } from "./world.ts";

const SUI = { symbol: "SUI", decimals: 9 };

describe("prize badge", () => {
  it("says what the chain says", () => {
    const open = campaign({ status: Status.OPEN, pool: 90_500_000_000n, k: 3 });
    expect(badgeText(open, open.closesAt - 1, SUI)).toEqual({ prize: "90.5 SUI locked", state: "3 winners · open", tone: "live" });
    expect(badgeText(open, open.closesAt + 1, SUI).state).toBe("3 winners · drawing");
    const paid = campaign({ status: Status.SETTLED, pool: 0n, perWinner: 30_000_000_000n, winners: [4, 1, 9], k: 3 });
    expect(badgeText(paid, 0, SUI)).toEqual({ prize: "90 SUI paid", state: "3 winners · verified", tone: "done" });
    expect(badgeText(campaign({ status: Status.EXPIRED, pool: 0n }), 0, SUI).state).toBe("refunded");
    expect(badgeText(campaign({ status: Status.OPEN, pool: 1_500_000n, k: 1 }), 0, { symbol: "USDC", decimals: 6 }).prize).toBe("1.5 USDC locked");
  });

  it("renders escaped, well-formed SVG", () => {
    const svg = badgeSvg({ prize: "<b>1 SUI</b>", state: "a & b", tone: "live" });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("&lt;b&gt;1 SUI&lt;/b&gt;");
    expect(svg).toContain("a &amp; b");
    expect(svg).not.toContain("<b>");
  });
});
