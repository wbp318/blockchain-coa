// Writes docs/spanish-review.md from the verifier's strings (plan P10.5). Run it after changing a
// string: pnpm --filter @vcoa/verifier gen:spanish-review
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderSpanishReview } from "./spanish-review.ts";

const out = fileURLToPath(new URL("../../../docs/spanish-review.md", import.meta.url));
writeFileSync(out, renderSpanishReview());
console.log(`wrote ${out}`);
