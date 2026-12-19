export { FileSecretStore, MemorySecretStore, type SecretStore } from "@vcoa/db";
export {
  type AppConfig,
  type AppDeps,
  CSRF_HEADER,
  type Ctx,
  createApp,
  DEFAULT_CONFIG,
} from "./app.ts";
export { hashPassword, verifyPassword } from "./auth/password.ts";
export { type Principal, ROLE_PERMS, SESSION_COOKIE } from "./auth/principal.ts";
export { base32Decode, base32Encode, hotp, totpAt, verifyTotp } from "./auth/totp.ts";
export { passkeysFromEnv } from "./auth/webauthn.ts";
export { type BatchAuthority, localBatchAuthority } from "./batch-authority.ts";
export {
  batchAuthorityFromEnv,
  type HttpBatchAuthorityOptions,
  httpBatchAuthority,
} from "./batch-authority-client.ts";
export {
  type AuthorityKey,
  type AuthorityLab,
  type AuthorityLogEntry,
  type AuthorityServiceOptions,
  createBatchAuthorityService,
  issuerArg,
  type KeyVault,
  keysToJson,
  licensedFromFile,
  licensedIn,
  mintLabToken,
  newAuthorityKeys,
  openSealedKeys,
  parseKeys,
  parseLabs,
  publicKeys,
  rotateAuthorityKeys,
  sealKeys,
} from "./batch-authority-service.ts";
export { batchProofs, resolveBatchRef } from "./batches.ts";
export { Problem, type RouteInfo } from "./http.ts";
export { rateLimitStoreFromEnv } from "./rate-limit.ts";
export { createUser } from "./users.ts";
export {
  backupVrfKey,
  createVrfKey,
  declareVrfKeyLost,
  freshKeyId,
  KeyError,
  newKeyMaterial,
  openBackup,
  restoreVrfKey,
  rotateVrfKey,
  sealBackup,
  type VrfKeyBackup,
  VrfKeyBackupSchema,
} from "./vrf-keys.ts";
