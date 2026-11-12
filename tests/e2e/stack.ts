// The whole local stack for the browser tests (lab.ts in "test" mode), two labs:
//   - E2E_PORT (verifier) and the next port (console): one COA for each verdict, their ids at
//     /__e2e/scenarios;
//   - E2E_PORT + 20 and + 21: an empty organization as the operator leaves it (plan P6.10);
//   - E2E_PORT + 40 and + 41: state mode in miniature (plan P8.10): a regulator's batch
//     references, a second lab, and a seal chain.
// The empty lab starts first and builds the apps, and the main lab last, so its /__e2e/ready
// means all three are up.
// Run with: node --conditions=source stack.ts
import { startLab } from "./lab.ts";

const port = Number(process.env["E2E_PORT"] ?? 18800);
const empty = await startLab({
  port: port + 20,
  base: `http://localhost:${port + 20}`,
  mode: "test",
  empty: true,
});
const policy = await startLab({
  port: port + 40,
  base: `http://localhost:${port + 40}`,
  mode: "test",
  policy: true,
  build: false,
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
    policy.stop();
  });
}
console.log(
  `e2e stack ready at ${lab.base}; an empty lab at ${empty.base}; state mode at ${policy.base}`,
);
