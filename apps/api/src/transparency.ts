// Transparency reports (spec 14.3): a month's report, built from the COAs this lab has recorded on
// the chain in that month. A COA counts by the block time its record was recorded at, not by when
// it was approved, so the leaves are exactly the COA records the chain shows for the month, which is
// what an auditor compares them with (`auditTransparency` in the core).
import {
  type CoaRecord,
  KIND,
  outcomeFlags,
  periodBounds,
  sortLeaves,
  type TransparencyLeaf,
  type TransparencyReport,
  transparencyRoot,
} from "@vcoa/core";
import { chainRecords, coas, statementDocs, type Tx } from "@vcoa/db";
import { and, desc, eq, gte, isNotNull, lt, notInArray } from "drizzle-orm";
import { Problem } from "./http.ts";

/** Every COA the chain shows this organization recorded in the month, as leaves. */
export async function leavesForPeriod(tx: Tx, period: string): Promise<TransparencyLeaf[]> {
  const bounds = periodBounds(period);
  if (bounds === undefined) throw new Problem(400, "Bad request", "a period is YYYY-MM");
  const rows = await tx
    .select({ recordHash: chainRecords.recordHash, record: coas.record })
    .from(chainRecords)
    .innerJoin(coas, eq(coas.recordHash, chainRecords.recordHash))
    .where(
      and(
        eq(chainRecords.kind, KIND.Coa),
        gte(chainRecords.recordedAt, new Date(bounds.from * 1000)),
        lt(chainRecords.recordedAt, new Date(bounds.to * 1000)),
      ),
    );
  return rows.map((r) => ({
    recordHash: r.recordHash,
    flags: outcomeFlags(r.record as CoaRecord),
  }));
}

/**
 * COAs approved before the month ended that the chain has not confirmed yet: any of them might be
 * recorded in the month, so a report made now could leave one out.
 */
export async function pendingCoas(tx: Tx, period: string): Promise<number> {
  const bounds = periodBounds(period);
  if (bounds === undefined) return 0;
  const confirmed = tx
    .select({ h: chainRecords.recordHash })
    .from(chainRecords)
    .where(eq(chainRecords.kind, KIND.Coa));
  const rows = await tx
    .select({ h: coas.recordHash })
    .from(coas)
    .where(
      and(
        isNotNull(coas.recordHash),
        lt(coas.approvedAt, new Date(bounds.to * 1000)),
        notInArray(coas.recordHash, confirmed),
      ),
    );
  return rows.length;
}

/**
 * The report for a month as it is served: the document (once its Statement is on-chain, and while it
 * is the one in force) and the leaves it commits to, rebuilt from the chain records. A report whose
 * leaves no longer rebuild its root is not served: something changed that a report must not let.
 */
export async function servedReport(
  tx: Tx,
  period: string,
): Promise<{ doc: TransparencyReport; leaves: TransparencyLeaf[] } | undefined> {
  const [row] = await tx
    .select({ document: statementDocs.document })
    .from(statementDocs)
    .innerJoin(chainRecords, eq(chainRecords.recordHash, statementDocs.recordHash))
    .where(
      and(
        eq(statementDocs.type, "transparency-report"),
        eq(statementDocs.subject, period),
        eq(statementDocs.state, "active"),
      ),
    )
    .orderBy(desc(statementDocs.createdAt))
    .limit(1);
  if (row === undefined) return undefined;
  const doc = row.document as TransparencyReport;
  const leaves = sortLeaves(await leavesForPeriod(tx, period));
  if (leaves.length !== doc.commitment.leaves || transparencyRoot(leaves) !== doc.commitment.root) {
    throw new Problem(
      503,
      "Report unavailable",
      "the COAs recorded for this month no longer match its report",
    );
  }
  return { doc, leaves };
}
