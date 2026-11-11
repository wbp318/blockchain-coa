// Subresource Integrity for every script and stylesheet the verifier loads (spec 9.4; plan P5.7).
// The entry script and stylesheet get integrity attributes. Chunks loaded later by import() (BLS,
// the PDF viewer) are covered by an import map's "integrity" table, which browsers apply to module
// fetches, dynamic imports included. The import map is the page's one inline script; its hash is
// written to dist/csp-hashes.json for the Content Security Policy (see tooling/headers.ts).
import { createHash } from "node:crypto";
import type { Plugin } from "vite";

const sha = (alg: "sha384" | "sha256", data: string | Uint8Array) =>
  `${alg}-${createHash(alg).update(data).digest("base64")}`;

export function sri(): Plugin {
  return {
    name: "vcoa-sri",
    apply: "build",
    enforce: "post",
    // Last of all: Vite's own build plugins still rewrite chunk code (dynamic-import preload lists)
    // in this hook, and a hash taken before that would not match the file served.
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const page = bundle["index.html"];
        if (page === undefined || page.type !== "asset") {
          this.error(
            "index.html is not in the bundle yet; the SRI plugin must run after it is built",
          );
        }
        const integrity: Record<string, string> = {};
        for (const item of Object.values(bundle)) {
          if (!/\.(m?js|css)$/.test(item.fileName)) continue;
          integrity[`/${item.fileName}`] = sha(
            "sha384",
            item.type === "chunk" ? item.code : item.source,
          );
        }
        let html = String(page.source);
        // Attributes on the tags Vite wrote: <script src> and <link href>.
        html = html.replace(
          /<(script|link)\b([^>]*?)\s(src|href)="(\/[^"]+)"([^>]*)>/g,
          (tag, name: string, before: string, attr: string, url: string, after: string) => {
            const hash = integrity[url];
            if (hash === undefined || /\bintegrity=/.test(tag)) return tag;
            const cors = /\bcrossorigin\b/.test(tag) ? "" : " crossorigin";
            return `<${name}${before} ${attr}="${url}" integrity="${hash}"${cors}${after}>`;
          },
        );
        const scripts = Object.fromEntries(
          Object.entries(integrity).filter(([u]) => /\.m?js$/.test(u)),
        );
        const importMap = JSON.stringify({ integrity: scripts });
        // Before the first module script, as an import map must be; after <meta charset>, which
        // browsers look for in the first 1024 bytes.
        const at = html.indexOf('<script type="module"');
        if (at === -1) this.error("no module script in index.html");
        html = `${html.slice(0, at)}<script type="importmap">${importMap}</script>
    ${html.slice(at)}`;
        page.source = html;
        this.emitFile({
          type: "asset",
          fileName: "csp-hashes.json",
          source: `${JSON.stringify({ scriptSrc: [sha("sha256", importMap)] }, null, 2)}\n`,
        });
      },
    },
  };
}
