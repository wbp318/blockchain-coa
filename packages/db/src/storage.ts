// File storage (spec 9.8): COA files and bundles under orgs/<orgId>/coas/<coaId>/. Filesystem for
// development and tests; in production Azure Blob Storage (owner input O4), or S3, where encryption
// at rest, versioning, and the write-once retention lock are configured on the container or bucket
// by the infrastructure (plan P8.2). The service only ever writes; it never deletes a stored file.
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { DefaultAzureCredential, type TokenCredential } from "@azure/identity";
import {
  BlobServiceClient,
  type ContainerClient,
  RestError,
  type StorageSharedKeyCredential,
} from "@azure/storage-blob";

export interface Storage {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** The stored bytes, or undefined if there is no such object. */
  get(key: string): Promise<Uint8Array | undefined>;
  exists(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
}

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

/** Keys are /-separated segments of letters, digits, dot, underscore, hyphen; no `..`. */
export function checkKey(key: string): string {
  const parts = key.split("/");
  if (parts.length === 0 || !parts.every((p) => SEGMENT.test(p) && p !== "." && p !== "..")) {
    throw new Error(`invalid storage key: ${key}`);
  }
  return key;
}

export function coaFileKey(orgId: string, coaId: string, name: string): string {
  return checkKey(`orgs/${orgId}/coas/${coaId}/${name.replace(/[^A-Za-z0-9._-]/g, "_")}`);
}

export class FileStorage implements Storage {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private path(key: string): string {
    const p = resolve(join(this.root, ...checkKey(key).split("/")));
    if (!p.startsWith(this.root + sep)) throw new Error(`key escapes the storage root: ${key}`);
    return p;
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, bytes);
    await rename(tmp, p);
  }

  async get(key: string): Promise<Uint8Array | undefined> {
    try {
      return new Uint8Array(await readFile(this.path(key)));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw e;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.path(key));
      return true;
    } catch {
      return false;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}

export interface S3Options {
  bucket: string;
  region: string;
  /** For S3-compatible services and tests. */
  endpoint?: string;
  forcePathStyle?: boolean;
  credentials?: { accessKeyId: string; secretAccessKey: string };
  /** Server-side encryption, e.g. "aws:kms". */
  serverSideEncryption?: "AES256" | "aws:kms";
}

export class S3Storage implements Storage {
  private readonly client: S3Client;
  private readonly o: S3Options;

  constructor(options: S3Options) {
    this.o = options;
    this.client = new S3Client({
      region: options.region,
      ...(options.endpoint ? { endpoint: options.endpoint } : {}),
      ...(options.forcePathStyle ? { forcePathStyle: true } : {}),
      ...(options.credentials ? { credentials: options.credentials } : {}),
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.o.bucket,
        Key: checkKey(key),
        Body: bytes,
        ContentType: contentType,
        ...(this.o.serverSideEncryption
          ? { ServerSideEncryption: this.o.serverSideEncryption }
          : {}),
      }),
    );
  }

  async get(key: string): Promise<Uint8Array | undefined> {
    try {
      const r = await this.client.send(
        new GetObjectCommand({ Bucket: this.o.bucket, Key: checkKey(key) }),
      );
      return r.Body ? await r.Body.transformToByteArray() : new Uint8Array();
    } catch (e) {
      if (e instanceof NoSuchKey || (e as { name?: string }).name === "NoSuchKey") return undefined;
      throw e;
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.o.bucket, Key: checkKey(key) }));
      return true;
    } catch (e) {
      if (e instanceof NotFound || (e as { name?: string }).name === "NotFound") return false;
      throw e;
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.o.bucket, Key: checkKey(key) }));
  }
}

export interface AzureBlobOptions {
  /** The account's blob endpoint, e.g. https://vcoastaging.blob.core.windows.net */
  accountUrl: string;
  container: string;
  /** The managed identity in production; a shared key only for a stand-in in tests. */
  credential: TokenCredential | StorageSharedKeyCredential;
}

/** Azure Blob Storage: one container, versioned, with a version-level immutability policy. */
export class AzureBlobStorage implements Storage {
  private readonly container: ContainerClient;

  constructor(o: AzureBlobOptions) {
    this.container = new BlobServiceClient(o.accountUrl, o.credential).getContainerClient(
      o.container,
    );
  }

  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    await this.container
      .getBlockBlobClient(checkKey(key))
      .uploadData(bytes, { blobHTTPHeaders: { blobContentType: contentType } });
  }

  async get(key: string): Promise<Uint8Array | undefined> {
    try {
      const r = await this.container.getBlobClient(checkKey(key)).download();
      const chunks: Buffer[] = [];
      for await (const c of r.readableStreamBody ?? []) chunks.push(Buffer.from(c as Buffer));
      return new Uint8Array(Buffer.concat(chunks));
    } catch (e) {
      if (e instanceof RestError && e.statusCode === 404) return undefined;
      throw e;
    }
  }

  async exists(key: string): Promise<boolean> {
    return this.container.getBlobClient(checkKey(key)).exists();
  }

  async delete(key: string): Promise<void> {
    await this.container.getBlobClient(checkKey(key)).deleteIfExists();
  }
}

/** The storage the configuration names (`STORAGE_DRIVER`, see apps/api/.env.example). */
export function storageFromEnv(env: Record<string, string | undefined>): Storage {
  if (env["STORAGE_DRIVER"] === "azure") {
    return new AzureBlobStorage({
      accountUrl: env["AZURE_STORAGE_ACCOUNT_URL"] ?? "",
      container: env["AZURE_STORAGE_CONTAINER"] ?? "vcoa",
      credential: new DefaultAzureCredential(),
    });
  }
  return env["STORAGE_DRIVER"] === "s3"
    ? new S3Storage({
        bucket: env["S3_BUCKET"] ?? "",
        region: env["S3_REGION"] ?? "us-east-1",
        ...(env["S3_ENDPOINT"] ? { endpoint: env["S3_ENDPOINT"], forcePathStyle: true } : {}),
        serverSideEncryption: "aws:kms",
      })
    : new FileStorage(env["STORAGE_FS_ROOT"] ?? ".data/storage");
}
