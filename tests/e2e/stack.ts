// The whole local stack for the browser tests (lab.ts in "test" mode), two labs:
//   - E2E_PORT (verifier) and the next port (console): one COA for each verdict, their ids at
//     /__e2e/scenarios;
//   - E2E_PORT + 20 and + 21: an empty organization as the operator leaves it (plan P6.10).
// The empty lab starts first and builds the apps, so the main lab's /__e2e/ready means both are up.
// Run with: node --conditions=source stack.ts
import { startLab } from "./lab.ts";

const port = Number(process.env["E2E_PORT"] ?? 18800);
const empty = await startLab({
  port: port + 20,
  base: `http://localhost:${port + 20}`,
  mode: "test",
  empty: true,
});
const lab = await startLab({
  port,
  base: `http://localhost:${port}`,
  mode: "test",
  build: false,
});
for (const sig of ["SIGINT", "SIGTERM", "exit"] as const) {
  process.on(sig, () => {
    lab.stop();
    empty.stop();
  });
}
console.log(`e2e stack ready at ${lab.base}; an empty lab at ${empty.base}`);
