// results.consistency (spec 6.7): arithmetic checks on reported results. Informational only.
import type { CoaRecord, Quantity } from "./schemas.ts";

interface Dec {
  n: bigint;
  scale: number;
}

function dec(s: string): Dec {
  const neg = s.startsWith("-");
  const [int, frac = ""] = (neg ? s.slice(1) : s).split(".");
  const n = BigInt(`${int}${frac}`);
  return { n: neg ? -n : n, scale: frac.length };
}

const pow10 = (k: number): bigint => 10n ** BigInt(k);
const at = (d: Dec, scale: number): bigint => d.n * pow10(scale - d.scale);
const abs = (x: bigint): bigint => (x < 0n ? -x : x);

/**
 * Whether `total` equals `a + 0.877 * b` within the rounding of each reported value:
 * half a unit in the last place of the total, of `a`, and 0.877 of half a unit of `b`.
 */
export function decarboxylatedTotalMatches(total: string, a: string, b: string): boolean {
  const t = dec(total);
  const x = dec(a);
  const y = dec(b);
  const s = Math.max(t.scale, x.scale, y.scale) + 4; // working scale, exponents stay >= 0
  const expected = at(x, s) + at(y, s - 3) * 877n;
  const tolerance =
    5n * pow10(s - t.scale - 1) +
    5n * pow10(s - x.scale - 1) +
    877n * 5n * pow10(s - 3 - y.scale - 1);
  return abs(at(t, s) - expected) <= tolerance;
}

function compare(a: string, b: string): number {
  const x = dec(a);
  const y = dec(b);
  const s = Math.max(x.scale, y.scale);
  const d = at(x, s) - at(y, s);
  return d < 0n ? -1 : d > 0n ? 1 : 0;
}

function sameUnit(
  a: Quantity | undefined,
  b: Quantity | undefined,
  c: Quantity | undefined,
): [Quantity, Quantity, Quantity] | undefined {
  if (a === undefined || b === undefined || c === undefined) return undefined;
  return a.unit === b.unit && b.unit === c.unit ? [a, b, c] : undefined;
}

export interface ConsistencyResult {
  /** How many checks had the values they need. */
  ran: number;
  issues: string[];
}

export function checkResultsConsistency(record: CoaRecord): ConsistencyResult {
  const issues: string[] = [];
  let ran = 0;
  const s = record.results.summary;
  const totals: [string, Quantity | undefined, Quantity | undefined, Quantity | undefined][] = [
    ["totalDelta9Thc", s?.totalDelta9Thc, s?.delta9Thc, s?.thca],
    ["totalCbd", s?.totalCbd, s?.cbd, s?.cbda],
  ];
  for (const [name, total, a, b] of totals) {
    const q = sameUnit(total, a, b);
    if (q === undefined) continue;
    ran++;
    const [t, x, y] = q;
    if (!decarboxylatedTotalMatches(t.value, x.value, y.value)) {
      issues.push(`${name} ${t.value} is not ${x.value} + 0.877 x ${y.value}`);
    }
  }
  for (const panel of record.results.panels) {
    let anyAnalyteFails = false;
    for (const a of panel.analytes ?? []) {
      if (a.status === "fail") anyAnalyteFails = true;
      if (a.limit === undefined || a.status === undefined || a.unit !== a.limit.unit) continue;
      let expected: "pass" | "fail" | undefined;
      if (a.qualifier === "eq" && a.value !== undefined) {
        expected = compare(a.value, a.limit.value) > 0 ? "fail" : "pass";
      } else if (a.qualifier === "gt" && a.value !== undefined) {
        expected = compare(a.value, a.limit.value) >= 0 ? "fail" : undefined;
      } else if (
        a.qualifier === "nd" ||
        a.qualifier === "lt-loq" ||
        a.qualifier === "not-detected"
      ) {
        expected = "pass";
      }
      if (expected === undefined) continue;
      ran++;
      if (a.status !== expected) {
        issues.push(
          `${panel.code}: ${a.name} is marked ${a.status} but its value and limit say ${expected}`,
        );
      }
    }
    if (panel.analytes !== undefined) {
      ran++;
      if (anyAnalyteFails && panel.status !== "fail") {
        issues.push(`${panel.code}: an analyte fails but the panel is marked ${panel.status}`);
      }
    }
  }
  ran++;
  if (record.results.panels.some((p) => p.status === "fail") && record.report.result !== "fail") {
    issues.push(`a panel fails but the report result is ${record.report.result}`);
  }
  return { ran, issues };
}
