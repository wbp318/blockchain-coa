# SOP-06 Raw-data evidence and the lab agent

| | |
|---|---|
| Lab | [Lab name] |
| Document number | [Lab code]-SOP-06 |
| Version | [1.0] |
| Effective date | [YYYY-MM-DD] |
| Owner | [Data and IT lead] |
| Approved by | [Lab director], [YYYY-MM-DD] |

## Purpose

Fingerprint the raw data and records behind each result when they are made, without sending the files anywhere, so that an auditor can later prove they existed then and have not changed. Link that evidence to the COAs it supports, and keep the data unchanged.

## Scope

`coa-agent` on [the lab's instrument PCs and workstations]; the **Evidence** page of the console; the evidence links on each COA; and the raw data in the folders the agent watches. The lab agent's manual is [apps/agent/README.md](../../../apps/agent/README.md).

## Responsibilities

| Who | Does |
|---|---|
| [Data and IT lead] | Installs and monitors the agent; keeps the installation record |
| Administrator | Creates and revokes the agent's API keys ([SOP-02](SOP-02-user-access.md)) |
| Analysts | Write each run to its own folder and never change it after |
| Publishers | Link the evidence to each COA |
| [QA] | Runs the daily check |

## What `coa-agent notarize` does

- Each folder or file directly inside the watched folder is a run. Each run becomes one evidence leaf: a manifest of every file's path (relative to the watched folder, such as `run-42/data.raw`), size, and SHA-256, with the kind, the instrument's name, the computer, and the time.
- It waits until nothing in a run has changed for the settle time (default 10 minutes).
- It never uploads file contents. Only the manifest leaves the computer.
- It keeps a state file, so an unchanged run is sent once; it holds manifests in a spool while the network is down and sends them later, never twice.
- It does not follow links or junctions, and leaves out `Thumbs.db`, `desktop.ini`, `.DS_Store`, and Office's `~$` lock files.
- With `--sample-ids`, it records the lab sample IDs it finds in a run's file paths, so the evidence is found by sample. The lab gives a regular expression for its own naming: for files named like `L000123_inj1.raw`, `--sample-ids "(L\d{6})_"`. Its first group, or the whole match, is an ID. A run whose paths hold none is sent without IDs, and the agent's log says so; one holding more than 1,000 is sent without IDs too, since the pattern is too broad. Without the option it records none.
- A run that changes after it was notarized is notarized again as a new leaf. The earlier leaf still proves what the run held, so an auditor's re-hash will show the change.

Every 10 minutes the service puts the waiting leaves into one batch and records its root on the chain. From then on each leaf has a proof that its files existed, unchanged, at that time. It does not prove the data were genuine before they were first hashed.

## Procedure

### Installing the agent on a computer

1. Raise a change request ([SOP-01](SOP-01-validation-and-change-control.md)).
2. An administrator creates one API key for this computer, named for it and its instrument, with the scope "Add evidence" (`evidence:write`) only.
3. Copy `coa-agent.exe` to the computer, for example `C:\Program Files\coa-agent\`. Check its SHA-256 against the value supplied with the release. Signing it with the company's certificate is a launch task; until then, Windows warns that its signature is not valid.
4. Save the key in a file only the account that runs the agent can read, for example `C:\ProgramData\coa-agent\agent.key`. Never give the key as a command-line option: other users can see a program's options.
5. Try it: `coa-agent notarize D:\Data\LC-7 --dry-run` prints the manifests it would send and sends nothing. Check it lists the expected runs and files.
6. Set it to start with Windows as a scheduled task, as [apps/agent/README.md](../../../apps/agent/README.md) shows, with `--watch`, `--instrument <name>`, `--api <the lab's API address>`, and `--key-file <path>`. Add `--kind` for data other than raw data (`sequence`, `calibration`, `qc`, `worksheet`, `document`, `other`). Add `--state-dir C:\ProgramData\coa-agent\state` so the state and spool are easy to find. Add `--sample-ids` if the instrument's file or folder names carry the lab sample ID; try it first with `--dry-run`, which prints each manifest with the IDs found.
7. Keep the computer's clock synchronized. The service refuses a leaf dated more than 5 minutes ahead of its own clock.
8. Confirm the first run appears on the **Evidence** page. Record the computer, folder, options, version (`coa-agent --version`), key name, and date in [installation record].

### How runs are written

1. Each run goes to its own folder, or as a single file, directly inside the watched folder.
2. If an instrument pauses longer than the settle time while writing a run, raise `--settle` for that computer, under change control.
3. Never change, rename, move, or delete a run after it has been notarized. Reprocessing writes its output to a new run folder.

### Daily check

1. On the **Evidence** page, each instrument's runs since the last check are listed with their kind, instrument, and time. Their state moves from "Waiting for its batch" to "In a batch, recording" to "Recorded" and "Final". Each batch in the **Batches** table shows the block that recorded it.
2. On each computer, look in the spool's `failed` folder (`notarize-<id>\spool\failed\` under the state folder). A manifest the API refused is moved there with the API's answer in a matching `.error.json` file, and its run is not sent again until it changes.
3. For each refused manifest, or each run missing from the **Evidence** page, record a deviation, fix the cause, and ask the operator how to send the run again.

### Linking evidence to a COA

1. In the COA editor's **Evidence** section, add the leaves behind the results.
2. **Find evidence for sample** (followed by its ID) lists the leaves that name the lab sample: the agent's, when it runs with `--sample-ids`. For a leaf that names none, find the run on the **Evidence** page by its folder, instrument, and time; open it; copy its **Fingerprint**; paste it into **Or link a leaf by its fingerprint**; and choose **Link**.
3. Give each link a label, such as "Potency run, LC-7".
4. Link only leaves that show "Recorded" or "Final", so the evidence is on the chain before the COA. A leaf not yet recorded is a warning: wait for its batch.
5. Link only the lab's own leaves, each once, of the kind the link states. Anything else is an error that blocks approval.

### `coa-agent watch-coas`, if used

The LIMS writes the PDF and a JSON sidecar of the same name to the watched folder. Once both have been still for 30 seconds the agent uploads them as a draft and moves them to `processed\`, or to `failed\` with the reason; fix a refused pair and drop it in again. The key needs "Create and edit COA drafts" (`coa:write`) only. Every draft is then checked, submitted, and approved as in [SOP-04](SOP-04-issuing-a-coa.md).

### Keeping the raw data

1. Keep every notarized run unchanged, at the same path inside the watched folder, for [7 years].
2. To archive, copy the whole watched folder so the paths inside it stay the same, and check the copy against the originals' hashes before deleting anything.
3. An auditor re-hashes the data with `coa-verify audit <package> --files <folder>` ([SOP-07](SOP-07-audit-trail-review-and-audit-packages.md)). A file missing, or changed in size or content, makes the package fail and is named at its run. A file added to a run after it was notarized is reported as not in the evidence.

## Records

| Record | Where | Kept |
|---|---|---|
| Installation record for each computer | [installation record] | Until [7 years] after the agent is removed |
| Daily checks and deviations | [evidence log], [deviation log] | [7 years] |
| Evidence leaves, batches, and proofs | The system and the public chain | Retention period in **Settings > Organization**; the chain keeps the roots for good |
| The raw data | [data storage] | [7 years] |

## References

- ISO/IEC 17025:2017: 7.5 (technical records; amendments traceable, originals retained), 7.11.2 (validation of interfaces and changes), 7.11.3 (data protected against tampering and loss), 8.4 (records).
- [SPEC.md 6.4](../../../SPEC.md#64-evidence-batches), [SPEC.md 9.6](../../../SPEC.md#96-lab-agent), [SPEC.md 9.5](../../../SPEC.md#95-cli-and-audit-package), [SPEC.md 9.2](../../../SPEC.md#92-api) (`POST /evidence`), threat T8 in [SPEC.md 10.1](../../../SPEC.md#101-threat-model); [apps/agent/README.md](../../../apps/agent/README.md).

## Revision history

| Version | Date | Change | Approved by |
|---|---|---|---|
| [1.0] | [YYYY-MM-DD] | First issue, adapted from the Verified COA template | [Lab director] |
