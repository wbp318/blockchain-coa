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

## Every string (238)

| # | Key | English | Spanish |
|---|---|---|---|
| 1 | `appTitle` | Verify a COA | Verificar un COA |
| 2 | `otherLanguage` | Español | English |
| 3 | `skip` | Skip to content | Saltar al contenido |
| 4 | `nav.label` | Main | Principal |
| 5 | `nav.home` | Verify | Verificar |
| 6 | `nav.bale` | Check a bale | Verificar una paca |
| 7 | `nav.about` | What this proves | Qué demuestra |
| 8 | `nav.independent` | Check without this site | Verificar sin este sitio |
| 9 | `newTab` | (opens in a new tab) | (se abre en una pestaña nueva) |
| 10 | `home.title` | Is this certificate of analysis genuine? | ¿Es auténtico este certificado de análisis? |
| 11 | `home.intro` | Scan the QR code on the package, or check the COA file here. The file is checked on this device and is never uploaded. | Escanee el código QR del empaque o verifique aquí el archivo del COA. El archivo se revisa en este dispositivo y nunca se sube. |
| 12 | `home.drop` | Drop a COA PDF here | Suelte aquí un PDF de COA |
| 13 | `home.choose` | or choose a file | o elija un archivo |
| 14 | `home.idLabel` | Or enter the COA's ID or verification link | O escriba el ID del COA o su enlace de verificación |
| 15 | `home.idSubmit` | Check | Verificar |
| 16 | `home.badId` | That is not a COA ID or a verification link. | Eso no es un ID de COA ni un enlace de verificación. |
| 17 | `home.bundleHint` | Saved a proof bundle (.json) from a verification page? Drop it here, with the PDF if you have it: it is checked against the blockchain alone, even when the lab's server is down. | ¿Guardó un paquete de prueba (.json) desde una página de verificación? Suéltelo aquí, con el PDF si lo tiene: se verifica solo contra la blockchain, aun cuando el servidor del laboratorio no responda. |
| 18 | `verify.title` | Result of the check | Resultado de la verificación |
| 19 | `verify.checking` | Checking the COA… | Verificando el COA… |
| 20 | `warningCount(1)` | 1 warning. | 1 advertencia. |
| 21 | `warningCount(3)` | 3 warnings. | 3 advertencias. |
| 22 | `verdict.VALID[0]` | Authentic and current | Auténtico y vigente |
| 23 | `verdict.VALID[1]` | This is the COA the lab issued, unchanged, and the lab has not replaced or withdrawn it. | Este es el COA que emitió el laboratorio, sin cambios, y el laboratorio no lo ha reemplazado ni retirado. |
| 24 | `verdict.VALID_SUPERSEDED[0]` | Authentic, but replaced | Auténtico, pero reemplazado |
| 25 | `verdict.VALID_SUPERSEDED[1]` | This is a COA the lab issued, unchanged, but the lab has since issued a corrected one. | Este es un COA que emitió el laboratorio, sin cambios, pero el laboratorio ya emitió uno corregido. |
| 26 | `verdict.REVOKED[0]` | Withdrawn by the lab | Retirado por el laboratorio |
| 27 | `verdict.REVOKED[1]` | The lab issued this COA and has since withdrawn it. | El laboratorio emitió este COA y después lo retiró. |
| 28 | `verdict.PENDING[0]` | Recording in progress | Registro en curso |
| 29 | `verdict.PENDING[1]` | The lab reports this COA is being recorded. It is not verified yet. Check again in a few minutes. | El laboratorio informa que este COA se está registrando. Todavía no está verificado. Vuelva a revisar en unos minutos. |
| 30 | `verdict.INVALID[0]` | Does not match the lab's record | No coincide con el registro del laboratorio |
| 31 | `verdict.INVALID[1]` | Something about this COA does not match what the lab recorded. Do not rely on it. | Algo en este COA no coincide con lo que registró el laboratorio. No confíe en él. |
| 32 | `verdict.NOT_FOUND[0]` | Not on record | No está registrado |
| 33 | `verdict.NOT_FOUND[1]` | No lab has recorded this exact file. A COA that was edited, even slightly, will not be found. | Ningún laboratorio ha registrado este archivo exacto. Un COA editado, aunque sea un poco, no se encontrará. |
| 34 | `verdict.ERROR[0]` | Could not check | No se pudo verificar |
| 35 | `verdict.ERROR[1]` | The check could not be completed, so this COA is neither confirmed nor rejected. | La verificación no se pudo completar, así que este COA no queda ni confirmado ni rechazado. |
| 36 | `stage.resolving` | Finding the lab… | Buscando el laboratorio… |
| 37 | `stage.fetching` | Fetching the record… | Obteniendo el registro… |
| 38 | `stage.hashing` | Reading the file on this device… | Leyendo el archivo en este dispositivo… |
| 39 | `stage.checking` | Checking it against the blockchain… | Comparándolo con la blockchain… |
| 40 | `stage.extended` | Checking batch history and the rest… | Revisando el historial del lote y lo demás… |
| 41 | `failure.notFound` | The lab's server does not know this COA. | El servidor del laboratorio no conoce este COA. |
| 42 | `failure.unpublished` | The lab has unpublished this COA. Its record on the blockchain remains. | El laboratorio despublicó este COA. Su registro en la blockchain se conserva. |
| 43 | `failure.unreachable` | The lab's server could not be reached. | No se pudo conectar con el servidor del laboratorio. |
| 44 | `failure.detailsUnavailable` | The lab's server could not supply this COA's details, so only what the blockchain records is shown. | El servidor del laboratorio no pudo entregar los detalles de este COA, así que solo se muestra lo que registra la blockchain. |
| 45 | `who.title` | Who issued it, and when | Quién lo emitió y cuándo |
| 46 | `who.lab` | Lab | Laboratorio |
| 47 | `who.domain` | Web address | Dirección web |
| 48 | `who.licenses` | Licenses | Licencias |
| 49 | `who.accreditations` | Accreditations | Acreditaciones |
| 50 | `who.lookup` | look up | consultar |
| 51 | `who.issued` | Issued | Emitido |
| 52 | `who.recorded` | Recorded on the blockchain | Registrado en la blockchain |
| 53 | `who.finalPending` | Recorded, waiting for final confirmation (usually under 20 minutes). | Registrado, en espera de confirmación final (normalmente menos de 20 minutos). |
| 54 | `who.sealed` | Sealed into Ethereum | Sellado en Ethereum |
| 55 | `who.sealedNote` | Everything this lab records is sealed into Ethereum's main blockchain each day, so this record can be proven even if the first blockchain is ever lost or changed. | Todo lo que este laboratorio registra se sella cada día en la blockchain principal de Ethereum, así que este registro se puede probar aunque la primera blockchain se pierda o cambie. |
| 56 | `match.title` | Match it to your product | Compárelo con su producto |
| 57 | `match.warning` | Compare these with the label on the product in your hand. A genuine COA attached to the wrong product is the one thing this check cannot catch. | Compare estos datos con la etiqueta del producto que tiene en la mano. Un COA auténtico adjuntado al producto equivocado es lo único que esta verificación no puede detectar. |
| 58 | `match.product` | Product | Producto |
| 59 | `match.batch` | Batch or lot | Lote |
| 60 | `match.tracking` | Tracking ID | ID de rastreo |
| 61 | `match.sampleId` | Lab sample ID | ID de muestra del laboratorio |
| 62 | `match.matrix` | Type | Tipo |
| 63 | `results.title` | Results | Resultados |
| 64 | `results.overall` | Lab's overall result | Resultado general del laboratorio |
| 65 | `results.pass` | Pass | Aprobado |
| 66 | `results.fail` | Fail | Reprobado |
| 67 | `results.none` | No pass or fail applies | No aplica aprobado ni reprobado |
| 68 | `results.tested` | Tested | Analizado |
| 69 | `results.notTested` | Not tested | No analizado |
| 70 | `results.potency` | Potency | Potencia |
| 71 | `results.expires` | Expires | Vence |
| 72 | `results.expired` | This COA has expired. | Este COA está vencido. |
| 73 | `results.revision` | Revision | Revisión |
| 74 | `results.reasonCorrected` | Corrected because | Corregido porque |
| 75 | `results.values.totalThc` | Total THC | THC total |
| 76 | `results.values.totalDelta9Thc` | Total delta-9 THC | THC delta-9 total |
| 77 | `results.values.delta9Thc` | Delta-9 THC | THC delta-9 |
| 78 | `results.values.thca` | THCA | THCA |
| 79 | `results.values.totalCbd` | Total CBD | CBD total |
| 80 | `results.values.cbd` | CBD | CBD |
| 81 | `results.values.cbda` | CBDA | CBDA |
| 82 | `results.values.totalCannabinoids` | Total cannabinoids | Cannabinoides totales |
| 83 | `results.values.totalTerpenes` | Total terpenes | Terpenos totales |
| 84 | `results.panels.cannabinoids` | Cannabinoids | Cannabinoides |
| 85 | `results.panels.terpenes` | Terpenes | Terpenos |
| 86 | `results.panels.pesticides` | Pesticides | Pesticidas |
| 87 | `results.panels.heavy-metals` | Heavy metals | Metales pesados |
| 88 | `results.panels.microbials` | Microbials | Microbiológicos |
| 89 | `results.panels.mycotoxins` | Mycotoxins | Micotoxinas |
| 90 | `results.panels.residual-solvents` | Residual solvents | Solventes residuales |
| 91 | `results.panels.moisture` | Moisture | Humedad |
| 92 | `results.panels.water-activity` | Water activity | Actividad de agua |
| 93 | `results.panels.foreign-material` | Foreign material | Materia extraña |
| 94 | `results.panels.hvi` | Fiber properties (HVI) | Propiedades de la fibra (HVI) |
| 95 | `results.panels.other` | Other | Otro |
| 96 | `results.matrices.flower` | Flower | Flor |
| 97 | `results.matrices.preroll` | Pre-roll | Prerrolado |
| 98 | `results.matrices.infused-preroll` | Infused pre-roll | Prerrolado infusionado |
| 99 | `results.matrices.concentrate` | Concentrate | Concentrado |
| 100 | `results.matrices.vape` | Vape | Vapeador |
| 101 | `results.matrices.edible` | Edible | Comestible |
| 102 | `results.matrices.beverage` | Beverage | Bebida |
| 103 | `results.matrices.tincture` | Tincture | Tintura |
| 104 | `results.matrices.topical` | Topical | Tópico |
| 105 | `results.matrices.capsule` | Capsule | Cápsula |
| 106 | `results.matrices.plant-material` | Plant material | Material vegetal |
| 107 | `results.matrices.cotton-lint` | Cotton lint | Fibra de algodón |
| 108 | `results.matrices.cottonseed` | Cottonseed | Semilla de algodón |
| 109 | `results.matrices.other` | Other | Otro |
| 110 | `history.title` | Batch history | Historial del lote |
| 111 | `history.summary(1, 1)` | This lab recorded 1 sample and 1 COA for this batch. | Este laboratorio registró 1 muestra y 1 COA para este lote. |
| 112 | `history.summary(2, 3)` | This lab recorded 2 samples and 3 COAs for this batch. | Este laboratorio registró 2 muestras y 3 COA para este lote. |
| 113 | `history.counted.superseded(1)` | 1 replaced | 1 reemplazado |
| 114 | `history.counted.superseded(2)` | 2 replaced | 2 reemplazados |
| 115 | `history.counted.revoked(1)` | 1 withdrawn | 1 retirado |
| 116 | `history.counted.revoked(2)` | 2 withdrawn | 2 retirados |
| 117 | `history.counted.void(1)` | 1 void | 1 anulado |
| 118 | `history.counted.void(2)` | 2 void | 2 anulados |
| 119 | `history.breakdown([…])` | Of these: 1 replaced, 2 withdrawn. | De estos registros: 1 reemplazado, 2 retirados. |
| 120 | `history.acrossSummary(1, 1, 1)` | Labs recorded 1 sample and 1 COA for this batch, at 1 lab. | Los laboratorios registraron 1 muestra y 1 COA para este lote, en 1 laboratorio. |
| 121 | `history.acrossSummary(2, 3, 2)` | Labs recorded 2 samples and 3 COAs for this batch, at 2 labs. | Los laboratorios registraron 2 muestras y 3 COA para este lote, en 2 laboratorios. |
| 122 | `history.labCounts(1, 1)` | 1 sample, 1 COA | 1 muestra, 1 COA |
| 123 | `history.labCounts(2, 3)` | 2 samples, 3 COAs | 2 muestras, 3 COA |
| 124 | `history.lab(7)` | Lab 7 | Laboratorio 7 |
| 125 | `history.thisLab` | the lab that issued this COA | el laboratorio que emitió este COA |
| 126 | `history.stateNote({name})` | Batch references come from {name}, so every licensed lab's samples and COAs for this batch are counted here. Only the counts and dates are shown, never another lab's results. | Las referencias de lote provienen de {name}, así que aquí se cuentan las muestras y los COA de este lote de todos los laboratorios con licencia. Solo se muestran los conteos y las fechas, nunca los resultados de otro laboratorio. |
| 127 | `history.noTracking` | The lab recorded this COA without a batch tracking ID, so its batch history is not available: this page cannot show how many samples and COAs the lab recorded for the batch. | El laboratorio registró este COA sin un ID de rastreo del lote, así que su historial no está disponible: esta página no puede mostrar cuántas muestras y COA registró el laboratorio para el lote. |
| 128 | `history.proofFailed` | Warning: the lab did not supply a valid batch proof, so this batch's history could not be checked. | Advertencia: el laboratorio no entregó una prueba de lote válida, así que no se pudo verificar el historial de este lote. |
| 129 | `history.lostKey` | The lab has declared one of its batch reference keys lost. A lost key can split a batch's history in two, so this list may not be complete. | El laboratorio declaró perdida una de sus claves de referencia de lotes. Una clave perdida puede dividir en dos el historial de un lote, así que esta lista podría no estar completa. |
| 130 | `history.kind.1` | Sample received | Muestra recibida |
| 131 | `history.kind.2` | COA issued | COA emitido |
| 132 | `history.kind.4` | List of the lot's parties recorded | Lista de las partes del lote registrada |
| 133 | `history.partiesAll({name})` | Every issuer in this history is named by {name} as a party of this lot. | Todos los emisores de este historial figuran en la lista de {name} como partes de este lote. |
| 134 | `history.partiesOutsiders([…])` | Warning: {lab} recorded under this lot but is not named as a party of it by the lot authority. Ask why. | Advertencia: {lab} registró en este lote pero no figura como parte del mismo en la lista de la autoridad del lote. Pregunte por qué. |
| 135 | `history.partiesOutsiders([…])` | Warning: {lab 1}, {lab 2} recorded under this lot but are not named as parties of it by the lot authority. Ask why. | Advertencia: {lab 1}, {lab 2} registraron en este lote pero no figuran como partes del mismo en la lista de la autoridad del lote. Pregunte por qué. |
| 136 | `history.partiesFailed` | Warning: the list of this lot's parties that was served is not one the lot authority recorded, so it was not used. | Advertencia: la lista de las partes de este lote que se recibió no es una que la autoridad del lote haya registrado, así que no se usó. |
| 137 | `history.notParty` | not named as a party of this lot | no figura como parte de este lote |
| 138 | `history.purpose.1` | compliance | cumplimiento |
| 139 | `history.purpose.2` | R&D | I+D |
| 140 | `history.purpose.3` | retest | reanálisis |
| 141 | `history.purpose.4` | QA | control de calidad |
| 142 | `history.purpose.5` | regulatory | regulatorio |
| 143 | `history.purpose.255` | other purpose | otro propósito |
| 144 | `history.status.superseded` | replaced | reemplazado |
| 145 | `history.status.revoked` | withdrawn | retirado |
| 146 | `history.status.void` | void | anulado |
| 147 | `history.sampleStatus.superseded` | replaced | reemplazada |
| 148 | `history.sampleStatus.revoked` | withdrawn | retirada |
| 149 | `history.sampleStatus.void` | void | anulada |
| 150 | `history.thisOne` | this COA | este COA |
| 151 | `history.voidNote({date})` | Void: the lab declared the key that recorded it invalid from {date}. | Sin validez: el laboratorio declaró inválida desde el {date} la clave con la que se registró. |
| 152 | `document.title` | The document | El documento |
| 153 | `document.view` | View the PDF | Ver el PDF |
| 154 | `document.download` | Download the PDF | Descargar el PDF |
| 155 | `document.loading` | Loading the viewer… | Cargando el visor… |
| 156 | `document.noFile` | The file is not available from the lab's server. | El archivo no está disponible en el servidor del laboratorio. |
| 157 | `document.mismatch` | The file the lab's server sent does not match the record, so it is not shown. | El archivo que envió el servidor del laboratorio no coincide con el registro, así que no se muestra. |
| 158 | `document.unreadable` | This PDF could not be displayed here. Download it to read it. | Este PDF no se pudo mostrar aquí. Descárguelo para leerlo. |
| 159 | `document.imageNote` | The preview shows each page as an image. To read its text with a screen reader, download the PDF. | La vista previa muestra cada página como una imagen. Para leer su texto con un lector de pantalla, descargue el PDF. |
| 160 | `document.page(1, 3)` | Page 1 of 3 | Página 1 de 3 |
| 161 | `document.truncated(20, 25)` | Showing the first 20 of 25 pages. Download the PDF for the rest. | Se muestran las primeras 20 de 25 páginas. Descargue el PDF para ver el resto. |
| 162 | `limits.title` | What this does not prove | Lo que esto no demuestra |
| 163 | `limits.proves` | A verified COA proves | Un COA verificado demuestra |
| 164 | `limits.doesNot` | It does not prove | No demuestra |
| 165 | `limits.pairs[0][0]` | The lab's authorized key recorded this exact file and data | Que la clave autorizada del laboratorio registró este archivo y estos datos exactos |
| 166 | `limits.pairs[0][1]` | That the measurements are accurate | Que las mediciones sean exactas |
| 167 | `limits.pairs[1][0]` | It existed no later than the time it was recorded | Que existía, a más tardar, en el momento en que se registró |
| 168 | `limits.pairs[1][1]` | That the product in your hand came from the tested batch | Que el producto que tiene en la mano provenga del lote analizado |
| 169 | `limits.pairs[2][0]` | It has not been altered since | Que no se ha alterado desde entonces |
| 170 | `limits.pairs[2][1]` | That the sample was representative of the batch | Que la muestra fuera representativa del lote |
| 171 | `limits.pairs[3][0]` | Whether it is current, replaced, or withdrawn, as of now | Si está vigente, reemplazado o retirado, a la fecha de hoy |
| 172 | `limits.pairs[3][1]` | That the lab tested everything it received, only what it recorded | Que el laboratorio haya analizado todo lo que recibió; solo lo que registró |
| 173 | `limits.pairs[4][0]` | How many samples and COAs the lab recorded for the batch | Cuántas muestras y COA registró el laboratorio para el lote |
| 174 | `limits.pairs[4][1]` | Anything about tests done at other labs | Nada sobre análisis hechos en otros laboratorios |
| 175 | `technical.title` | Technical details | Detalles técnicos |
| 176 | `technical.checks` | Checks | Verificaciones |
| 177 | `technical.core` | Core checks (decide the result) | Verificaciones principales (deciden el resultado) |
| 178 | `technical.extended` | Other checks (shown, never hidden) | Otras verificaciones (se muestran, nunca se ocultan) |
| 179 | `technical.recordHash` | Record hash | Hash del registro |
| 180 | `technical.registry` | Registry | Registro |
| 181 | `technical.issuer` | Issuer | Emisor |
| 182 | `technical.transaction` | Transaction | Transacción |
| 183 | `technical.bundle` | Download the proof bundle | Descargar el paquete de pruebas |
| 184 | `technical.cli` | Check it yourself with the command-line verifier: | Verifíquelo usted mismo con el verificador de línea de comandos: |
| 185 | `technical.outcome.pass` | passed | aprobada |
| 186 | `technical.outcome.fail` | failed | fallida |
| 187 | `technical.outcome.warn` | warning | advertencia |
| 188 | `technical.outcome.skip` | skipped | omitida |
| 189 | `warningsTitle` | Warnings | Advertencias |
| 190 | `openCorrected` | Open the corrected COA | Abrir el COA corregido |
| 191 | `about.title` | What a result means | Qué significa un resultado |
| 192 | `about.body[0]` | A testing lab records a fingerprint of each sample when it arrives, and of each certificate of analysis (COA) when it is issued, on a public blockchain. Only fingerprints are recorded: nothing readable. | Un laboratorio de análisis registra en una blockchain pública una huella de cada muestra cuando llega, y de cada certificado de análisis (COA) cuando lo emite. Solo se registran huellas: nada legible. |
| 193 | `about.body[1]` | This page recomputes those fingerprints on your device and compares them with the blockchain. It does not take the lab's word, or this website's, for the answer. | Esta página vuelve a calcular esas huellas en su dispositivo y las compara con la blockchain. No acepta la palabra del laboratorio ni la de este sitio como respuesta. |
| 194 | `independent.title` | Check without this site | Verificar sin este sitio |
| 195 | `independent.body[0]` | Everything this page does, you can do without it. The verifier is open source, and anyone can host an identical copy. | Todo lo que hace esta página se puede hacer sin ella. El verificador es de código abierto y cualquiera puede alojar una copia idéntica. |
| 196 | `independent.body[1]` | With the command-line verifier: coa-verify &lt;the link on the package&gt; --rpc &lt;a public RPC endpoint&gt; --rpc &lt;another&gt; | Con el verificador de línea de comandos: coa-verify &lt;el enlace del empaque&gt; --rpc &lt;un punto RPC público&gt; --rpc &lt;otro&gt; |
| 197 | `independent.body[2]` | Or with the independent Python verifier, which shares no code with this one: python -m pyverify &lt;bundle.json&gt; | O con el verificador independiente en Python, que no comparte código con este: python -m pyverify &lt;bundle.json&gt; |
| 198 | `independent.body[3]` | Both read the blockchain directly and give the same verdicts as this page. | Ambos leen la blockchain directamente y dan los mismos resultados que esta página. |
| 199 | `independent.buildTitle` | Is this page the published code? | ¿Esta página es el código publicado? |
| 200 | `independent.buildBody[0]` | This page is built from open source, and the build is reproducible: the same source always gives the same files. Its build hash is below. Compare it with the hash published with the release; a match means this site serves exactly the published verifier. | Esta página se compila a partir de código abierto, y la compilación es reproducible: el mismo código siempre da los mismos archivos. Su hash de compilación aparece abajo. Compárelo con el hash publicado con la versión; si coinciden, este sitio sirve exactamente el verificador publicado. |
| 201 | `independent.buildBody[1]` | To check it yourself: clone the repository, check out the release, then run pnpm install --frozen-lockfile and pnpm --filter @vcoa/verifier build. The build prints its hash, and dist/build.json lists every file's SHA-256. | Para comprobarlo usted mismo: clone el repositorio, cambie a la versión publicada y ejecute pnpm install --frozen-lockfile y pnpm --filter @vcoa/verifier build. La compilación muestra su hash, y dist/build.json lista el SHA-256 de cada archivo. |
| 202 | `independent.buildHash` | Build hash of this page | Hash de compilación de esta página |
| 203 | `independent.buildUnknown` | This site does not publish its build hash. | Este sitio no publica su hash de compilación. |
| 204 | `bale.title` | Check one bale | Verificar una paca |
| 205 | `bale.intro` | A certificate can cover every bale of a lot. Drop a bale's proof file here to check that this bale is one the certificate lists, and that the proof leads to a record on the blockchain. The proof is checked on this device. | Un certificado puede cubrir todas las pacas de un lote. Suelte aquí el archivo de prueba de una paca para comprobar que esa paca figura en el certificado y que la prueba lleva a un registro en la cadena de bloques. La prueba se verifica en este dispositivo. |
| 206 | `bale.drop` | Drop a bale proof file here | Suelte aquí un archivo de prueba de paca |
| 207 | `bale.choose` | or choose a file | o elija un archivo |
| 208 | `bale.fileHint` | Have the bale's own file too? Drop it with the proof. It is read on this device and never uploaded, and is compared with what the proof commits to. | ¿Tiene también el archivo de la paca? Suéltelo junto con la prueba. Se lee en este dispositivo, nunca se sube, y se compara con lo que la prueba registra. |
| 209 | `bale.fileHintLinked` | Have the bale's own file? Drop it here. It is read on this device and never uploaded, and is compared with what the proof commits to. | ¿Tiene el archivo de la paca? Suéltelo aquí. Se lee en este dispositivo, nunca se sube, y se compara con lo que la prueba registra. |
| 210 | `bale.bad` | That is not a bale proof file. | Ese no es un archivo de prueba de paca. |
| 211 | `bale.problems.missing` | This lab has no proof for that bale under that certificate. Check the tag's link, or ask the lab. | Este laboratorio no tiene una prueba para esa paca en ese certificado. Revise el enlace de la etiqueta o consulte al laboratorio. |
| 212 | `bale.problems.waiting` | The lab has not recorded this bale's proof on the blockchain yet. Try again later. | El laboratorio aún no registró la prueba de esta paca en la cadena de bloques. Inténtelo más tarde. |
| 213 | `bale.problems.unreachable` | The lab's server could not be reached. Try again later. | No se pudo contactar al servidor del laboratorio. Inténtelo más tarde. |
| 214 | `bale.problems.unreadable` | The lab's server answered with something that is not this bale's proof. | El servidor del laboratorio respondió con algo que no es la prueba de esta paca. |
| 215 | `bale.checking` | Checking the bale… | Verificando la paca… |
| 216 | `bale.certificate` | The certificate this bale is listed in | El certificado en el que figura esta paca |
| 217 | `bale.verdict.OK[0]` | This bale is covered by the certificate | Esta paca está cubierta por el certificado |
| 218 | `bale.verdict.OK[1]` | The certificate is genuine and current, it lists this bale, and the proof leads to a record on the blockchain. | El certificado es auténtico y vigente, incluye esta paca, y la prueba lleva a un registro en la cadena de bloques. |
| 219 | `bale.verdict.OK_SUPERSEDED[0]` | This bale is covered, but the certificate was replaced | Esta paca está cubierta, pero el certificado fue reemplazado |
| 220 | `bale.verdict.OK_SUPERSEDED[1]` | The certificate lists this bale and the proof holds, but the lab has since issued a corrected certificate. Ask for the new one. | El certificado incluye esta paca y la prueba es válida, pero el laboratorio ya emitió un certificado corregido. Pida el nuevo. |
| 221 | `bale.verdict.NOT_LISTED[0]` | This bale is not covered by the certificate | Esta paca no está cubierta por el certificado |
| 222 | `bale.verdict.NOT_LISTED[1]` | The proof does not show that the certificate lists this bale. Do not rely on it. | La prueba no demuestra que el certificado incluya esta paca. No confíe en ella. |
| 223 | `bale.verdict.FILE_MISMATCH[0]` | This file is not the one recorded for the bale | Este archivo no es el registrado para la paca |
| 224 | `bale.verdict.FILE_MISMATCH[1]` | The bale is covered by the certificate, but the file you gave is not the file its record commits to. It may have been changed. | La paca está cubierta por el certificado, pero el archivo que dio no es el que su registro respalda. Puede haber sido modificado. |
| 225 | `bale.verdict.CERTIFICATE[0]` | The certificate could not be relied on | No se puede confiar en el certificado |
| 226 | `bale.verdict.CERTIFICATE[1]` | A bale is only as good as the certificate that lists it. See the result below. | Una paca vale lo que vale el certificado que la incluye. Vea el resultado más abajo. |
| 227 | `bale.factsTitle` | About this bale | Sobre esta paca |
| 228 | `bale.tag` | Bale tag | Etiqueta de la paca |
| 229 | `bale.leaf` | Fingerprint of the bale's record | Huella del registro de la paca |
| 230 | `bale.root` | Root recorded on the blockchain | Raíz registrada en la cadena de bloques |
| 231 | `bale.file` | The file you gave | El archivo que dio |
| 232 | `bale.fileMatches` | matches the bale's record | coincide con el registro de la paca |
| 233 | `bale.fileDiffers` | does not match the bale's record | no coincide con el registro de la paca |
| 234 | `bale.noFile` | none given | ninguno |
| 235 | `bale.limits` | This shows that the certificate's issuer recorded this bale, unchanged, when the certificate was issued. It does not show that the bale in your hands is the bale with this tag, or that the values were measured correctly. | Esto demuestra que el emisor del certificado registró esta paca, sin cambios, cuando emitió el certificado. No demuestra que la paca que usted tiene sea la que lleva esta etiqueta, ni que los valores se hayan medido correctamente. |
| 236 | `notFound.title` | Page not found | Página no encontrada |
| 237 | `notFound.body` | There is no page here. | Aquí no hay ninguna página. |
| 238 | `notFound.home` | Check a COA | Verificar un COA |
