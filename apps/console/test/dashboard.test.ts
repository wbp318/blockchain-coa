// The dashboard's formatting: wei in ether, rounded to four decimals.
import { describe, expect, test } from "vitest";
import { ether } from "../src/pages/dashboard.tsx";

describe("ether", () => {
  test("to four decimals, rounding half up", () => {
    expect(ether("0")).toBe("0.0000 ETH");
    expect(ether("7000000000000000")).toBe("0.0070 ETH");
    expect(ether("10000000000000000000000")).toBe("10000.0000 ETH");
    expect(ether("123456789012345678")).toBe("0.1235 ETH");
    expect(ether("49999999999999")).toBe("0.0000 ETH");
    expect(ether("50000000000000")).toBe("0.0001 ETH");
    // PostgreSQL numeric may come back with a fraction of a wei.
    expect(ether("1000000000000000000.0")).toBe("1.0000 ETH");
  });
});
