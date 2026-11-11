// The whole local stack for the browser tests (lab.ts in "test" mode): one COA for each verdict,
// their ids at /__e2e/scenarios. Run with: node --conditions=source stack.ts
import { startLab } from "./lab.ts";

const port = Number(process.env["E2E_PORT"] ?? 18800);
const lab = await startLab({ port, base: `http://localhost:${port}`, mode: "test" });
for (const sig of ["SIGINT", "SIGTERM", "exit"] as const) process.on(sig, () => lab.stop());
console.log(`e2e stack ready at ${lab.base}`);
