// What the soak test asks the lab to record: an intake and a COA per sample, under the generic
// profile (spec 9.9), each unique to its run and sample number. About three samples share a lot,
// so the batch index fills as it would at a real lab with retests.

const iso = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`;

export function sampleIds(run: string, n: number) {
  const lot = `LOT-${Math.floor(n / 3)}`;
  return {
    labSampleId: `SOAK-${run}-${n}`,
    lot,
    tracking: { scheme: "lot", jurisdiction: "US", id: `SOAK-${run}|${lot}` },
    name: `Soak test sample ${n}`,
  };
}

export function intakeBody(run: string, n: number, nowMs: number) {
  const s = sampleIds(run, n);
  return {
    receivedAt: iso(nowMs - 60_000),
    purpose: "compliance",
    sample: {
      labSampleId: s.labSampleId,
      matrix: "flower",
      name: s.name,
      tracking: s.tracking,
      batch: { number: s.lot },
    },
  };
}

export function coaDraft(run: string, n: number, nowMs: number) {
  const s = sampleIds(run, n);
  return {
    report: {
      number: `R-SOAK-${run}-${n}`,
      issuedAt: iso(nowMs - 1000),
      purpose: "compliance",
      result: "pass",
      approvedBy: [{ name: "Soak Test", title: "Laboratory Director" }],
    },
    lab: { name: "Soak Test Lab", licenses: [{ jurisdiction: "US", number: "SOAK-1" }] },
    sample: {
      labSampleId: s.labSampleId,
      name: s.name,
      matrix: "flower",
      tracking: s.tracking,
    },
    results: { panels: [{ code: "cannabinoids", status: "tested" }] },
  };
}

/**
 * A small PDF unique to the sample, padded to about `kb` kilobytes. Kept small by default: a lab's
 * storage keeps every file for its retention period and cannot delete them early (spec 9.8).
 */
export function pdfBytes(run: string, n: number, kb = 2): Uint8Array {
  const head = `%PDF-1.7\n% Soak test COA ${run} ${n}\n1 0 obj << >> endobj\n`;
  const pad = Math.max(0, kb * 1024 - head.length - 6);
  return new TextEncoder().encode(`${head}%${"x".repeat(Math.max(0, pad - 2))}\n%%EOF\n`);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Buffer.from(d).toString("hex");
}
