// The executable's entry point. Ctrl-C (or a service stop) ends a watch after the pass in progress;
// a second Ctrl-C quits at once.
import { main } from "./cli.ts";

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (stop.signal.aborted) process.exit(130);
    stop.abort();
  });
}

main(process.argv.slice(2), {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  env: process.env,
  signal: stop.signal,
}).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    process.stderr.write(`coa-agent: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exitCode = 1;
  },
);
