// coa-agent (spec 9.6; plan P9.3): the bridge from a lab's instruments and LIMS to the service.
export const AGENT_PACKAGE = "@vcoa/agent";
export { AgentApi, ApiError, type Failure } from "./api.ts";
export { type Io, main, USAGE } from "./cli.ts";
export { ignored, sha256File, walk } from "./files.ts";
export { type Log, lineLog } from "./log.ts";
export { type LeafBody, type ManifestEntry, Notarizer, type PassResult } from "./notarize.ts";
export { textPdf } from "./qualify/pdf.ts";
export {
  type QualificationReport,
  type QualifyIo,
  type QualifyOptions,
  qualify,
  STEPS,
  type StepInfo,
  type StepResult,
} from "./qualify/qualify.ts";
export { reportMarkdown } from "./qualify/report.ts";
export { StaffSession } from "./qualify/session.ts";
export { AGENT_VERSION } from "./version.ts";
export { CoaWatcher, readSidecar } from "./watch-coas.ts";
