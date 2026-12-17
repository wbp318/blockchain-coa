// The Spanish review sheet (plan P10.5): every string a reader sees, English beside Spanish, with
// the questions a fluent speaker should settle. Written to docs/spanish-review.md by
// gen-spanish-review.ts; test/spanish-review.test.ts fails when that file is stale.
import { STRINGS, type Strings } from "../src/strings.ts";

/** Sample arguments for each string that is a function: enough to show every plural form. */
const SAMPLES: Record<string, (t: Strings) => unknown[][]> = {
  warningCount: () => [[1], [3]],
  "history.summary": () => [
    [1, 1],
    [2, 3],
  ],
  "history.counted.superseded": () => [[1], [2]],
  "history.counted.revoked": () => [[1], [2]],
  "history.counted.void": () => [[1], [2]],
  "history.breakdown": (t) => [[[t.history.counted.superseded(1), t.history.counted.revoked(2)]]],
  "history.acrossSummary": () => [
    [1, 1, 1],
    [2, 3, 2],
  ],
  "history.labCounts": () => [
    [1, 1],
    [2, 3],
  ],
  "history.lab": () => [[7]],
  "history.stateNote": () => [["{name}"]],
  "history.partiesAll": () => [["{name}"]],
  "who.licensed": () => [["{regulator}"]],
  "match.acknowledged": () => [["{brand}", "{lot}", "{product}"]],
  "who.notLicensed": () => [["{regulator}"]],
  "who.licensedFailed": () => [["{regulator}"]],
  "who.transparency": () => [["{month}"]],
  "who.notCounted": () => [["{month}"]],
  "who.countedAs": () => [["{month}"]],
  "journey.summary": () => [
    [2, 4],
    [1, 1],
  ],
  "journey.gaps": () => [[["{party}"]], [["{party 1}", "{party 2}"]]],
  "journey.tagsDiffer": () => [[["{tag 1}", "{tag 2}"]]],
  "history.partiesOutsiders": () => [[["{lab}"]], [["{lab 1}", "{lab 2}"]]],
  "history.voidNote": () => [["{date}"]],
  "document.page": () => [[1, 3]],
  "document.truncated": () => [[20, 25]],
};

/** Questions for the reviewer, each naming the strings it is about. Remove one once answered. */
export const QUESTIONS: string[] = [
  "Register: the text addresses the reader as *usted* throughout. Is that right for a consumer checking a product label, or would *tú* read better?",
  "`blockchain` or `cadena de bloques`: the text says *la blockchain* everywhere, on the view that US readers recognize it more readily, though Fundéu recommends *cadena de bloques*. Which should it be?",
  "`results.pass` and `results.fail`: *Aprobado* and *Reprobado*. *Reprobado* may sound like a school grade. Would *No aprobado*, or the lab wording *Cumple* and *No cumple*, be clearer on a certificate of analysis?",
  "`failure.unpublished`: *despublicó* is not a standard verb. *Dejó de publicar este COA* avoids it. (*Retirar* is taken: it translates *withdrawn*, a different verdict.)",
  "`technical.registry`: *Registro* (the registry contract on the blockchain) clashes with *registro* (a record), as in `technical.recordHash`, *Hash del registro*. Is *Contrato de registro* better?",
  "`match.tracking`: *ID de rastreo* for a state's seed-to-sale tracking number. Is *ID de trazabilidad* the more familiar term?",
  "`home.drop`: *Suelte aquí un PDF de COA*. Is *Arrastre aquí el PDF de un COA* more natural for dragging a file onto a page?",
  "`independent.body[1]`: *un punto RPC público* for *a public RPC endpoint*. Would *un endpoint RPC público* or *un punto de acceso RPC público* be clearer to a technical reader?",
  "`results.matrices.vape`: *Vapeador* names the device; the product tested is usually the cartridge or its oil. Is *Vape* or *Cartucho para vapear* better? Likewise `results.matrices.infused-preroll`, *Prerrolado infusionado*.",
  "`history.purpose.2`: is *I+D* understood by US readers, or should it be spelled out as *investigación y desarrollo*?",
];

type Row = { key: string; en: string; es: string };

function walk(key: string, en: unknown, es: unknown, rows: Row[]): void {
  if (typeof en === "string") {
    if (en !== "") rows.push({ key, en, es: es as string });
  } else if (typeof en === "function") {
    const samples = SAMPLES[key];
    if (samples === undefined) throw new Error(`no sample arguments for ${key}`);
    const enArgs = samples(STRINGS.en);
    const esArgs = samples(STRINGS.es);
    enArgs.forEach((args, i) => {
      const shown = args.map((a) => (Array.isArray(a) ? "[…]" : String(a))).join(", ");
      rows.push({
        key: `${key}(${shown})`,
        en: (en as (...a: unknown[]) => string)(...args),
        es: (es as (...a: unknown[]) => string)(...(esArgs[i] as unknown[])),
      });
    });
  } else if (Array.isArray(en)) {
    for (const [i, v] of en.entries()) walk(`${key}[${i}]`, v, (es as unknown[])[i], rows);
  } else if (typeof en === "object" && en !== null) {
    for (const [k, v] of Object.entries(en)) {
      walk(key ? `${key}.${k}` : k, v, (es as Record<string, unknown>)[k], rows);
    }
  }
}

/** Every string a reader sees, English beside Spanish, in the order of strings.ts. */
export function rows(): Row[] {
  const out: Row[] = [];
  walk("", STRINGS.en, STRINGS.es, out);
  return out;
}

/** Safe in a Markdown table cell: no column breaks, nothing read as HTML. */
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function renderSpanishReview(): string {
  const all = rows();
  return [
    "# Spanish review sheet",
    "",
    "Every sentence the public verifier shows a reader, in English and in Spanish, for review by a fluent speaker (plan P10.5). Spec 9.4 requires both languages at launch.",
    "",
    "This file is generated from [apps/verifier/src/strings.ts](../apps/verifier/src/strings.ts) by `pnpm --filter @vcoa/verifier gen:spanish-review`, and the verifier's tests fail when it is out of date. Do not edit it by hand: change the strings, or the questions in [apps/verifier/scripts/spanish-review.ts](../apps/verifier/scripts/spanish-review.ts), and regenerate.",
    "",
    "## For the reviewer",
    "",
    "Who reads this: anyone in the United States holding a cannabis or hemp product who scans the QR code on its package to see whether the lab's certificate of analysis (COA) is genuine, usually on a phone. Most Spanish-speaking readers will be from Mexico or Central America. The text should be plain, short, and exact: a wrong word can make a reader trust a forged COA or distrust a real one.",
    "",
    "Please check each Spanish string for correctness, natural phrasing, and consistent terms, and answer the questions below. Reply with the row number and the corrected text, or a comment; changes are made in the source, not here.",
    "",
    "Notes:",
    "",
    "- *COA* stays in English (the label printed on packages) and takes no plural *-s*: *los COA*.",
    "- Words in braces, such as `{name}` and `{date}`, are filled in when the page is shown. Where a sentence depends on a number, it appears once for each form.",
    "- Product names, lot numbers, and test results are shown as the lab wrote them and are not translated.",
    "- The lab console, used by lab staff, is in English only.",
    "",
    "## Questions",
    "",
    ...QUESTIONS.map((q, i) => `${i + 1}. ${q}`),
    "",
    `## Every string (${all.length})`,
    "",
    "| # | Key | English | Spanish |",
    "|---|---|---|---|",
    ...all.map((r, i) => `| ${i + 1} | \`${r.key}\` | ${cell(r.en)} | ${cell(r.es)} |`),
    "",
  ].join("\n");
}
