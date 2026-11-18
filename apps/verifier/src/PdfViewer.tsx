// The PDF viewer (spec 9.4; plan P5.6), loaded only when a reader asks to see the document. Pages
// are drawn onto canvases and nothing else: no annotation layer, so no forms and no live links,
// and no PDF JavaScript, which pdf.js runs only through its separate scripting sandbox
// (pdf.sandbox.mjs) that this never loads.
import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useEffect, useRef, useState } from "react";
import { useT } from "./i18n.ts";

GlobalWorkerOptions.workerSrc = workerUrl;

/** No XFA forms: they are scriptable. Exported so a test can hold the viewer to it. */
export const PDF_OPTIONS = { enableXfa: false } as const;
export const MAX_PAGES = 20;

export default function PdfViewer({ bytes }: { bytes: Uint8Array }) {
  const { t } = useT();
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const [pages, setPages] = useState<[shown: number, total: number]>();
  useEffect(() => {
    let cancelled = false;
    // A copy: pdf.js hands its buffer to the worker.
    const task = getDocument({ data: bytes.slice(), ...PDF_OPTIONS });
    task.promise
      .then(async (doc) => {
        const el = host.current;
        if (el === null) return;
        el.replaceChildren();
        const shown = Math.min(doc.numPages, MAX_PAGES);
        setPages([shown, doc.numPages]);
        const width = el.clientWidth || 600;
        const ratio = window.devicePixelRatio || 1;
        for (let n = 1; n <= shown && !cancelled; n++) {
          const page = await doc.getPage(n);
          const scale = width / page.getViewport({ scale: 1 }).width;
          const viewport = page.getViewport({ scale: scale * ratio });
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.width = "100%";
          canvas.setAttribute("role", "img");
          canvas.setAttribute("aria-label", t.document.page(n, doc.numPages));
          el.append(canvas);
          await page.render({ canvas, viewport }).promise;
        }
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [bytes, t]);
  return (
    <>
      {pages && pages[0] < pages[1] && (
        <p className="note">{t.document.truncated(pages[0], pages[1])}</p>
      )}
      {error && <p className="warn">{t.document.unreadable}</p>}
      {!error && <p className="visually-hidden">{t.document.imageNote}</p>}
      <div className="pdf" ref={host} />
    </>
  );
}
