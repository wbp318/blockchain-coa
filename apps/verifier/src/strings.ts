// English and Spanish (spec 9.4). Spanish is typed against English, so a missing string is a
// type error. Every string a reader sees is here; COA fields are shown as the lab wrote them.
// Plain data, so Node can read it too: scripts/gen-spanish-review.ts writes every pair into
// docs/spanish-review.md for a fluent speaker's review (plan P10.5).
import type { Verdict } from "@vcoa/core";

export type Lang = "en" | "es";

const en = {
  appTitle: "Verify a COA",
  otherLanguage: "Español",
  skip: "Skip to content",
  nav: {
    label: "Main",
    home: "Verify",
    bale: "Check a bale",
    journey: "Follow a bale",
    about: "What this proves",
    independent: "Check without this site",
  },
  newTab: "(opens in a new tab)",
  home: {
    title: "Is this certificate of analysis genuine?",
    intro:
      "Scan the QR code on the package, or check the COA file here. The file is checked on this device and is never uploaded.",
    drop: "Drop a COA PDF here",
    choose: "or choose a file",
    idLabel: "Or enter the COA's ID or verification link",
    idSubmit: "Check",
    badId: "That is not a COA ID or a verification link.",
    bundleHint:
      "Saved a proof bundle (.json) from a verification page? Drop it here, with the PDF if you have it: it is checked against the blockchain alone, even when the lab's server is down.",
  },
  /** The QR landing: its heading for screen readers, and what they hear while it checks. */
  verify: { title: "Result of the check", checking: "Checking the COA…" },
  warningCount: (n: number) => (n === 1 ? "1 warning." : `${n} warnings.`),
  verdict: {
    VALID: [
      "Authentic and current",
      "This is the COA the lab issued, unchanged, and the lab has not replaced or withdrawn it.",
    ],
    VALID_SUPERSEDED: [
      "Authentic, but replaced",
      "This is a COA the lab issued, unchanged, but the lab has since issued a corrected one.",
    ],
    REVOKED: ["Withdrawn by the lab", "The lab issued this COA and has since withdrawn it."],
    PENDING: [
      "Recording in progress",
      "The lab reports this COA is being recorded. It is not verified yet. Check again in a few minutes.",
    ],
    INVALID: [
      "Does not match the lab's record",
      "Something about this COA does not match what the lab recorded. Do not rely on it.",
    ],
    NOT_FOUND: [
      "Not on record",
      "No lab has recorded this exact file. A COA that was edited, even slightly, will not be found.",
    ],
    ERROR: [
      "Could not check",
      "The check could not be completed, so this COA is neither confirmed nor rejected.",
    ],
  } as Record<Verdict, [string, string]>,
  stage: {
    resolving: "Finding the lab…",
    fetching: "Fetching the record…",
    hashing: "Reading the file on this device…",
    checking: "Checking it against the blockchain…",
    extended: "Checking batch history and the rest…",
  },
  failure: {
    notFound: "The lab's server does not know this COA.",
    unpublished: "The lab has unpublished this COA. Its record on the blockchain remains.",
    unreachable: "The lab's server could not be reached.",
    detailsUnavailable:
      "The lab's server could not supply this COA's details, so only what the blockchain records is shown.",
  },
  who: {
    title: "Who issued it, and when",
    lab: "Lab",
    domain: "Web address",
    licenses: "Licenses",
    accreditations: "Accreditations",
    lookup: "look up",
    issued: "Issued",
    recorded: "Recorded on the blockchain",
    finalPending: "Recorded, waiting for final confirmation (usually under 20 minutes).",
    sealed: "Sealed into Ethereum",
    sealedNote:
      "Everything this lab records is sealed into Ethereum's main blockchain each day, so this record can be proven even if the first blockchain is ever lost or changed.",
    transparencyTitle: "Transparency report",
    licensed: (name: string) => `Named in the list of licensed labs kept by ${name}`,
    notLicensed: (name: string) =>
      `Warning: this lab is not named in the list of licensed labs kept by ${name}. Ask why.`,
    licensedFailed: (name: string) =>
      `Warning: the list of licensed labs that was served is not one ${name} recorded, so it was not used.`,
    licensedNote:
      "The regulator's list says who is licensed now, not who was when this COA was issued, and not whether this COA is right.",
    transparency: (period: string) =>
      `Counted in the lab's transparency report for ${period}, as this record says`,
    notCounted: (period: string) =>
      `Warning: the lab's transparency report for ${period} does not count this COA. Ask why.`,
    countedAs: (period: string) =>
      `Warning: the lab's transparency report for ${period} counts this COA as something other than what this record says. Ask why.`,
    transparencyFailed:
      "Warning: the transparency report or proof the lab served is not one it recorded, so it was not used.",
  },
  match: {
    title: "Match it to your product",
    warning:
      "Compare these with the label on the product in your hand. A genuine COA attached to the wrong product is the one thing this check cannot catch.",
    product: "Product",
    batch: "Batch or lot",
    tracking: "Tracking ID",
    sampleId: "Lab sample ID",
    matrix: "Type",
    acknowledged: (brand: string, lot: string, product: string) =>
      `${brand} says, on the blockchain, that this COA is for lot ${lot}, ${product}. Check that your product's label says the same.`,
    ackFailed:
      "Warning: the acknowledgment a brand served for this COA is not one it recorded, so it was not used.",
  },
  results: {
    title: "Results",
    overall: "Lab's overall result",
    pass: "Pass",
    fail: "Fail",
    none: "No pass or fail applies",
    tested: "Tested",
    notTested: "Not tested",
    potency: "Potency",
    expires: "Expires",
    expired: "This COA has expired.",
    revision: "Revision",
    reasonCorrected: "Corrected because",
    /** Summary values, panels, and product types in words; an unknown code shows as itself. */
    values: {
      totalThc: "Total THC",
      totalDelta9Thc: "Total delta-9 THC",
      delta9Thc: "Delta-9 THC",
      thca: "THCA",
      totalCbd: "Total CBD",
      cbd: "CBD",
      cbda: "CBDA",
      totalCannabinoids: "Total cannabinoids",
      totalTerpenes: "Total terpenes",
    } as Record<string, string>,
    panels: {
      cannabinoids: "Cannabinoids",
      terpenes: "Terpenes",
      pesticides: "Pesticides",
      "heavy-metals": "Heavy metals",
      microbials: "Microbials",
      mycotoxins: "Mycotoxins",
      "residual-solvents": "Residual solvents",
      moisture: "Moisture",
      "water-activity": "Water activity",
      "foreign-material": "Foreign material",
      hvi: "Fiber properties (HVI)",
      other: "Other",
    } as Record<string, string>,
    matrices: {
      flower: "Flower",
      preroll: "Pre-roll",
      "infused-preroll": "Infused pre-roll",
      concentrate: "Concentrate",
      vape: "Vape",
      edible: "Edible",
      beverage: "Beverage",
      tincture: "Tincture",
      topical: "Topical",
      capsule: "Capsule",
      "plant-material": "Plant material",
      "cotton-lint": "Cotton lint",
      cottonseed: "Cottonseed",
      other: "Other",
    } as Record<string, string>,
  },
  history: {
    title: "Batch history",
    summary: (samples: number, coas: number) =>
      `This lab recorded ${samples} ${samples === 1 ? "sample" : "samples"} and ${coas} ${coas === 1 ? "COA" : "COAs"} for this batch.`,
    counted: {
      superseded: (n: number) => `${n} replaced`,
      revoked: (n: number) => `${n} withdrawn`,
      void: (n: number) => `${n} void`,
    },
    breakdown: (parts: string[]) => `Of these: ${parts.join(", ")}.`,
    acrossSummary: (samples: number, coas: number, labs: number) =>
      `Labs recorded ${samples} ${samples === 1 ? "sample" : "samples"} and ${coas} ${coas === 1 ? "COA" : "COAs"} for this batch, at ${labs} ${labs === 1 ? "lab" : "labs"}.`,
    labCounts: (samples: number, coas: number) =>
      `${samples} ${samples === 1 ? "sample" : "samples"}, ${coas} ${coas === 1 ? "COA" : "COAs"}`,
    lab: (id: number) => `Lab ${id}`,
    thisLab: "the lab that issued this COA",
    stateNote: (name: string) =>
      `Batch references come from ${name}, so every licensed lab's samples and COAs for this batch are counted here. Only the counts and dates are shown, never another lab's results.`,
    noTracking:
      "The lab recorded this COA without a batch tracking ID, so its batch history is not available: this page cannot show how many samples and COAs the lab recorded for the batch.",
    proofFailed:
      "Warning: the lab did not supply a valid batch proof, so this batch's history could not be checked.",
    lostKey:
      "The lab has declared one of its batch reference keys lost. A lost key can split a batch's history in two, so this list may not be complete.",
    kind: {
      1: "Sample received",
      2: "COA issued",
      4: "List of the lot's parties recorded",
    } as Record<number, string>,
    partiesAll: (name: string) =>
      `Every issuer in this history is named by ${name} as a party of this lot.`,
    partiesOutsiders: (names: string[]) =>
      `Warning: ${names.join(", ")} recorded under this lot but ${names.length === 1 ? "is" : "are"} not named as ${names.length === 1 ? "a party" : "parties"} of it by the lot authority. Ask why.`,
    partiesFailed:
      "Warning: the list of this lot's parties that was served is not one the lot authority recorded, so it was not used.",
    notParty: "not named as a party of this lot",
    purpose: {
      1: "compliance",
      2: "R&D",
      3: "retest",
      4: "QA",
      5: "regulatory",
      255: "other purpose",
    } as Record<number, string>,
    status: {
      active: "",
      superseded: "replaced",
      revoked: "withdrawn",
      void: "void",
      none: "",
    } as Record<string, string>,
    /** The same, for a sample (a received intake), where a language marks it. */
    sampleStatus: {
      active: "",
      superseded: "replaced",
      revoked: "withdrawn",
      void: "void",
      none: "",
    } as Record<string, string>,
    thisOne: "this COA",
    voidNote: (date: string) =>
      `Void: the lab declared the key that recorded it invalid from ${date}.`,
  },
  document: {
    title: "The document",
    view: "View the PDF",
    download: "Download the PDF",
    loading: "Loading the viewer…",
    noFile: "The file is not available from the lab's server.",
    mismatch: "The file the lab's server sent does not match the record, so it is not shown.",
    unreadable: "This PDF could not be displayed here. Download it to read it.",
    imageNote:
      "The preview shows each page as an image. To read its text with a screen reader, download the PDF.",
    page: (n: number, total: number) => `Page ${n} of ${total}`,
    truncated: (shown: number, total: number) =>
      `Showing the first ${shown} of ${total} pages. Download the PDF for the rest.`,
  },
  limits: {
    title: "What this does not prove",
    proves: "A verified COA proves",
    doesNot: "It does not prove",
    pairs: [
      [
        "The lab's authorized key recorded this exact file and data",
        "That the measurements are accurate",
      ],
      [
        "It existed no later than the time it was recorded",
        "That the product in your hand came from the tested batch",
      ],
      ["It has not been altered since", "That the sample was representative of the batch"],
      [
        "Whether it is current, replaced, or withdrawn, as of now",
        "That the lab tested everything it received, only what it recorded",
      ],
      [
        "How many samples and COAs the lab recorded for the batch",
        "Anything about tests done at other labs",
      ],
    ] as [string, string][],
  },
  technical: {
    title: "Technical details",
    checks: "Checks",
    core: "Core checks (decide the result)",
    extended: "Other checks (shown, never hidden)",
    recordHash: "Record hash",
    registry: "Registry",
    issuer: "Issuer",
    transaction: "Transaction",
    bundle: "Download the proof bundle",
    cli: "Check it yourself with the command-line verifier:",
    outcome: { pass: "passed", fail: "failed", warn: "warning", skip: "skipped" } as Record<
      string,
      string
    >,
  },
  warningsTitle: "Warnings",
  openCorrected: "Open the corrected COA",
  about: {
    title: "What a result means",
    body: [
      "A testing lab records a fingerprint of each sample when it arrives, and of each certificate of analysis (COA) when it is issued, on a public blockchain. Only fingerprints are recorded: nothing readable.",
      "This page recomputes those fingerprints on your device and compares them with the blockchain. It does not take the lab's word, or this website's, for the answer.",
    ],
  },
  independent: {
    title: "Check without this site",
    body: [
      "Everything this page does, you can do without it. The verifier is open source, and anyone can host an identical copy.",
      "With the command-line verifier: coa-verify <the link on the package> --rpc <a public RPC endpoint> --rpc <another>",
      "Or with the independent Python verifier, which shares no code with this one: python -m pyverify <bundle.json>",
      "Both read the blockchain directly and give the same verdicts as this page.",
    ],
    buildTitle: "Is this page the published code?",
    buildBody: [
      "This page is built from open source, and the build is reproducible: the same source always gives the same files. Its build hash is below. Compare it with the hash published with the release; a match means this site serves exactly the published verifier.",
      "To check it yourself: clone the repository, check out the release, then run pnpm install --frozen-lockfile and pnpm --filter @vcoa/verifier build. The build prints its hash, and dist/build.json lists every file's SHA-256.",
    ],
    buildHash: "Build hash of this page",
    buildUnknown: "This site does not publish its build hash.",
  },
  /** One bale of a lot: its proof, against the certificate that lists it. */
  bale: {
    title: "Check one bale",
    intro:
      "A certificate can cover every bale of a lot. Drop a bale's proof file here to check that this bale is one the certificate lists, and that the proof leads to a record on the blockchain. The proof is checked on this device.",
    drop: "Drop a bale proof file here",
    choose: "or choose a file",
    fileHint:
      "Have the bale's own file too? Drop it with the proof. It is read on this device and never uploaded, and is compared with what the proof commits to.",
    fileHintLinked:
      "Have the bale's own file? Drop it here. It is read on this device and never uploaded, and is compared with what the proof commits to.",
    bad: "That is not a bale proof file.",
    problems: {
      missing:
        "This lab has no proof for that bale under that certificate. Check the tag's link, or ask the lab.",
      waiting: "The lab has not recorded this bale's proof on the blockchain yet. Try again later.",
      unreachable: "The lab's server could not be reached. Try again later.",
      unreadable: "The lab's server answered with something that is not this bale's proof.",
    },
    checking: "Checking the bale…",
    certificate: "The certificate this bale is listed in",
    verdict: {
      OK: [
        "This bale is covered by the certificate",
        "The certificate is genuine and current, it lists this bale, and the proof leads to a record on the blockchain.",
      ],
      OK_SUPERSEDED: [
        "This bale is covered, but the certificate was replaced",
        "The certificate lists this bale and the proof holds, but the lab has since issued a corrected certificate. Ask for the new one.",
      ],
      NOT_LISTED: [
        "This bale is not covered by the certificate",
        "The proof does not show that the certificate lists this bale. Do not rely on it.",
      ],
      FILE_MISMATCH: [
        "This file is not the one recorded for the bale",
        "The bale is covered by the certificate, but the file you gave is not the file its record commits to. It may have been changed.",
      ],
      CERTIFICATE: [
        "The certificate could not be relied on",
        "A bale is only as good as the certificate that lists it. See the result below.",
      ],
    } as Record<string, [string, string]>,
    factsTitle: "About this bale",
    tag: "Bale tag",
    leaf: "Fingerprint of the bale's record",
    root: "Root recorded on the blockchain",
    file: "The file you gave",
    fileMatches: "matches the bale's record",
    fileDiffers: "does not match the bale's record",
    noFile: "none given",
    limits:
      "This shows that the certificate's issuer recorded this bale, unchanged, when the certificate was issued. It does not show that the bale in your hands is the bale with this tag, or that the values were measured correctly.",
  },
  /** One bale across the parties that handled it. */
  journey: {
    title: "Follow a bale",
    intro:
      "A bale passes through a gin, a classing office, a warehouse and a mill, and each can record it. Drop a journey file here to check the bale at each party: its certificate, and that the certificate lists this bale. Each party is checked on its own server and its own record on the blockchain, on this device.",
    drop: "Drop a bale journey file here",
    choose: "or choose a file",
    caution:
      "The file chooses which parties are checked. Look at who each one is, and whether they are the parties that should be handling this bale.",
    bad: "That is not a bale journey file.",
    checking: "Checking each party…",
    summary: (covered: number, total: number) =>
      `This bale is covered by ${covered} of ${total} ${total === 1 ? "party" : "parties"}`,
    gaps: (names: string[]) =>
      `${names.join(", ")} ${names.length === 1 ? "does" : "do"} not list this bale on ${names.length === 1 ? "its" : "their"} certificate. That is a gap to ask about, not proof the bale was never there.`,
    tagsDiffer: (tags: string[]) =>
      `Warning: these steps are for different bales (${tags.join(", ")}).`,
    party: "Party",
    tag: "Bale tag",
    result: "Result",
    states: {
      covered: "Covered by the party's certificate",
      coveredReplaced: "Covered, but the party has replaced the certificate",
      notListed: "The party's certificate does not list this bale",
      notCovered: "Not covered: the certificate does not list this bale",
      certificate: "The certificate could not be relied on",
      waiting: "Not on the blockchain yet",
      unreachable: "The party's server could not be reached",
      unreadable: "The party's server did not answer with this bale's proof",
    },
    limits:
      "Each result shows that the party recorded the bale, unchanged, when it issued its certificate. It does not show that the bale in your hands is the bale with this tag, or that a party recorded every bale it handled.",
  },
  notFound: { title: "Page not found", body: "There is no page here.", home: "Check a COA" },
};

export type Strings = typeof en;

const es: Strings = {
  appTitle: "Verificar un COA",
  otherLanguage: "English",
  skip: "Saltar al contenido",
  nav: {
    label: "Principal",
    home: "Verificar",
    bale: "Verificar una paca",
    journey: "Seguir una paca",
    about: "Qué demuestra",
    independent: "Verificar sin este sitio",
  },
  newTab: "(se abre en una pestaña nueva)",
  home: {
    title: "¿Es auténtico este certificado de análisis?",
    intro:
      "Escanee el código QR del empaque o verifique aquí el archivo del COA. El archivo se revisa en este dispositivo y nunca se sube.",
    drop: "Suelte aquí un PDF de COA",
    choose: "o elija un archivo",
    idLabel: "O escriba el ID del COA o su enlace de verificación",
    idSubmit: "Verificar",
    badId: "Eso no es un ID de COA ni un enlace de verificación.",
    bundleHint:
      "¿Guardó un paquete de prueba (.json) desde una página de verificación? Suéltelo aquí, con el PDF si lo tiene: se verifica solo contra la blockchain, aun cuando el servidor del laboratorio no responda.",
  },
  verify: { title: "Resultado de la verificación", checking: "Verificando el COA…" },
  warningCount: (n: number) => (n === 1 ? "1 advertencia." : `${n} advertencias.`),
  verdict: {
    VALID: [
      "Auténtico y vigente",
      "Este es el COA que emitió el laboratorio, sin cambios, y el laboratorio no lo ha reemplazado ni retirado.",
    ],
    VALID_SUPERSEDED: [
      "Auténtico, pero reemplazado",
      "Este es un COA que emitió el laboratorio, sin cambios, pero el laboratorio ya emitió uno corregido.",
    ],
    REVOKED: ["Retirado por el laboratorio", "El laboratorio emitió este COA y después lo retiró."],
    PENDING: [
      "Registro en curso",
      "El laboratorio informa que este COA se está registrando. Todavía no está verificado. Vuelva a revisar en unos minutos.",
    ],
    INVALID: [
      "No coincide con el registro del laboratorio",
      "Algo en este COA no coincide con lo que registró el laboratorio. No confíe en él.",
    ],
    NOT_FOUND: [
      "No está registrado",
      "Ningún laboratorio ha registrado este archivo exacto. Un COA editado, aunque sea un poco, no se encontrará.",
    ],
    ERROR: [
      "No se pudo verificar",
      "La verificación no se pudo completar, así que este COA no queda ni confirmado ni rechazado.",
    ],
  },
  stage: {
    resolving: "Buscando el laboratorio…",
    fetching: "Obteniendo el registro…",
    hashing: "Leyendo el archivo en este dispositivo…",
    checking: "Comparándolo con la blockchain…",
    extended: "Revisando el historial del lote y lo demás…",
  },
  failure: {
    notFound: "El servidor del laboratorio no conoce este COA.",
    unpublished: "El laboratorio despublicó este COA. Su registro en la blockchain se conserva.",
    unreachable: "No se pudo conectar con el servidor del laboratorio.",
    detailsUnavailable:
      "El servidor del laboratorio no pudo entregar los detalles de este COA, así que solo se muestra lo que registra la blockchain.",
  },
  who: {
    title: "Quién lo emitió y cuándo",
    lab: "Laboratorio",
    domain: "Dirección web",
    licenses: "Licencias",
    accreditations: "Acreditaciones",
    lookup: "consultar",
    issued: "Emitido",
    recorded: "Registrado en la blockchain",
    finalPending: "Registrado, en espera de confirmación final (normalmente menos de 20 minutos).",
    sealed: "Sellado en Ethereum",
    sealedNote:
      "Todo lo que este laboratorio registra se sella cada día en la blockchain principal de Ethereum, así que este registro se puede probar aunque la primera blockchain se pierda o cambie.",
    transparencyTitle: "Informe de transparencia",
    licensed: (name: string) => `Figura en la lista de laboratorios autorizados de ${name}`,
    notLicensed: (name: string) =>
      `Advertencia: este laboratorio no figura en la lista de laboratorios autorizados de ${name}. Pregunte por qué.`,
    licensedFailed: (name: string) =>
      `Advertencia: la lista de laboratorios autorizados que se recibió no es una que ${name} haya registrado, así que no se usó.`,
    licensedNote:
      "La lista del regulador dice quién está autorizado ahora, no quién lo estaba cuando se emitió este COA, ni si este COA es correcto.",
    transparency: (period: string) =>
      `Contado en el informe de transparencia del laboratorio de ${period}, tal como dice este registro`,
    notCounted: (period: string) =>
      `Advertencia: el informe de transparencia del laboratorio de ${period} no cuenta este COA. Pregunte por qué.`,
    countedAs: (period: string) =>
      `Advertencia: el informe de transparencia del laboratorio de ${period} cuenta este COA como algo distinto de lo que dice este registro. Pregunte por qué.`,
    transparencyFailed:
      "Advertencia: el informe de transparencia o la prueba que entregó el laboratorio no es uno que haya registrado, así que no se usó.",
  },
  match: {
    title: "Compárelo con su producto",
    warning:
      "Compare estos datos con la etiqueta del producto que tiene en la mano. Un COA auténtico adjuntado al producto equivocado es lo único que esta verificación no puede detectar.",
    product: "Producto",
    batch: "Lote",
    tracking: "ID de rastreo",
    sampleId: "ID de muestra del laboratorio",
    matrix: "Tipo",
    acknowledged: (brand: string, lot: string, product: string) =>
      `${brand} dice, en la blockchain, que este COA es del lote ${lot}, ${product}. Compruebe que la etiqueta de su producto diga lo mismo.`,
    ackFailed:
      "Advertencia: la confirmación que una marca entregó para este COA no es una que haya registrado, así que no se usó.",
  },
  results: {
    title: "Resultados",
    overall: "Resultado general del laboratorio",
    pass: "Aprobado",
    fail: "Reprobado",
    none: "No aplica aprobado ni reprobado",
    tested: "Analizado",
    notTested: "No analizado",
    potency: "Potencia",
    expires: "Vence",
    expired: "Este COA está vencido.",
    revision: "Revisión",
    reasonCorrected: "Corregido porque",
    values: {
      totalThc: "THC total",
      totalDelta9Thc: "THC delta-9 total",
      delta9Thc: "THC delta-9",
      thca: "THCA",
      totalCbd: "CBD total",
      cbd: "CBD",
      cbda: "CBDA",
      totalCannabinoids: "Cannabinoides totales",
      totalTerpenes: "Terpenos totales",
    },
    panels: {
      cannabinoids: "Cannabinoides",
      terpenes: "Terpenos",
      pesticides: "Pesticidas",
      "heavy-metals": "Metales pesados",
      microbials: "Microbiológicos",
      mycotoxins: "Micotoxinas",
      "residual-solvents": "Solventes residuales",
      moisture: "Humedad",
      "water-activity": "Actividad de agua",
      "foreign-material": "Materia extraña",
      hvi: "Propiedades de la fibra (HVI)",
      other: "Otro",
    },
    matrices: {
      flower: "Flor",
      preroll: "Prerrolado",
      "infused-preroll": "Prerrolado infusionado",
      concentrate: "Concentrado",
      vape: "Vapeador",
      edible: "Comestible",
      beverage: "Bebida",
      tincture: "Tintura",
      topical: "Tópico",
      capsule: "Cápsula",
      "plant-material": "Material vegetal",
      "cotton-lint": "Fibra de algodón",
      cottonseed: "Semilla de algodón",
      other: "Otro",
    },
  },
  history: {
    title: "Historial del lote",
    summary: (samples: number, coas: number) =>
      `Este laboratorio registró ${samples} ${samples === 1 ? "muestra" : "muestras"} y ${coas} COA para este lote.`,
    counted: {
      superseded: (n: number) => `${n} ${n === 1 ? "reemplazado" : "reemplazados"}`,
      revoked: (n: number) => `${n} ${n === 1 ? "retirado" : "retirados"}`,
      void: (n: number) => `${n} ${n === 1 ? "anulado" : "anulados"}`,
    },
    breakdown: (parts: string[]) => `De estos registros: ${parts.join(", ")}.`,
    acrossSummary: (samples: number, coas: number, labs: number) =>
      `Los laboratorios registraron ${samples} ${samples === 1 ? "muestra" : "muestras"} y ${coas} COA para este lote, en ${labs} ${labs === 1 ? "laboratorio" : "laboratorios"}.`,
    labCounts: (samples: number, coas: number) =>
      `${samples} ${samples === 1 ? "muestra" : "muestras"}, ${coas} COA`,
    lab: (id: number) => `Laboratorio ${id}`,
    thisLab: "el laboratorio que emitió este COA",
    stateNote: (name: string) =>
      `Las referencias de lote provienen de ${name}, así que aquí se cuentan las muestras y los COA de este lote de todos los laboratorios con licencia. Solo se muestran los conteos y las fechas, nunca los resultados de otro laboratorio.`,
    noTracking:
      "El laboratorio registró este COA sin un ID de rastreo del lote, así que su historial no está disponible: esta página no puede mostrar cuántas muestras y COA registró el laboratorio para el lote.",
    proofFailed:
      "Advertencia: el laboratorio no entregó una prueba de lote válida, así que no se pudo verificar el historial de este lote.",
    lostKey:
      "El laboratorio declaró perdida una de sus claves de referencia de lotes. Una clave perdida puede dividir en dos el historial de un lote, así que esta lista podría no estar completa.",
    kind: {
      1: "Muestra recibida",
      2: "COA emitido",
      4: "Lista de las partes del lote registrada",
    },
    partiesAll: (name: string) =>
      `Todos los emisores de este historial figuran en la lista de ${name} como partes de este lote.`,
    partiesOutsiders: (names: string[]) =>
      `Advertencia: ${names.join(", ")} ${names.length === 1 ? "registró" : "registraron"} en este lote pero ${names.length === 1 ? "no figura" : "no figuran"} como ${names.length === 1 ? "parte" : "partes"} del mismo en la lista de la autoridad del lote. Pregunte por qué.`,
    partiesFailed:
      "Advertencia: la lista de las partes de este lote que se recibió no es una que la autoridad del lote haya registrado, así que no se usó.",
    notParty: "no figura como parte de este lote",
    purpose: {
      1: "cumplimiento",
      2: "I+D",
      3: "reanálisis",
      4: "control de calidad",
      5: "regulatorio",
      255: "otro propósito",
    },
    status: {
      active: "",
      superseded: "reemplazado",
      revoked: "retirado",
      void: "anulado",
      none: "",
    },
    sampleStatus: {
      active: "",
      superseded: "reemplazada",
      revoked: "retirada",
      void: "anulada",
      none: "",
    },
    thisOne: "este COA",
    voidNote: (date: string) =>
      `Sin validez: el laboratorio declaró inválida desde el ${date} la clave con la que se registró.`,
  },
  document: {
    title: "El documento",
    view: "Ver el PDF",
    download: "Descargar el PDF",
    loading: "Cargando el visor…",
    noFile: "El archivo no está disponible en el servidor del laboratorio.",
    mismatch:
      "El archivo que envió el servidor del laboratorio no coincide con el registro, así que no se muestra.",
    unreadable: "Este PDF no se pudo mostrar aquí. Descárguelo para leerlo.",
    imageNote:
      "La vista previa muestra cada página como una imagen. Para leer su texto con un lector de pantalla, descargue el PDF.",
    page: (n: number, total: number) => `Página ${n} de ${total}`,
    truncated: (shown: number, total: number) =>
      `Se muestran las primeras ${shown} de ${total} páginas. Descargue el PDF para ver el resto.`,
  },
  limits: {
    title: "Lo que esto no demuestra",
    proves: "Un COA verificado demuestra",
    doesNot: "No demuestra",
    pairs: [
      [
        "Que la clave autorizada del laboratorio registró este archivo y estos datos exactos",
        "Que las mediciones sean exactas",
      ],
      [
        "Que existía, a más tardar, en el momento en que se registró",
        "Que el producto que tiene en la mano provenga del lote analizado",
      ],
      ["Que no se ha alterado desde entonces", "Que la muestra fuera representativa del lote"],
      [
        "Si está vigente, reemplazado o retirado, a la fecha de hoy",
        "Que el laboratorio haya analizado todo lo que recibió; solo lo que registró",
      ],
      [
        "Cuántas muestras y COA registró el laboratorio para el lote",
        "Nada sobre análisis hechos en otros laboratorios",
      ],
    ],
  },
  technical: {
    title: "Detalles técnicos",
    checks: "Verificaciones",
    core: "Verificaciones principales (deciden el resultado)",
    extended: "Otras verificaciones (se muestran, nunca se ocultan)",
    recordHash: "Hash del registro",
    registry: "Registro",
    issuer: "Emisor",
    transaction: "Transacción",
    bundle: "Descargar el paquete de pruebas",
    cli: "Verifíquelo usted mismo con el verificador de línea de comandos:",
    outcome: { pass: "aprobada", fail: "fallida", warn: "advertencia", skip: "omitida" },
  },
  warningsTitle: "Advertencias",
  openCorrected: "Abrir el COA corregido",
  about: {
    title: "Qué significa un resultado",
    body: [
      "Un laboratorio de análisis registra en una blockchain pública una huella de cada muestra cuando llega, y de cada certificado de análisis (COA) cuando lo emite. Solo se registran huellas: nada legible.",
      "Esta página vuelve a calcular esas huellas en su dispositivo y las compara con la blockchain. No acepta la palabra del laboratorio ni la de este sitio como respuesta.",
    ],
  },
  independent: {
    title: "Verificar sin este sitio",
    body: [
      "Todo lo que hace esta página se puede hacer sin ella. El verificador es de código abierto y cualquiera puede alojar una copia idéntica.",
      "Con el verificador de línea de comandos: coa-verify <el enlace del empaque> --rpc <un punto RPC público> --rpc <otro>",
      "O con el verificador independiente en Python, que no comparte código con este: python -m pyverify <bundle.json>",
      "Ambos leen la blockchain directamente y dan los mismos resultados que esta página.",
    ],
    buildTitle: "¿Esta página es el código publicado?",
    buildBody: [
      "Esta página se compila a partir de código abierto, y la compilación es reproducible: el mismo código siempre da los mismos archivos. Su hash de compilación aparece abajo. Compárelo con el hash publicado con la versión; si coinciden, este sitio sirve exactamente el verificador publicado.",
      "Para comprobarlo usted mismo: clone el repositorio, cambie a la versión publicada y ejecute pnpm install --frozen-lockfile y pnpm --filter @vcoa/verifier build. La compilación muestra su hash, y dist/build.json lista el SHA-256 de cada archivo.",
    ],
    buildHash: "Hash de compilación de esta página",
    buildUnknown: "Este sitio no publica su hash de compilación.",
  },
  bale: {
    title: "Verificar una paca",
    intro:
      "Un certificado puede cubrir todas las pacas de un lote. Suelte aquí el archivo de prueba de una paca para comprobar que esa paca figura en el certificado y que la prueba lleva a un registro en la cadena de bloques. La prueba se verifica en este dispositivo.",
    drop: "Suelte aquí un archivo de prueba de paca",
    choose: "o elija un archivo",
    fileHint:
      "¿Tiene también el archivo de la paca? Suéltelo junto con la prueba. Se lee en este dispositivo, nunca se sube, y se compara con lo que la prueba registra.",
    fileHintLinked:
      "¿Tiene el archivo de la paca? Suéltelo aquí. Se lee en este dispositivo, nunca se sube, y se compara con lo que la prueba registra.",
    bad: "Ese no es un archivo de prueba de paca.",
    problems: {
      missing:
        "Este laboratorio no tiene una prueba para esa paca en ese certificado. Revise el enlace de la etiqueta o consulte al laboratorio.",
      waiting:
        "El laboratorio aún no registró la prueba de esta paca en la cadena de bloques. Inténtelo más tarde.",
      unreachable: "No se pudo contactar al servidor del laboratorio. Inténtelo más tarde.",
      unreadable:
        "El servidor del laboratorio respondió con algo que no es la prueba de esta paca.",
    },
    checking: "Verificando la paca…",
    certificate: "El certificado en el que figura esta paca",
    verdict: {
      OK: [
        "Esta paca está cubierta por el certificado",
        "El certificado es auténtico y vigente, incluye esta paca, y la prueba lleva a un registro en la cadena de bloques.",
      ],
      OK_SUPERSEDED: [
        "Esta paca está cubierta, pero el certificado fue reemplazado",
        "El certificado incluye esta paca y la prueba es válida, pero el laboratorio ya emitió un certificado corregido. Pida el nuevo.",
      ],
      NOT_LISTED: [
        "Esta paca no está cubierta por el certificado",
        "La prueba no demuestra que el certificado incluya esta paca. No confíe en ella.",
      ],
      FILE_MISMATCH: [
        "Este archivo no es el registrado para la paca",
        "La paca está cubierta por el certificado, pero el archivo que dio no es el que su registro respalda. Puede haber sido modificado.",
      ],
      CERTIFICATE: [
        "No se puede confiar en el certificado",
        "Una paca vale lo que vale el certificado que la incluye. Vea el resultado más abajo.",
      ],
    },
    factsTitle: "Sobre esta paca",
    tag: "Etiqueta de la paca",
    leaf: "Huella del registro de la paca",
    root: "Raíz registrada en la cadena de bloques",
    file: "El archivo que dio",
    fileMatches: "coincide con el registro de la paca",
    fileDiffers: "no coincide con el registro de la paca",
    noFile: "ninguno",
    limits:
      "Esto demuestra que el emisor del certificado registró esta paca, sin cambios, cuando emitió el certificado. No demuestra que la paca que usted tiene sea la que lleva esta etiqueta, ni que los valores se hayan medido correctamente.",
  },
  journey: {
    title: "Seguir una paca",
    intro:
      "Una paca pasa por una desmotadora, una oficina de clasificación, un almacén y una hilandería, y cada una puede registrarla. Suelte aquí un archivo de recorrido para comprobar la paca en cada parte: su certificado, y que el certificado incluya esta paca. Cada parte se verifica en su propio servidor y en su propio registro en la cadena de bloques, en este dispositivo.",
    drop: "Suelte aquí un archivo de recorrido de paca",
    choose: "o elija un archivo",
    caution:
      "El archivo elige qué partes se verifican. Fíjese en quién es cada una, y si son las partes que deberían manejar esta paca.",
    bad: "Ese no es un archivo de recorrido de paca.",
    checking: "Verificando cada parte…",
    summary: (covered: number, total: number) =>
      `Esta paca está cubierta por ${covered} de ${total} ${total === 1 ? "parte" : "partes"}`,
    gaps: (names: string[]) =>
      `${names.join(", ")} no ${names.length === 1 ? "incluye" : "incluyen"} esta paca en ${names.length === 1 ? "su" : "su"} certificado. Es una brecha por la que preguntar, no una prueba de que la paca nunca estuvo allí.`,
    tagsDiffer: (tags: string[]) =>
      `Advertencia: estos pasos son de pacas distintas (${tags.join(", ")}).`,
    party: "Parte",
    tag: "Etiqueta de la paca",
    result: "Resultado",
    states: {
      covered: "Cubierta por el certificado de la parte",
      coveredReplaced: "Cubierta, pero la parte reemplazó el certificado",
      notListed: "El certificado de la parte no incluye esta paca",
      notCovered: "No cubierta: el certificado no incluye esta paca",
      certificate: "No se puede confiar en el certificado",
      waiting: "Aún no está en la cadena de bloques",
      unreachable: "No se pudo contactar al servidor de la parte",
      unreadable: "El servidor de la parte no respondió con la prueba de esta paca",
    },
    limits:
      "Cada resultado muestra que la parte registró la paca, sin cambios, cuando emitió su certificado. No muestra que la paca que usted tiene sea la de esta etiqueta, ni que una parte haya registrado todas las pacas que manejó.",
  },
  notFound: {
    title: "Página no encontrada",
    body: "Aquí no hay ninguna página.",
    home: "Verificar un COA",
  },
};

export const STRINGS: Record<Lang, Strings> = { en, es };

/** From the URL (?lang=es), else the browser's preference. Nothing is stored. */
export function pickLang(search: string, navigatorLanguages: readonly string[]): Lang {
  const asked = new URLSearchParams(search).get("lang");
  if (asked === "en" || asked === "es") return asked;
  return navigatorLanguages.some((l) => l.toLowerCase().startsWith("es")) ? "es" : "en";
}
