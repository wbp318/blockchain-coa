// Passkeys in the browser (spec 9.1): WebAuthn's calls, and the base64url the API speaks.
// The API makes the options and checks the answer (apps/api/src/auth/webauthn.ts); this only
// carries them to the authenticator and back.
import type { Api } from "./api.ts";

export const passkeysSupported = (): boolean =>
  typeof window !== "undefined" &&
  typeof window.PublicKeyCredential === "function" &&
  navigator.credentials !== undefined;

const toBytes = (s: string): Uint8Array<ArrayBuffer> => {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const toText = (b: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

interface CreationOptions {
  publicKey: {
    rp: { id: string; name: string };
    user: { id: string; name: string; displayName: string };
    challenge: string;
    pubKeyCredParams: { type: "public-key"; alg: number }[];
    timeout: number;
    attestation: "none";
    authenticatorSelection: { residentKey: "preferred"; userVerification: "required" };
    excludeCredentials: { type: "public-key"; id: string }[];
  };
}
interface RequestOptions {
  publicKey: {
    challenge: string;
    rpId: string;
    timeout: number;
    userVerification: "required";
    allowCredentials: { type: "public-key"; id: string }[];
  };
}

/** What the browser says when a person closes the prompt or has no matching key. */
export function passkeyMessage(e: unknown): string | undefined {
  if (e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "AbortError"))
    return "The passkey prompt was closed or timed out. Try again";
  if (e instanceof DOMException && e.name === "InvalidStateError")
    return "This device already has a passkey for you here";
  return undefined;
}

/** Add a passkey: the options, the authenticator's answer, and the API's check of it. */
export async function registerPasskey(api: Api, name: string): Promise<void> {
  const { publicKey: o } = await api.post<CreationOptions>("/api/v1/auth/passkey/register/options");
  const cred = (await navigator.credentials.create({
    publicKey: {
      ...o,
      challenge: toBytes(o.challenge),
      user: { ...o.user, id: toBytes(o.user.id) },
      excludeCredentials: o.excludeCredentials.map((c) => ({ ...c, id: toBytes(c.id) })),
    },
  })) as PublicKeyCredential | null;
  if (cred === null) throw new Error("No passkey was made");
  const r = cred.response as AuthenticatorAttestationResponse;
  await api.post("/api/v1/auth/passkey/register", {
    name,
    clientDataJSON: toText(r.clientDataJSON),
    attestationObject: toText(r.attestationObject),
  });
}

/** Confirm the second factor with a passkey: sign-in, or a fresh check. */
export async function checkPasskey(api: Api): Promise<void> {
  const { publicKey: o } = await api.post<RequestOptions>("/api/v1/auth/passkey/options");
  const cred = (await navigator.credentials.get({
    publicKey: {
      ...o,
      challenge: toBytes(o.challenge),
      allowCredentials: o.allowCredentials.map((c) => ({ ...c, id: toBytes(c.id) })),
    },
  })) as PublicKeyCredential | null;
  if (cred === null) throw new Error("No passkey was chosen");
  const r = cred.response as AuthenticatorAssertionResponse;
  await api.post("/api/v1/auth/passkey/verify", {
    credentialId: cred.id,
    clientDataJSON: toText(r.clientDataJSON),
    authenticatorData: toText(r.authenticatorData),
    signature: toText(r.signature),
  });
}
