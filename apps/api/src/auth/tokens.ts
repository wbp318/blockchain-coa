// Session tokens and API keys: random, shown once, stored only as SHA-256.
import { createHash, randomBytes } from "node:crypto";

export const newToken = (): string => randomBytes(32).toString("base64url");
export const newApiKey = (): string => `vcoa_${randomBytes(32).toString("base64url")}`;
export const tokenHash = (token: string): string =>
  createHash("sha256").update(token).digest("hex");
