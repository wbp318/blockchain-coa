// UTF-8 through the web-platform TextEncoder and TextDecoder, present in every browser and in
// Node. Reached through globalThis with local types, so core needs neither the DOM nor the
// Node type library, and cannot use anything else from either by accident.
type Encoder = { encode(input: string): Uint8Array<ArrayBuffer> };
type Decoder = { decode(input: Uint8Array): string };
const web = globalThis as unknown as {
  TextEncoder: new () => Encoder;
  TextDecoder: new (label: string, options: { fatal: boolean; ignoreBOM: boolean }) => Decoder;
};

export function utf8Encode(text: string): Uint8Array<ArrayBuffer> {
  return new web.TextEncoder().encode(text);
}

/** Decode UTF-8, throwing on invalid sequences. A byte order mark is kept, not stripped. */
export function utf8DecodeStrict(bytes: Uint8Array): string {
  return new web.TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}
