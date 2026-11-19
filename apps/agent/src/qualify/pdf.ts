// A real one-page PDF, a line of text per entry, with a cross-reference table, so viewers and PDF
// libraries can read it. No dependencies. The qualification run's test COA is one; the browser
// tests' example COAs are others (tests/e2e/pdf.ts).

/**
 * A PDF literal string: backslashes and parentheses escaped, and anything but printable ASCII
 * shown as `?`, which the standard font can draw and the stream's length counts as one byte.
 */
const literal = (s: string) => s.replace(/[^\x20-\x7e]/g, "?").replace(/[\\()]/g, (c) => `\\${c}`);

/** A one-page PDF, the first line as a heading. */
export function textPdf(lines: string[]): Uint8Array {
  const nl = String.fromCharCode(10);
  const text = lines
    .map((l, i) => `BT /F1 ${i === 0 ? 18 : 12} Tf 60 ${740 - i * 26} Td (${literal(l)}) Tj ET`)
    .join(nl);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>${nl}stream${nl}${text}${nl}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = `%PDF-1.4${nl}`;
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj${nl}${o}${nl}endobj${nl}`;
  });
  const xref = out.length;
  out += `xref${nl}0 ${objects.length + 1}${nl}0000000000 65535 f ${nl}`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n ${nl}`;
  out += `trailer${nl}<< /Size ${objects.length + 1} /Root 1 0 R >>${nl}startxref${nl}${xref}${nl}%%EOF${nl}`;
  return new TextEncoder().encode(out);
}
