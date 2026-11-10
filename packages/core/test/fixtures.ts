// Valid example documents for tests. Each test copies one and changes what it tests.

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export const issuer = {
  chainId: 8453,
  registry: `0x${"11".repeat(20)}`,
  issuerId: 1,
};

export const h = (c: string): string => c.repeat(64);

export function coaRecord() {
  return {
    type: "coa",
    v: 1,
    nonce: "0123456789abcdef0123456789abcdef",
    issuer: { ...issuer },
    coaId: "3N8KQ2T7VWXYZ0123456789ABC",
    report: {
      number: "TX-2026-00123",
      revision: 0,
      issuedAt: "2026-11-09T15:00:00Z",
      purpose: "compliance",
      result: "pass",
      jurisdiction: "US-TX",
      profile: "us-tx-hemp",
      expiresOn: "2027-11-09",
      approvedBy: [{ name: "Dana Ruiz", title: "Laboratory Director" }],
    },
    lab: {
      name: "Example Lab LLC",
      licenses: [{ jurisdiction: "US-TX", number: "DSHS-123" }],
      accreditations: [{ standard: "ISO/IEC 17025:2017", body: "A2LA", certificate: "1234.01" }],
      address: "1 Main St, San Angelo, TX",
    },
    parties: [{ role: "client", name: "Example Hemp Co", license: "HEMP-9" }],
    sample: {
      labSampleId: "S-0001",
      name: "Hemp Gummies 25mg",
      matrix: "edible",
      tracking: { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-42" },
      batch: { number: "LOT-42", size: { value: "5000", unit: "units" } },
      sampleSize: { value: "10", unit: "units" },
      collectedAt: "2026-11-08T14:00:00Z",
      receivedAt: "2026-11-08T16:00:00Z",
      collectedBy: "lab",
      sampler: { name: "J. Smith", id: "SMP-7" },
      intake: { recordHash: h("a") },
      photoSha256: [h("c")],
    },
    file: {
      name: "TX-2026-00123.pdf",
      mediaType: "application/pdf",
      size: 123456,
      sha256: h("b"),
    },
    results: {
      basis: "as-received",
      summary: {
        delta9Thc: { value: "0.21", unit: "%" },
        thca: { value: "0.00", unit: "%" },
        totalDelta9Thc: { value: "0.21", unit: "%" },
      },
      panels: [
        {
          code: "cannabinoids",
          status: "tested",
          method: { technique: "HPLC-DAD", sop: "SOP-CAN-01" },
          analyzedAt: "2026-11-09T10:00:00Z",
          analytes: [
            {
              name: "Delta-9 THC",
              key: "delta_9_thc",
              qualifier: "eq",
              value: "0.21",
              unit: "%",
              uncertainty: "0.02",
              loq: "0.01",
            },
            { name: "THCA", key: "thca", qualifier: "nd", unit: "%", lod: "0.005" },
          ],
        },
        { code: "pesticides", status: "pass" },
      ],
    },
    evidence: [{ leaf: h("d"), kind: "raw-data", label: "HPLC run 2026-11-09" }],
  };
}

/** Only the required members. */
export function minimalCoaRecord() {
  return {
    type: "coa",
    v: 1,
    nonce: "0123456789abcdef0123456789abcdef",
    issuer: { ...issuer },
    coaId: "3N8KQ2T7VWXYZ0123456789ABC",
    report: {
      number: "R-1",
      revision: 0,
      issuedAt: "2026-11-09T15:00:00Z",
      purpose: "rnd",
      result: "none",
      approvedBy: [{ name: "A", title: "B" }],
    },
    lab: { name: "Lab", licenses: [] },
    sample: { labSampleId: "S", name: "N", matrix: "flower" },
    file: { name: "f.pdf", mediaType: "application/pdf", size: 1, sha256: h("b") },
    results: { panels: [{ code: "cannabinoids", status: "tested" }] },
  };
}

export function intakeRecord() {
  return {
    type: "intake",
    v: 1,
    nonce: "fedcba9876543210fedcba9876543210",
    issuer: { ...issuer },
    intakeId: "0ABCDEFGHJKMNPQRSTVWXYZ012",
    receivedAt: "2026-11-08T16:00:00Z",
    purpose: "compliance",
    sample: {
      labSampleId: "S-0001",
      matrix: "edible",
      name: "Hemp Gummies 25mg",
      tracking: { scheme: "lot", jurisdiction: "US-TX", id: "HEMP-9|LOT-42" },
      batch: { number: "LOT-42" },
      sampleSize: { value: "10", unit: "units" },
      collectedAt: "2026-11-08T14:00:00Z",
      collectedBy: "lab",
      containerCount: 2,
      condition: "accepted",
      photoSha256: [h("c")],
      custodyFormSha256: h("e"),
    },
    parties: [{ role: "client", name: "Example Hemp Co" }],
    requestedPanels: ["cannabinoids", "pesticides"],
  };
}

export function evidenceLeaf() {
  return {
    type: "evidence",
    v: 1,
    nonce: "00112233445566778899aabbccddeeff",
    issuer: { ...issuer },
    kind: "raw-data",
    createdAt: "2026-11-09T11:00:00Z",
    source: { instrument: "HPLC-1", host: "lab-pc-3", software: "ChemStation" },
    labSampleIds: ["S-0001"],
    manifest: [
      { path: "run1/data.ch", size: 2048, sha256: h("1") },
      { path: "run1/report.txt", size: 0, sha256: h("2") },
    ],
  };
}

export const vrfPublicKey = "8".repeat(96);
export const sigma = "9".repeat(192);

export function issuerMetadata() {
  return {
    type: "issuer",
    v: 1,
    name: "Example Lab LLC",
    displayName: "Example Lab",
    domain: "examplelab.com",
    verifyBaseUrl: "https://verify.examplelab.com",
    licenses: [{ jurisdiction: "US-TX", authority: "Texas DSHS", number: "DSHS-123" }],
    accreditations: [
      {
        standard: "ISO/IEC 17025:2017",
        body: "A2LA",
        certificate: "1234.01",
        lookupUrl: "https://example.org/cert/1234.01",
      },
    ],
    registries: [
      { chainId: 8453, address: issuer.registry, issuerId: 1, role: "records", fromBlock: 100 },
      { chainId: 1, address: `0x${"22".repeat(20)}`, issuerId: 7, role: "seal", fromBlock: 50 },
    ],
    vrfKeys: [
      {
        id: "k1",
        alg: "bls12381-basic-v1",
        publicKey: vrfPublicKey,
        status: "active",
        validFrom: "2026-11-01T00:00:00Z",
      },
    ],
    disclosure: { batchHistory: "count-status" },
    contact: { email: "qa@examplelab.com" },
    updatedAt: "2026-11-01T00:00:00Z",
  };
}

export function sealDocument() {
  return {
    type: "seal",
    v: 1,
    issuer: { ...issuer },
    fromBlock: 100,
    toBlock: 200,
    count: 3,
    root: h("f"),
    prev: h("e"),
  };
}

export function sealProof() {
  return {
    seal: sealDocument(),
    log: {
      blockNumber: 150,
      blockTimestamp: 1794227696,
      logIndex: 2,
      topics: [h("3"), h("4"), h("5"), h("6")],
      data: "00ff",
    },
    index: 1,
    path: [h("7"), h("8")],
    anchor: {
      chainId: 1,
      registry: `0x${"22".repeat(20)}`,
      issuerId: 7,
      txHash: `0x${h("9")}`,
    },
  };
}

export function revocationNotice() {
  return {
    type: "revocation",
    v: 1,
    nonce: "ffeeddccbbaa99887766554433221100",
    issuer: { ...issuer },
    recordHash: h("a"),
    reasonCode: 1,
    reason: "Issued against the wrong sample.",
    date: "2026-11-10",
  };
}

export function coaBundle() {
  return {
    type: "coa-bundle",
    v: 1,
    record: coaRecord(),
    recordHash: h("a"),
    anchor: {
      chainId: 8453,
      registry: issuer.registry,
      issuerId: 1,
      txHash: `0x${h("9")}`,
      blockNumber: 150,
      recordedAt: "2026-11-09T15:00:10Z",
    },
    batch: { proofs: [{ authority: { ...issuer }, keyId: "k1", sigma }] },
    seals: [sealProof()],
    issuerMetadata: issuerMetadata(),
  };
}

export function evidenceProof() {
  return {
    leaf: evidenceLeaf(),
    leafHash: h("1"),
    root: h("2"),
    index: 0,
    size: 2,
    path: [h("3")],
  };
}
