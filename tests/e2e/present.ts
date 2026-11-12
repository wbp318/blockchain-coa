// pnpm present: the whole system on this computer, for showing people. A fictional lab on a local
// blockchain, example COAs for every outcome, and a presenter page at /present with their QR codes,
// sample PDFs, and a button that issues a new COA live.
//
//   pnpm present              laptop only: the verifier and presenter page at
//                             http://localhost:8800, the lab console at http://localhost:8801
//   pnpm present --phone      also reachable from any phone, through a temporary public HTTPS
//                             address (a Cloudflare quick tunnel; needs cloudflared installed)
//   pnpm present --policy     state mode in miniature (spec 14.1): a fictional regulator's batch
//                             references, a second lab that tested one lot first, and a second
//                             chain standing in for Ethereum that the lab seals into every minute
//   options: --port <n> (default 8800), --no-open (do not open the browser)
//
// Phones need HTTPS on a real host name: the verifier accepts plain HTTP only for localhost
// (spec 6.5), which is why --phone uses a tunnel rather than the local network.
import { type ChildProcess, spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { startLab } from "./lab.ts";

const { values } = parseArgs({
  options: {
    phone: { type: "boolean", default: false },
    policy: { type: "boolean", default: false },
    port: { type: "string", default: "8800" },
    "no-open": { type: "boolean", default: false },
  },
});
const port = Number(values.port);
const local = `http://localhost:${port}`;
const say = (m: string) => process.stdout.write(`${m}\n`);

/** A Cloudflare quick tunnel to this port; resolves with its public HTTPS address. */
function tunnel(): Promise<{ url: string; proc: ChildProcess }> {
  return new Promise((resolve, reject) => {
    let proc: ChildProcess;
    try {
      proc = spawn("cloudflared", ["tunnel", "--url", local, "--no-autoupdate"], {
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (e) {
      reject(e);
      return;
    }
    const timer = setTimeout(
      () => reject(new Error("cloudflared gave no address within 60 seconds")),
      60_000,
    );
    const look = (chunk: Buffer) => {
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(chunk.toString());
      if (m) {
        clearTimeout(timer);
        resolve({ url: m[0], proc });
      }
    };
    proc.stdout?.on("data", look);
    proc.stderr?.on("data", look);
    proc.on("error", (e) => {
      clearTimeout(timer);
      reject(
        new Error(
          `could not start cloudflared (${e.message}). Install it first:\n` +
            "  Windows: winget install --id Cloudflare.cloudflared\n" +
            "  macOS:   brew install cloudflared\n" +
            "  Linux:   https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/",
        ),
      );
    });
  });
}

let base = local;
let proc: ChildProcess | undefined;
if (values.phone) {
  say("Opening a temporary public HTTPS address (Cloudflare quick tunnel)...");
  ({ url: base, proc } = await tunnel());
  say(`Public address: ${base}`);
}

const lab = await startLab({ port, base, mode: "present", policy: values.policy, log: say });
const stop = () => {
  lab.stop();
  proc?.kill();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

const presenter = `${local}/present`;
say("");
say("Verified COA demo is running.");
say(`  Presenter page: ${presenter}`);
say(`  Verifier:       ${base}/`);
say(`  Lab console:    ${lab.console}/`);
if (lab.login) {
  say(
    `    sign in with organization ${lab.login.organization}, email ${lab.login.email}, password ${lab.login.password}`,
  );
}
if (values.policy) {
  say("");
  say("  State mode: the presenter page has a COA whose batch was tested at two labs, and every");
  say("  COA is sealed into the second chain about a minute after it is recorded.");
}
if (values.phone) {
  say("");
  say(`  Anyone with the address can open the demo while it runs (fictional data only).`);
  say("  Phones: scan the QR codes on the presenter page.");
}
say("");
say("Press Ctrl+C to stop.");

if (!values["no-open"]) {
  const [cmd, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", presenter]]
      : process.platform === "darwin"
        ? ["open", [presenter]]
        : ["xdg-open", [presenter]];
  spawn(cmd as string, args as string[], { stdio: "ignore", detached: true }).unref();
}
