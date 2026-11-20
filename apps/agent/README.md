# @vcoa/agent: coa-agent

The bridge from a lab's instruments and LIMS to its Verified COA service (spec 9.6). One executable for the instrument PC or a lab workstation, with nothing else to install. Proprietary (spec section 12).

- `coa-agent notarize <dir>` hashes each run in an instrument's data folder and submits its manifest (path, size, SHA-256) as an evidence leaf. The files never leave the computer: an auditor later re-hashes them and compares (`coa-verify audit --files`, plan P9.5).
- `coa-agent watch-coas <dir>` uploads each COA PDF dropped in a folder, with its JSON sidecar, as a draft for review and approval in the console.
- `coa-agent qualify` is the qualification run (plan P10.6): it takes a test sample through intake, a COA, a correction, and a withdrawal on the lab's own deployment, checks each on the chain, and writes a dated report for the lab to sign ([docs/validation/qualification.md](../../docs/validation/qualification.md)).

## Build the executable

```powershell
pnpm --filter @vcoa/agent package
```

This writes `apps/agent/dist/exe/coa-agent.exe`: the Node binary running the command, about 90 MB, with the agent inside ([scripts/package.ts](scripts/package.ts)). It prints the file's SHA-256 and checks that the executable starts. CI builds it on every change (the Windows job's `coa-agent-windows` artifact). The version is the release tag it was built from (`git describe`).

Windows will warn that the signature is corrupted: injecting the agent invalidates the signature of the Node binary it was copied from. Signing `coa-agent.exe` with the company's code-signing certificate is a launch task for the owner.

## Set it up on an instrument PC

1. In the console, an administrator creates an API key (Settings, API keys): scope `evidence:write` for `notarize`, `coa:write` for `watch-coas`. One key per computer, so one can be revoked alone.
2. Copy `coa-agent.exe` to the PC, for example to `C:\Program Files\coa-agent\`.
3. Put the key in a file only the account that runs the agent can read, for example `C:\ProgramData\coa-agent\agent.key`. The key is never given as an option: other users of the computer can see a program's options in its process list.
4. Try it once: `coa-agent notarize D:\Data\LC-7 --dry-run` prints the manifests it would send and sends nothing.
5. Start it with Windows, as a scheduled task that runs at startup and restarts if it stops:

```powershell
schtasks /Create /TN "coa-agent LC-7" /SC ONSTART /RU SYSTEM /RL LIMITED /TR `
  "\"C:\Program Files\coa-agent\coa-agent.exe\" notarize D:\Data\LC-7 --watch --instrument LC-7 --api https://api.lab.example --key-file C:\ProgramData\coa-agent\agent.key"
```

`--state-dir` moves its state and spool from the default, `%LOCALAPPDATA%\coa-agent`, which for the SYSTEM account is under `C:\Windows\System32\config\systemprofile`.

## notarize

```
coa-agent notarize <dir> [--watch] [--kind raw-data] [--instrument <name>] [--sample-ids <re>] [--settle 600] [--interval 60] [--dry-run]
```

- **Runs.** Each folder or file directly in `<dir>` is a run, and each run is one evidence leaf, with paths relative to `<dir>` (`run-42/data.raw`).
- **Still first.** A run is notarized once nothing in it has changed for the settle time (10 minutes), and no file changed while it was hashed.
- **Once.** The state file remembers each run's manifest, so it is sent once, and each file's hash by size and modification time, so unchanged data is not hashed again. A run that changes later is notarized again; the earlier leaf still proves what it held.
- **Never lost.** Every manifest is written to the spool before it is sent. While the API cannot be reached it waits there, and goes on a later pass under the same Idempotency-Key, so it is never sent twice. A manifest the API refuses moves to `spool\failed\` with the reason.
- **Samples.** With `--sample-ids <re>`, each match of the regular expression in the run's file paths, its first group if it has one, is a lab sample ID, and the leaf names them (spec 6.4 `labSampleIds`), so the console's **Find evidence for sample** finds it. For files like `L000123_inj1.raw`: `--sample-ids "(L\d{6})_"`. A run with none, or more than 1,000, is sent without IDs, and the log says why. The IDs are in the manifest's leaf, which the service keeps; like the manifest, they never go on the chain.
- **Left out.** Links and junctions are not followed. `Thumbs.db`, `desktop.ini`, `.DS_Store`, and Office's `~$` lock files are ignored.

Without `--watch` it makes one pass and exits, which suits a scheduled task that runs every few minutes.

## watch-coas

```
coa-agent watch-coas <dir> [--once] [--settle 30] [--interval 15]
```

The LIMS writes a PDF and a sidecar of the same name: `R-2026-001.pdf` and `R-2026-001.json`.

```json
{
  "draft": { "report": { "number": "R-2026-001" }, "...": "the draft, as the console's API takes it" },
  "intakeId": "optional: the intake the sample was recorded under",
  "coaId": "optional: an id reserved earlier, already printed on the PDF",
  "stamp": "optional: page or corner, to stamp the QR code on the PDF"
}
```

Once both have been still for 30 seconds the pair is uploaded as a draft and moved to `processed\`, beside the answer (`R-2026-001.result.json`: the COA's id, link, and state). A pair the agent or the API refuses moves to `failed\` with the reason (`R-2026-001.error.json`); fix it and drop it in again. While the API cannot be reached, files stay where they are.

## qualify

Run by a person, not as a service: it signs in as a member of staff with the receiver, publisher, approver, and auditor roles, asks for the password (or reads `COA_QUALIFY_PASSWORD`) and for codes from the authenticator, and needs no API key. The procedure, the steps, and how to read the report are in [docs/validation/qualification.md](../../docs/validation/qualification.md).

```
coa-agent qualify --api https://console.example-lab.com --organization example-lab --email qa@example-lab.com
                  --rpc <endpoint one> --rpc <endpoint two> --verifier-hash <hash from the release notes>
```

It writes `qualification-QUAL-<date>-<time>.md` and `.json` to the current folder, or to `--out`. The checks are `coa-verify`'s own, run in the same process, so the executable carries the CLI.

## Exit codes

0 done (for `qualify`, every step passed); 1 something was refused or failed; 2 a usage error, before anything was sent.

## Tests

`pnpm --filter @vcoa/agent test` runs the agent against the real API in memory: settling, manifests, the spool through an outage and a lost answer, refusals, the COA folder, the command line, and the bundle on its own. The qualification run's parts are tested on their own here; the run itself, against a whole lab on a local chain, in [tests/e2e/qualify.test.ts](../../tests/e2e/qualify.test.ts).
