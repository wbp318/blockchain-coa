# Spanish review sheet

Every sentence the public verifier shows a reader, in English and in Spanish, for review by a fluent speaker (plan P10.5). Spec 9.4 requires both languages at launch.

This file is generated from [apps/verifier/src/strings.ts](../apps/verifier/src/strings.ts) by `pnpm --filter @vcoa/verifier gen:spanish-review`, and the verifier's tests fail when it is out of date. Do not edit it by hand: change the strings, or the questions in [apps/verifier/scripts/spanish-review.ts](../apps/verifier/scripts/spanish-review.ts), and regenerate.

## For the reviewer

Who reads this: anyone in the United States holding a cannabis or hemp product who scans the QR code on its package to see whether the lab's certificate of analysis (COA) is genuine, usually on a phone. Most Spanish-speaking readers will be from Mexico or Central America. The text should be plain, short, and exact: a wrong word can make a reader trust a forged COA or distrust a real one.

Please check each Spanish string for correctness, natural phrasing, and consistent terms, and answer the questions below. Reply with the row number and the corrected text, or a comment; changes are made in the source, not here.

Notes:

- *COA* stays in English (the label printed on packages) and takes no plural *-s*: *los COA*.
- Words in braces, such as `{name}` and `{date}`, are filled in when the page is shown. Where a sentence depends on a number, it appears once for each form.
- Product names, lot numbers, and test results are shown as the lab wrote them and are not translated.
- The lab console, used by lab staff, is in English only.

## Questions

1. Register: the text addresses the reader as *usted* throughout. Is that right for a consumer checking a product label, or would *tú* read better?
2. `blockchain` or `cadena de bloques`: the text says *la blockchain* everywhere, on the view that US readers recognize it more readily, though Fundéu recommends *cadena de bloques*. Which should it be?
3. `results.pass` and `results.fail`: *Aprobado* and *Reprobado*. *Reprobado* may sound like a school grade. Would *No aprobado*, or the lab wording *Cumple* and *No cumple*, be clearer on a certificate of analysis?
4. `failure.unpublished`: *despublicó* is not a standard verb. *Dejó de publicar este COA* avoids it. (*Retirar* is taken: it translates *withdrawn*, a different verdict.)
5. `technical.registry`: *Registro* (the registry contract on the blockchain) clashes with *registro* (a record), as in `technical.recordHash`, *Hash del registro*. Is *Contrato de registro* better?
6. `match.tracking`: *ID de rastreo* for a state's seed-to-sale tracking number. Is *ID de trazabilidad* the more familiar term?
7. `home.drop`: *Suelte aquí un PDF de COA*. Is *Arrastre aquí el PDF de un COA* more natural for dragging a file onto a page?
8. `independent.body[1]`: *un punto RPC público* for *a public RPC endpoint*. Would *un endpoint RPC público* or *un punto de acceso RPC público* be clearer to a technical reader?
9. `results.matrices.vape`: *Vapeador* names the device; the product tested is usually the cartridge or its oil. Is *Vape* or *Cartucho para vapear* better? Likewise `results.matrices.infused-preroll`, *Prerrolado infusionado*.
10. `history.purpose.2`: is *I+D* understood by US readers, or should it be spelled out as *investigación y desarrollo*?

## Every string (196)

| # | Key | English | Spanish |
|---|---|---|---|
| 1 | `appTitle` | Verify a COA | Verificar un COA |
| 2 | `otherLanguage` | Español | English |
| 3 | `skip` | Skip to content | Saltar al contenido |
| 4 | `nav.label` | Main | Principal |
| 5 | `nav.home` | Verify | Verificar |
| 6 | `nav.about` | What this proves | Qué demuestra |
| 7 | `nav.independent` | Check without this site | Verificar sin este sitio |
| 8 | `newTab` | (opens in a new tab) | (se abre en una pestaña nueva) |
| 9 | `home.title` | Is this certificate of analysis genuine? | ¿Es auténtico este certificado de análisis? |
| 10 | `home.intro` | Scan the QR code on the package, or check the COA file here. The file is checked on this device and is never uploaded. | Escanee el código QR del empaque o verifique aquí el archivo del COA. El archivo se revisa en este dispositivo y nunca se sube. |
| 11 | `home.drop` | Drop a COA PDF here | Suelte aquí un PDF de COA |
| 12 | `home.choose` | or choose a file | o elija un archivo |
| 13 | `home.idLabel` | Or enter the COA's ID or verification link | O escriba el ID del COA o su enlace de verificación |
| 14 | `home.idSubmit` | Check | Verificar |
| 15 | `home.badId` | That is not a COA ID or a verification link. | Eso no es un ID de COA ni un enlace de verificación. |
| 16 | `home.bundleHint` | Saved a proof bundle (.json) from a verification page? Drop it here, with the PDF if you have it: it is checked against the blockchain alone, even when the lab's server is down. | ¿Guardó un paquete de prueba (.json) desde una página de verificación? Suéltelo aquí, con el PDF si lo tiene: se verifica solo contra la blockchain, aun cuando el servidor del laboratorio no responda. |
| 17 | `verify.title` | Result of the check | Resultado de la verificación |
| 18 | `verify.checking` | Checking the COA… | Verificando el COA… |
| 19 | `warningCount(1)` | 1 warning. | 1 advertencia. |
| 20 | `warningCount(3)` | 3 warnings. | 3 advertencias. |
| 21 | `verdict.VALID[0]` | Authentic and current | Auténtico y vigente |
| 22 | `verdict.VALID[1]` | This is the COA the lab issued, unchanged, and the lab has not replaced or withdrawn it. | Este es el COA que emitió el laboratorio, sin cambios, y el laboratorio no lo ha reemplazado ni retirado. |
| 23 | `verdict.VALID_SUPERSEDED[0]` | Authentic, but replaced | Auténtico, pero reemplazado |
| 24 | `verdict.VALID_SUPERSEDED[1]` | This is a COA the lab issued, unchanged, but the lab has since issued a corrected one. | Este es un COA que emitió el laboratorio, sin cambios, pero el laboratorio ya emitió uno corregido. |
| 25 | `verdict.REVOKED[0]` | Withdrawn by the lab | Retirado por el laboratorio |
| 26 | `verdict.REVOKED[1]` | The lab issued this COA and has since withdrawn it. | El laboratorio emitió este COA y después lo retiró. |
| 27 | `verdict.PENDING[0]` | Recording in progress | Registro en curso |
| 28 | `verdict.PENDING[1]` | The lab reports this COA is being recorded. It is not verified yet. Check again in a few minutes. | El laboratorio informa que este COA se está registrando. Todavía no está verificado. Vuelva a revisar en unos minutos. |
| 29 | `verdict.INVALID[0]` | Does not match the lab's record | No coincide con el registro del laboratorio |
| 30 | `verdict.INVALID[1]` | Something about this COA does not match what the lab recorded. Do not rely on it. | Algo en este COA no coincide con lo que registró el laboratorio. No confíe en él. |
| 31 | `verdict.NOT_FOUND[0]` | Not on record | No está registrado |
| 32 | `verdict.NOT_FOUND[1]` | No lab has recorded this exact file. A COA that was edited, even slightly, will not be found. | Ningún laboratorio ha registrado este archivo exacto. Un COA editado, aunque sea un poco, no se encontrará. |
| 33 | `verdict.ERROR[0]` | Could not check | No se pudo verificar |
| 34 | `verdict.ERROR[1]` | The check could not be completed, so this COA is neither confirmed nor rejected. | La verificación no se pudo completar, así que este COA no queda ni confirmado ni rechazado. |
| 35 | `stage.resolving` | Finding the lab… | Buscando el laboratorio… |
| 36 | `stage.fetching` | Fetching the record… | Obteniendo el registro… |
| 37 | `stage.hashing` | Reading the file on this device… | Leyendo el archivo en este dispositivo… |
| 38 | `stage.checking` | Checking it against the blockchain… | Comparándolo con la blockchain… |
| 39 | `stage.extended` | Checking batch history and the rest… | Revisando el historial del lote y lo demás… |
| 40 | `failure.notFound` | The lab's server does not know this COA. | El servidor del laboratorio no conoce este COA. |
| 41 | `failure.unpublished` | The lab has unpublished this COA. Its record on the blockchain remains. | El laboratorio despublicó este COA. Su registro en la blockchain se conserva. |
| 42 | `failure.unreachable` | The lab's server could not be reached. | No se pudo conectar con el servidor del laboratorio. |
| 43 | `failure.detailsUnavailable` | The lab's server could not supply this COA's details, so only what the blockchain records is shown. | El servidor del laboratorio no pudo entregar los detalles de este COA, así que solo se muestra lo que registra la blockchain. |
| 44 | `who.title` | Who issued it, and when | Quién lo emitió y cuándo |
| 45 | `who.lab` | Lab | Laboratorio |
| 46 | `who.domain` | Web address | Dirección web |
| 47 | `who.licenses` | Licenses | Licencias |
| 48 | `who.accreditations` | Accreditations | Acreditaciones |
| 49 | `who.lookup` | look up | consultar |
| 50 | `who.issued` | Issued | Emitido |
| 51 | `who.recorded` | Recorded on the blockchain | Registrado en la blockchain |
| 52 | `who.finalPending` | Recorded, waiting for final confirmation (usually under 20 minutes). | Registrado, en espera de confirmación final (normalmente menos de 20 minutos). |
| 53 | `who.sealed` | Sealed into Ethereum | Sellado en Ethereum |
| 54 | `who.sealedNote` | Everything this lab records is sealed into Ethereum's main blockchain each day, so this record can be proven even if the first blockchain is ever lost or changed. | Todo lo que este laboratorio registra se sella cada día en la blockchain principal de Ethereum, así que este registro se puede probar aunque la primera blockchain se pierda o cambie. |
| 55 | `match.title` | Match it to your product | Compárelo con su producto |
| 56 | `match.warning` | Compare these with the label on the product in your hand. A genuine COA attached to the wrong product is the one thing this check cannot catch. | Compare estos datos con la etiqueta del producto que tiene en la mano. Un COA auténtico adjuntado al producto equivocado es lo único que esta verificación no puede detectar. |
| 57 | `match.product` | Product | Producto |
| 58 | `match.batch` | Batch or lot | Lote |
| 59 | `match.tracking` | Tracking ID | ID de rastreo |
| 60 | `match.sampleId` | Lab sample ID | ID de muestra del laboratorio |
| 61 | `match.matrix` | Type | Tipo |
| 62 | `results.title` | Results | Resultados |
| 63 | `results.overall` | Lab's overall result | Resultado general del laboratorio |
| 64 | `results.pass` | Pass | Aprobado |
| 65 | `results.fail` | Fail | Reprobado |
| 66 | `results.none` | No pass or fail applies | No aplica aprobado ni reprobado |
| 67 | `results.tested` | Tested | Analizado |
| 68 | `results.notTested` | Not tested | No analizado |
| 69 | `results.potency` | Potency | Potencia |
| 70 | `results.expires` | Expires | Vence |
| 71 | `results.expired` | This COA has expired. | Este COA está vencido. |
| 72 | `results.revision` | Revision | Revisión |
| 73 | `results.reasonCorrected` | Corrected because | Corregido porque |
| 74 | `results.values.totalThc` | Total THC | THC total |
| 75 | `results.values.totalDelta9Thc` | Total delta-9 THC | THC delta-9 total |
| 76 | `results.values.delta9Thc` | Delta-9 THC | THC delta-9 |
| 77 | `results.values.thca` | THCA | THCA |
| 78 | `results.values.totalCbd` | Total CBD | CBD total |
| 79 | `results.values.cbd` | CBD | CBD |
| 80 | `results.values.cbda` | CBDA | CBDA |
| 81 | `results.values.totalCannabinoids` | Total cannabinoids | Cannabinoides totales |
| 82 | `results.values.totalTerpenes` | Total terpenes | Terpenos totales |
| 83 | `results.panels.cannabinoids` | Cannabinoids | Cannabinoides |
| 84 | `results.panels.terpenes` | Terpenes | Terpenos |
| 85 | `results.panels.pesticides` | Pesticides | Pesticidas |
| 86 | `results.panels.heavy-metals` | Heavy metals | Metales pesados |
| 87 | `results.panels.microbials` | Microbials | Microbiológicos |
| 88 | `results.panels.mycotoxins` | Mycotoxins | Micotoxinas |
| 89 | `results.panels.residual-solvents` | Residual solvents | Solventes residuales |
| 90 | `results.panels.moisture` | Moisture | Humedad |
| 91 | `results.panels.water-activity` | Water activity | Actividad de agua |
| 92 | `results.panels.foreign-material` | Foreign material | Materia extraña |
| 93 | `results.panels.other` | Other | Otro |
| 94 | `results.matrices.flower` | Flower | Flor |
| 95 | `results.matrices.preroll` | Pre-roll | Prerrolado |
| 96 | `results.matrices.infused-preroll` | Infused pre-roll | Prerrolado infusionado |
| 97 | `results.matrices.concentrate` | Concentrate | Concentrado |
| 98 | `results.matrices.vape` | Vape | Vapeador |
| 99 | `results.matrices.edible` | Edible | Comestible |
| 100 | `results.matrices.beverage` | Beverage | Bebida |
| 101 | `results.matrices.tincture` | Tincture | Tintura |
| 102 | `results.matrices.topical` | Topical | Tópico |
| 103 | `results.matrices.capsule` | Capsule | Cápsula |
| 104 | `results.matrices.plant-material` | Plant material | Material vegetal |
| 105 | `results.matrices.other` | Other | Otro |
| 106 | `history.title` | Batch history | Historial del lote |
| 107 | `history.summary(1, 1)` | This lab recorded 1 sample and 1 COA for this batch. | Este laboratorio registró 1 muestra y 1 COA para este lote. |
| 108 | `history.summary(2, 3)` | This lab recorded 2 samples and 3 COAs for this batch. | Este laboratorio registró 2 muestras y 3 COA para este lote. |
| 109 | `history.counted.superseded(1)` | 1 replaced | 1 reemplazado |
| 110 | `history.counted.superseded(2)` | 2 replaced | 2 reemplazados |
| 111 | `history.counted.revoked(1)` | 1 withdrawn | 1 retirado |
| 112 | `history.counted.revoked(2)` | 2 withdrawn | 2 retirados |
| 113 | `history.counted.void(1)` | 1 void | 1 anulado |
| 114 | `history.counted.void(2)` | 2 void | 2 anulados |
| 115 | `history.breakdown([…])` | Of these: 1 replaced, 2 withdrawn. | De estos registros: 1 reemplazado, 2 retirados. |
| 116 | `history.acrossSummary(1, 1, 1)` | Labs recorded 1 sample and 1 COA for this batch, at 1 lab. | Los laboratorios registraron 1 muestra y 1 COA para este lote, en 1 laboratorio. |
| 117 | `history.acrossSummary(2, 3, 2)` | Labs recorded 2 samples and 3 COAs for this batch, at 2 labs. | Los laboratorios registraron 2 muestras y 3 COA para este lote, en 2 laboratorios. |
| 118 | `history.labCounts(1, 1)` | 1 sample, 1 COA | 1 muestra, 1 COA |
| 119 | `history.labCounts(2, 3)` | 2 samples, 3 COAs | 2 muestras, 3 COA |
| 120 | `history.lab(7)` | Lab 7 | Laboratorio 7 |
| 121 | `history.thisLab` | the lab that issued this COA | el laboratorio que emitió este COA |
| 122 | `history.stateNote({name})` | Batch references come from {name}, so every licensed lab's samples and COAs for this batch are counted here. Only the counts and dates are shown, never another lab's results. | Las referencias de lote provienen de {name}, así que aquí se cuentan las muestras y los COA de este lote de todos los laboratorios con licencia. Solo se muestran los conteos y las fechas, nunca los resultados de otro laboratorio. |
| 123 | `history.noTracking` | The lab recorded this COA without a batch tracking ID, so its batch history is not available: this page cannot show how many samples and COAs the lab recorded for the batch. | El laboratorio registró este COA sin un ID de rastreo del lote, así que su historial no está disponible: esta página no puede mostrar cuántas muestras y COA registró el laboratorio para el lote. |
| 124 | `history.proofFailed` | Warning: the lab did not supply a valid batch proof, so this batch's history could not be checked. | Advertencia: el laboratorio no entregó una prueba de lote válida, así que no se pudo verificar el historial de este lote. |
| 125 | `history.lostKey` | The lab has declared one of its batch reference keys lost. A lost key can split a batch's history in two, so this list may not be complete. | El laboratorio declaró perdida una de sus claves de referencia de lotes. Una clave perdida puede dividir en dos el historial de un lote, así que esta lista podría no estar completa. |
| 126 | `history.kind.1` | Sample received | Muestra recibida |
| 127 | `history.kind.2` | COA issued | COA emitido |
| 128 | `history.purpose.1` | compliance | cumplimiento |
| 129 | `history.purpose.2` | R&D | I+D |
| 130 | `history.purpose.3` | retest | reanálisis |
| 131 | `history.purpose.4` | QA | control de calidad |
| 132 | `history.purpose.5` | regulatory | regulatorio |
| 133 | `history.purpose.255` | other purpose | otro propósito |
| 134 | `history.status.superseded` | replaced | reemplazado |
| 135 | `history.status.revoked` | withdrawn | retirado |
| 136 | `history.status.void` | void | anulado |
| 137 | `history.sampleStatus.superseded` | replaced | reemplazada |
| 138 | `history.sampleStatus.revoked` | withdrawn | retirada |
| 139 | `history.sampleStatus.void` | void | anulada |
| 140 | `history.thisOne` | this COA | este COA |
| 141 | `history.voidNote({date})` | Void: the lab declared the key that recorded it invalid from {date}. | Sin validez: el laboratorio declaró inválida desde el {date} la clave con la que se registró. |
| 142 | `document.title` | The document | El documento |
| 143 | `document.view` | View the PDF | Ver el PDF |
| 144 | `document.download` | Download the PDF | Descargar el PDF |
| 145 | `document.loading` | Loading the viewer… | Cargando el visor… |
| 146 | `document.noFile` | The file is not available from the lab's server. | El archivo no está disponible en el servidor del laboratorio. |
| 147 | `document.mismatch` | The file the lab's server sent does not match the record, so it is not shown. | El archivo que envió el servidor del laboratorio no coincide con el registro, así que no se muestra. |
| 148 | `document.unreadable` | This PDF could not be displayed here. Download it to read it. | Este PDF no se pudo mostrar aquí. Descárguelo para leerlo. |
| 149 | `document.imageNote` | The preview shows each page as an image. To read its text with a screen reader, download the PDF. | La vista previa muestra cada página como una imagen. Para leer su texto con un lector de pantalla, descargue el PDF. |
| 150 | `document.page(1, 3)` | Page 1 of 3 | Página 1 de 3 |
| 151 | `document.truncated(20, 25)` | Showing the first 20 of 25 pages. Download the PDF for the rest. | Se muestran las primeras 20 de 25 páginas. Descargue el PDF para ver el resto. |
| 152 | `limits.title` | What this does not prove | Lo que esto no demuestra |
| 153 | `limits.proves` | A verified COA proves | Un COA verificado demuestra |
| 154 | `limits.doesNot` | It does not prove | No demuestra |
| 155 | `limits.pairs[0][0]` | The lab's authorized key recorded this exact file and data | Que la clave autorizada del laboratorio registró este archivo y estos datos exactos |
| 156 | `limits.pairs[0][1]` | That the measurements are accurate | Que las mediciones sean exactas |
| 157 | `limits.pairs[1][0]` | It existed no later than the time it was recorded | Que existía, a más tardar, en el momento en que se registró |
| 158 | `limits.pairs[1][1]` | That the product in your hand came from the tested batch | Que el producto que tiene en la mano provenga del lote analizado |
| 159 | `limits.pairs[2][0]` | It has not been altered since | Que no se ha alterado desde entonces |
| 160 | `limits.pairs[2][1]` | That the sample was representative of the batch | Que la muestra fuera representativa del lote |
| 161 | `limits.pairs[3][0]` | Whether it is current, replaced, or withdrawn, as of now | Si está vigente, reemplazado o retirado, a la fecha de hoy |
| 162 | `limits.pairs[3][1]` | That the lab tested everything it received, only what it recorded | Que el laboratorio haya analizado todo lo que recibió; solo lo que registró |
| 163 | `limits.pairs[4][0]` | How many samples and COAs the lab recorded for the batch | Cuántas muestras y COA registró el laboratorio para el lote |
| 164 | `limits.pairs[4][1]` | Anything about tests done at other labs | Nada sobre análisis hechos en otros laboratorios |
| 165 | `technical.title` | Technical details | Detalles técnicos |
| 166 | `technical.checks` | Checks | Verificaciones |
| 167 | `technical.core` | Core checks (decide the result) | Verificaciones principales (deciden el resultado) |
| 168 | `technical.extended` | Other checks (shown, never hidden) | Otras verificaciones (se muestran, nunca se ocultan) |
| 169 | `technical.recordHash` | Record hash | Hash del registro |
| 170 | `technical.registry` | Registry | Registro |
| 171 | `technical.issuer` | Issuer | Emisor |
| 172 | `technical.transaction` | Transaction | Transacción |
| 173 | `technical.bundle` | Download the proof bundle | Descargar el paquete de pruebas |
| 174 | `technical.cli` | Check it yourself with the command-line verifier: | Verifíquelo usted mismo con el verificador de línea de comandos: |
| 175 | `technical.outcome.pass` | passed | aprobada |
| 176 | `technical.outcome.fail` | failed | fallida |
| 177 | `technical.outcome.warn` | warning | advertencia |
| 178 | `technical.outcome.skip` | skipped | omitida |
| 179 | `warningsTitle` | Warnings | Advertencias |
| 180 | `openCorrected` | Open the corrected COA | Abrir el COA corregido |
| 181 | `about.title` | What a result means | Qué significa un resultado |
| 182 | `about.body[0]` | A testing lab records a fingerprint of each sample when it arrives, and of each certificate of analysis (COA) when it is issued, on a public blockchain. Only fingerprints are recorded: nothing readable. | Un laboratorio de análisis registra en una blockchain pública una huella de cada muestra cuando llega, y de cada certificado de análisis (COA) cuando lo emite. Solo se registran huellas: nada legible. |
| 183 | `about.body[1]` | This page recomputes those fingerprints on your device and compares them with the blockchain. It does not take the lab's word, or this website's, for the answer. | Esta página vuelve a calcular esas huellas en su dispositivo y las compara con la blockchain. No acepta la palabra del laboratorio ni la de este sitio como respuesta. |
| 184 | `independent.title` | Check without this site | Verificar sin este sitio |
| 185 | `independent.body[0]` | Everything this page does, you can do without it. The verifier is open source, and anyone can host an identical copy. | Todo lo que hace esta página se puede hacer sin ella. El verificador es de código abierto y cualquiera puede alojar una copia idéntica. |
| 186 | `independent.body[1]` | With the command-line verifier: coa-verify &lt;the link on the package&gt; --rpc &lt;a public RPC endpoint&gt; --rpc &lt;another&gt; | Con el verificador de línea de comandos: coa-verify &lt;el enlace del empaque&gt; --rpc &lt;un punto RPC público&gt; --rpc &lt;otro&gt; |
| 187 | `independent.body[2]` | Or with the independent Python verifier, which shares no code with this one: python -m pyverify &lt;bundle.json&gt; | O con el verificador independiente en Python, que no comparte código con este: python -m pyverify &lt;bundle.json&gt; |
| 188 | `independent.body[3]` | Both read the blockchain directly and give the same verdicts as this page. | Ambos leen la blockchain directamente y dan los mismos resultados que esta página. |
| 189 | `independent.buildTitle` | Is this page the published code? | ¿Esta página es el código publicado? |
| 190 | `independent.buildBody[0]` | This page is built from open source, and the build is reproducible: the same source always gives the same files. Its build hash is below. Compare it with the hash published with the release; a match means this site serves exactly the published verifier. | Esta página se compila a partir de código abierto, y la compilación es reproducible: el mismo código siempre da los mismos archivos. Su hash de compilación aparece abajo. Compárelo con el hash publicado con la versión; si coinciden, este sitio sirve exactamente el verificador publicado. |
| 191 | `independent.buildBody[1]` | To check it yourself: clone the repository, check out the release, then run pnpm install --frozen-lockfile and pnpm --filter @vcoa/verifier build. The build prints its hash, and dist/build.json lists every file's SHA-256. | Para comprobarlo usted mismo: clone el repositorio, cambie a la versión publicada y ejecute pnpm install --frozen-lockfile y pnpm --filter @vcoa/verifier build. La compilación muestra su hash, y dist/build.json lista el SHA-256 de cada archivo. |
| 192 | `independent.buildHash` | Build hash of this page | Hash de compilación de esta página |
| 193 | `independent.buildUnknown` | This site does not publish its build hash. | Este sitio no publica su hash de compilación. |
| 194 | `notFound.title` | Page not found | Página no encontrada |
| 195 | `notFound.body` | There is no page here. | Aquí no hay ninguna página. |
| 196 | `notFound.home` | Check a COA | Verificar un COA |
