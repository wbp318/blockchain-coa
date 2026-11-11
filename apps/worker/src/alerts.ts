// Alerts (spec 9.3, 9.7): rows the console shows and the operator is told about. A standing
// condition carries a dedupe key, so it is one row however often it is seen.
import { alerts, type Tx } from "@vcoa/db";

export type Severity = "info" | "warning" | "critical";

export interface AlertInput {
  kind: string;
  severity: Severity;
  message: string;
  data?: Record<string, unknown>;
  dedupeKey?: string;
}

/** Record an alert; false when one with the same dedupe key already exists. */
export async function raiseAlert(
  tx: Tx,
  orgId: string,
  a: AlertInput,
  now: Date,
): Promise<boolean> {
  const rows = await tx
    .insert(alerts)
    .values({
      orgId,
      kind: a.kind,
      severity: a.severity,
      message: a.message,
      data: a.data ?? {},
      dedupeKey: a.dedupeKey ?? null,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: alerts.id });
  return rows.length > 0;
}
