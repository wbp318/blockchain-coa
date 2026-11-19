// The qualification run's steps (plan P10.6): what each checks and the user requirements it gives
// evidence for. docs/validation/qualification.md describes them, and scripts/check-requirements.ts
// checks that docs/validation/requirements.md names the same steps for each requirement.

export interface StepInfo {
  id: string;
  title: string;
  /** What the step does and what must hold for it to pass. */
  checks: string;
  /** The user requirements it gives evidence for (docs/validation/requirements.md). */
  requirements: string[];
}

export const STEPS: readonly StepInfo[] = [
  {
    id: "Q1",
    title: "Sign-in and access",
    checks:
      "Signs in with the password and a second-factor code. The API refuses a request with no session, and one made before the second factor is confirmed; it refuses a change sent without the console's header. The user has the receiver, publisher, approver, and auditor roles.",
    requirements: ["UR-28"],
  },
  {
    id: "Q2",
    title: "The lab's identity",
    checks:
      "Reserves the test COA's link, which names the verification host. coa-verify's issuer check passes: the issuer document on that host is the one whose hash the lab's issuer has on the chain. The deployment's chain, registry, and issuer are those the document names.",
    requirements: ["UR-14"],
  },
  {
    id: "Q3",
    title: "Intake",
    checks:
      "Records a test sample, purpose QA, under a tracking ID used by this run alone, and waits until it is recorded on the chain.",
    requirements: ["UR-01"],
  },
  {
    id: "Q4",
    title: "COA",
    checks:
      "Uploads a PDF that prints the reserved link, with data the lab's profile accepts, naming the intake; submits it; approves it with a fresh second factor; and times it until it is recorded on the chain. Until then the verdict must be PENDING. Over 60 seconds is a warning.",
    requirements: ["UR-02", "UR-08", "UR-17"],
  },
  {
    id: "Q5",
    title: "Verify by link",
    checks:
      "coa-verify on the verification link, reading the chain from the endpoints given, which must agree: VALID, no check failed, and the batch history holds this run's intake and COA.",
    requirements: ["UR-14", "UR-18", "UR-19", "UR-20"],
  },
  {
    id: "Q6",
    title: "Verify a file",
    checks:
      "coa-verify on the PDF alone finds it on the chain and runs every check: VALID. The same PDF with one byte changed is NOT_FOUND.",
    requirements: ["UR-15", "UR-16"],
  },
  {
    id: "Q7",
    title: "The public verifier",
    checks:
      "The verification link opens the verifier with a Content Security Policy that allows no inline script, no-referrer, and noindex, and sets no cookie; its scripts and styles carry Subresource Integrity. Every file of the build is fetched and hashed: each matches the build's manifest, the build hash is recomputed, and it equals the release's published hash when one is given.",
    requirements: ["UR-21", "UR-24"],
  },
  {
    id: "Q8",
    title: "Correction",
    checks:
      "Corrects the COA with a reason (and an authorization where the profile requires one), approves the correction, and waits until it is recorded. The old COA then verifies as VALID_SUPERSEDED and the new one as VALID.",
    requirements: ["UR-10"],
  },
  {
    id: "Q9",
    title: "Withdrawal",
    checks:
      "Withdraws the current test COA with a reason and waits until it verifies as REVOKED. It runs whenever a test COA was approved, even after an earlier step failed, so that none is left current.",
    requirements: ["UR-11"],
  },
  {
    id: "Q10",
    title: "Audit package",
    checks:
      "Builds an audit package for the test sample and checks it with coa-verify audit: VALID.",
    requirements: ["UR-34"],
  },
  {
    id: "Q11",
    title: "Audit trail",
    checks:
      "Reads the audit log since the run began: each action of the run is there, by this user, in order; the service reports the whole hash chain intact; and every entry read is re-hashed here and linked to the one before.",
    requirements: ["UR-32", "UR-33"],
  },
];
