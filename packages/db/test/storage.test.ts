import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StorageSharedKeyCredential } from "@azure/storage-blob";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  AzureBlobStorage,
  checkKey,
  coaFileKey,
  FileStorage,
  S3Storage,
  type Storage,
} from "../src/index.ts";

/** A minimal path-style S3 server: PUT, GET, HEAD, DELETE on /<bucket>/<key>. Ignores auth. */
function fakeS3(): Promise<{ url: string; server: Server; objects: Map<string, Buffer> }> {
  const objects = new Map<string, Buffer>();
  const server = createServer((req, res) => {
    const key = decodeURIComponent((req.url ?? "").split("?")[0] as string);
    if (req.method === "PUT") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        objects.set(key, Buffer.concat(chunks));
        res.writeHead(200, { etag: '"x"' }).end();
      });
      return;
    }
    const body = objects.get(key);
    if (req.method === "DELETE") {
      objects.delete(key);
      res.writeHead(204).end();
      return;
    }
    if (body === undefined) {
      const xml = `<?xml version="1.0"?><Error><Code>NoSuchKey</Code><Message>no</Message></Error>`;
      res
        .writeHead(404, { "content-type": "application/xml" })
        .end(req.method === "HEAD" ? undefined : xml);
      return;
    }
    res.writeHead(200, {
      "content-length": body.length,
      "content-type": "application/octet-stream",
    });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        server,
        objects,
      }),
    ),
  );
}

/**
 * A minimal Blob service in the emulator's path style, /<account>/<container>/<blob>: PUT, GET,
 * HEAD, DELETE. Ignores auth. Answers as the service does: 201 on upload, 404 with an error code.
 */
function fakeBlob(): Promise<{ url: string; server: Server; blobs: Map<string, Buffer> }> {
  const blobs = new Map<string, Buffer>();
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? "").split("?")[0] as string);
    const common = { "x-ms-request-id": randomUUID(), "x-ms-version": "2025-01-05" };
    if (req.method === "PUT") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        blobs.set(path, Buffer.concat(chunks));
        res
          .writeHead(201, { ...common, etag: '"0x1"', "last-modified": new Date().toUTCString() })
          .end();
      });
      return;
    }
    const body = blobs.get(path);
    if (req.method === "DELETE") {
      if (body === undefined) {
        res.writeHead(404, { ...common, "x-ms-error-code": "BlobNotFound" }).end();
        return;
      }
      blobs.delete(path);
      res.writeHead(202, common).end();
      return;
    }
    if (body === undefined) {
      const xml =
        '<?xml version="1.0" encoding="utf-8"?><Error><Code>BlobNotFound</Code><Message>no</Message></Error>';
      res
        .writeHead(404, {
          ...common,
          "x-ms-error-code": "BlobNotFound",
          "content-type": "application/xml",
        })
        .end(req.method === "HEAD" ? undefined : xml);
      return;
    }
    res.writeHead(200, {
      ...common,
      "content-length": body.length,
      "content-type": "application/octet-stream",
      "x-ms-blob-type": "BlockBlob",
      etag: '"0x1"',
      "last-modified": new Date().toUTCString(),
    });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/devstoreaccount1`,
        server,
        blobs,
      }),
    ),
  );
}

let s3: Awaited<ReturnType<typeof fakeS3>>;
let blob: Awaited<ReturnType<typeof fakeBlob>>;
beforeAll(async () => {
  s3 = await fakeS3();
  blob = await fakeBlob();
});
afterAll(() => {
  s3.server.close();
  blob.server.close();
});

const implementations: [string, () => Storage][] = [
  ["filesystem", () => new FileStorage(mkdtempSync(join(tmpdir(), "vcoa-store-")))],
  [
    "Azure Blob",
    () =>
      new AzureBlobStorage({
        accountUrl: blob.url,
        container: "coas",
        // Any key: the stand-in ignores authentication.
        credential: new StorageSharedKeyCredential(
          "devstoreaccount1",
          Buffer.from("stand-in").toString("base64"),
        ),
      }),
  ],
  [
    "S3",
    () =>
      new S3Storage({
        bucket: "coas",
        region: "us-east-1",
        endpoint: s3.url,
        forcePathStyle: true,
        credentials: { accessKeyId: "test", secretAccessKey: "test" },
      }),
  ],
];

describe.each(implementations)("%s storage", (_, make) => {
  test("the bytes read are exactly the bytes written", async () => {
    const store = make();
    for (const size of [0, 1, 1000, 1_000_003]) {
      const bytes = new Uint8Array(randomBytes(size));
      const key = coaFileKey(randomUUID(), "3N8KQ2T7VWXYZ0123456789ABC", `coa-${size}.pdf`);
      await store.put(key, bytes, "application/pdf");
      const back = await store.get(key);
      expect(back?.length).toBe(size);
      expect(Buffer.compare(Buffer.from(back as Uint8Array), Buffer.from(bytes))).toBe(0);
    }
  });

  test("missing objects, overwrite, exists, delete", async () => {
    const store = make();
    const key = `orgs/${randomUUID()}/coas/X/file.pdf`;
    expect(await store.get(key)).toBeUndefined();
    expect(await store.exists(key)).toBe(false);
    await store.put(key, new Uint8Array([1, 2, 3]), "application/pdf");
    await store.put(key, new Uint8Array([4, 5]), "application/pdf");
    expect(Array.from((await store.get(key)) as Uint8Array)).toEqual([4, 5]);
    expect(await store.exists(key)).toBe(true);
    await store.delete(key);
    expect(await store.exists(key)).toBe(false);
  });

  test("keys that could escape or mislead are refused", async () => {
    const store = make();
    for (const bad of ["../etc/passwd", "a/../b", "/abs", "a//b", "a/./b", "a\\b", "", "a/b/"]) {
      await expect(store.put(bad, new Uint8Array([1]), "text/plain")).rejects.toThrow(
        /invalid storage key/,
      );
    }
  });
});

test("coaFileKey sanitizes file names", () => {
  expect(coaFileKey("o", "C", "my coa (final).pdf")).toBe("orgs/o/coas/C/my_coa__final_.pdf");
  expect(() => checkKey("orgs/o/coas/C/..")).toThrow();
});
