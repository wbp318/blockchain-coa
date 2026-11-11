// The new-intake form: what the profile fills in, the body sent, and the profile's findings.
import {
  generateId26,
  generateNonce,
  getProfile,
  IntakeRecordSchema,
  validateDocument,
} from "@vcoa/core";
import { describe, expect, test } from "vitest";
import { blankIntake, intakeBody, intakeProblems } from "../src/intake-form.ts";
import { localNow, toTimestamp } from "../src/labels.ts";

const texas = getProfile("us-tx-hemp");
const generic = getProfile("generic");

describe("the new-intake form", () => {
  test("the profile fills in the tracking scheme and jurisdiction", () => {
    expect(blankIntake(texas, "2026-11-11T09:30")).toMatchObject({
      scheme: "lot",
      jurisdiction: "US-TX",
      purpose: "compliance",
      receivedAt: "2026-11-11T09:30",
    });
    expect(blankIntake(generic, "")).toMatchObject({ scheme: "", jurisdiction: "" });
  });

  test("the body holds what was entered and nothing empty, and is a valid record", () => {
    const f = {
      ...blankIntake(texas, "2026-11-11T09:30"),
      labSampleId: " S-0042 ",
      name: "Hemp Gummies 25mg",
      matrix: "edible" as const,
      trackingId: "hemp-9|lot-42",
      batchNumber: "LOT-42",
      containerCount: "3",
      condition: "accepted" as const,
      clientName: "Acme Hemp LLC",
      clientLicense: "HEMP-9",
      panels: ["cannabinoids" as const, "pesticides" as const],
    };
    const body = intakeBody(f);
    expect(body).toEqual({
      purpose: "compliance",
      receivedAt: toTimestamp("2026-11-11T09:30"),
      sample: {
        labSampleId: "S-0042",
        name: "Hemp Gummies 25mg",
        matrix: "edible",
        tracking: { scheme: "lot", jurisdiction: "US-TX", id: "hemp-9|lot-42" },
        batch: { number: "LOT-42" },
        containerCount: 3,
        condition: "accepted",
      },
      parties: [{ role: "client", name: "Acme Hemp LLC", license: "HEMP-9" }],
      requestedPanels: ["cannabinoids", "pesticides"],
    });
    // With the envelope the service adds, it is a valid intake record (spec 6.2.2).
    const record = {
      ...body,
      type: "intake",
      v: 1,
      nonce: generateNonce(),
      issuer: { chainId: 8453, registry: `0x${"11".repeat(20)}`, issuerId: 1 },
      intakeId: generateId26(),
    };
    expect(validateDocument(IntakeRecordSchema, record).ok).toBe(true);
  });

  test("no tracking scheme, no tracking key; the jurisdiction is upper-cased", () => {
    const f = { ...blankIntake(generic, ""), labSampleId: "S-1", matrix: "flower" as const };
    expect(intakeBody(f)).toEqual({
      purpose: "compliance",
      sample: { labSampleId: "S-1", matrix: "flower" },
    });
    const withKey = { ...f, scheme: "metrc" as const, jurisdiction: "us-co", trackingId: "1A4" };
    expect((intakeBody(withKey)["sample"] as { tracking: unknown }).tracking).toEqual({
      scheme: "metrc",
      jurisdiction: "US-CO",
      id: "1A4",
    });
  });

  test("the profile's findings, by field", () => {
    const f = { ...blankIntake(texas, ""), labSampleId: "S-1", matrix: "flower" as const };
    // A lot id is <producer>|<lot number>.
    expect(intakeProblems(texas, { ...f, trackingId: "LOT-42" }).get("trackingId")).toMatch(
      /^A lot id is/,
    );
    expect(intakeProblems(texas, { ...f, trackingId: "HEMP-9|LOT-42" }).size).toBe(0);
    // Texas requires a tracking key; the generic profile does not.
    expect(intakeProblems(texas, { ...f, scheme: "" }).get("trackingId")).toBeDefined();
    expect(intakeProblems(generic, { ...f, scheme: "" }).size).toBe(0);
  });

  test("times: a datetime-local value to a protocol timestamp, and back for now", () => {
    expect(toTimestamp("")).toBeUndefined();
    expect(toTimestamp("2026-11-11T09:30")).toMatch(/^2026-11-1[01]T\d{2}:30:00Z$/);
    const now = new Date("2026-11-11T15:04:05Z");
    expect(toTimestamp(localNow(now))).toBe("2026-11-11T15:04:00Z");
  });
});
