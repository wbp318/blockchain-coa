// Canonical JSON, spec section 6.1: RFC 8785 (JCS) restricted to the protocol's profile.
//
// Profile: objects, arrays, strings, booleans, and integers in the safe range. No floats,
// no null. Strings are NFC with no unpaired surrogates. Member names match
// ^[a-z][A-Za-z0-9]*$. Nesting is at most MAX_DEPTH levels. JSON text additionally
// has no duplicate member names and writes every number as an integer literal.
import { ProtocolError } from "./errors.ts";
import { utf8DecodeStrict, utf8Encode } from "./utf8.ts";

export type JsonValue = boolean | number | string | JsonValue[] | { [name: string]: JsonValue };
export type JsonObject = { [name: string]: JsonValue };

export const MEMBER_NAME_RE = /^[a-z][A-Za-z0-9]*$/;
/** Arrays and objects nest at most this deep. A top-level array or object is depth 1. */
export const MAX_DEPTH = 64;

function fail(code: string, path: string, what: string): never {
  throw new ProtocolError(code, `${what} at ${path}`);
}

function hasLoneSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i++;
      else return true;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function checkString(s: string, path: string): void {
  if (hasLoneSurrogate(s)) fail("json.surrogate", path, "unpaired surrogate");
  if (s.normalize("NFC") !== s) fail("json.nfc", path, "string not in NFC");
}

function checkName(name: string, path: string): void {
  if (!MEMBER_NAME_RE.test(name))
    fail("json.name", path, `bad member name ${JSON.stringify(name)}`);
}

function checkInteger(n: number, path: string): void {
  if (!Number.isSafeInteger(n)) fail("json.number", path, `not a safe integer: ${n}`);
}

function isPlainObject(v: object): boolean {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function check(v: unknown, path: string, depth: number): void {
  switch (typeof v) {
    case "boolean":
      return;
    case "number":
      checkInteger(v, path);
      return;
    case "string":
      checkString(v, path);
      return;
    case "object": {
      if (v === null) fail("json.null", path, "null");
      if (depth >= MAX_DEPTH) fail("json.depth", path, `nesting deeper than ${MAX_DEPTH}`);
      if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i++) {
          if (!(i in v)) fail("json.type", `${path}[${i}]`, "array hole");
          check(v[i], `${path}[${i}]`, depth + 1);
        }
        return;
      }
      if (!isPlainObject(v) || Object.getOwnPropertySymbols(v).length > 0) {
        fail("json.type", path, "not a plain object");
      }
      for (const [name, member] of Object.entries(v)) {
        const p = `${path}.${name}`;
        checkName(name, p);
        check(member, p, depth + 1);
      }
      return;
    }
    default:
      fail("json.type", path, `${typeof v} is not allowed`);
  }
}

/** Throws a ProtocolError unless `v` is inside the 6.1 profile. */
export function assertProfile(v: unknown): asserts v is JsonValue {
  check(v, "$", 0);
}

export function isInProfile(v: unknown): v is JsonValue {
  try {
    assertProfile(v);
    return true;
  } catch (e) {
    if (e instanceof ProtocolError) return false;
    throw e;
  }
}

function serialize(v: JsonValue): string {
  if (typeof v === "string") return JSON.stringify(v); // ES JSON.stringify escaping is RFC 8785's.
  if (typeof v === "number") return String(v); // Safe integers only; String(-0) is "0".
  if (typeof v === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) return `[${v.map(serialize).join(",")}]`;
  // Default sort compares UTF-16 code units, as RFC 8785 requires.
  const names = Object.keys(v).sort();
  return `{${names.map((n) => `${JSON.stringify(n)}:${serialize(v[n] as JsonValue)}`).join(",")}}`;
}

/** RFC 8785 canonical form. Throws a ProtocolError if `v` is outside the profile. */
export function canonicalize(v: unknown): string {
  assertProfile(v);
  return serialize(v);
}

/** UTF-8 bytes of the canonical form. */
export function canonicalBytes(v: unknown): Uint8Array<ArrayBuffer> {
  return utf8Encode(canonicalize(v));
}

// ---------------------------------------------------------------------------
// Strict parser. JSON.parse cannot be used: it keeps the last of duplicate members,
// accepts 1.0 and 1e2 as integers, and silently loses precision above 2^53.

const NUMBER_RE = /-?(?:0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/y;
const ESCAPES: Record<string, string> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

class Parser {
  private i = 0;
  private readonly s: string;

  constructor(text: string) {
    this.s = text;
  }

  parse(): JsonValue {
    this.ws();
    const v = this.value("$", 0);
    this.ws();
    if (this.i !== this.s.length) this.syntax("unexpected text after the value");
    return v;
  }

  private syntax(what: string): never {
    throw new ProtocolError("json.syntax", `${what} at offset ${this.i}`);
  }

  private ws(): void {
    while (this.i < this.s.length) {
      const c = this.s[this.i];
      if (c === " " || c === "\t" || c === "\n" || c === "\r") this.i++;
      else break;
    }
  }

  private literal(word: string): void {
    if (this.s.startsWith(word, this.i)) this.i += word.length;
    else this.syntax("invalid literal");
  }

  private value(path: string, depth: number): JsonValue {
    const c = this.s[this.i];
    switch (c) {
      case "{":
        return this.object(path, depth + 1);
      case "[":
        return this.array(path, depth + 1);
      case '"': {
        const str = this.string();
        checkString(str, path);
        return str;
      }
      case "t":
        this.literal("true");
        return true;
      case "f":
        this.literal("false");
        return false;
      case "n":
        this.literal("null");
        return fail("json.null", path, "null");
      default:
        return this.number(path);
    }
  }

  private number(path: string): number {
    NUMBER_RE.lastIndex = this.i;
    const m = NUMBER_RE.exec(this.s);
    if (m === null) this.syntax("expected a value");
    if (m[1] !== undefined || m[2] !== undefined) {
      fail("json.number", path, `not an integer literal: ${m[0]}`);
    }
    const big = BigInt(m[0]);
    if (big > MAX_SAFE || big < -MAX_SAFE) fail("json.number", path, "integer out of range");
    this.i += m[0].length;
    return Number(big);
  }

  private string(): string {
    this.i++; // opening quote
    let out = "";
    for (;;) {
      if (this.i >= this.s.length) this.syntax("unterminated string");
      const c = this.s[this.i] as string;
      if (c === '"') {
        this.i++;
        return out;
      }
      if (c === "\\") {
        const e = this.s[this.i + 1];
        if (e === "u") {
          const hex = this.s.slice(this.i + 2, this.i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.syntax("bad \\u escape");
          out += String.fromCharCode(Number.parseInt(hex, 16));
          this.i += 6;
        } else if (e !== undefined && e in ESCAPES) {
          out += ESCAPES[e];
          this.i += 2;
        } else {
          this.syntax("bad escape");
        }
        continue;
      }
      if (c.charCodeAt(0) < 0x20) this.syntax("unescaped control character");
      out += c;
      this.i++;
    }
  }

  private array(path: string, depth: number): JsonValue[] {
    if (depth > MAX_DEPTH) fail("json.depth", path, `nesting deeper than ${MAX_DEPTH}`);
    this.i++;
    const out: JsonValue[] = [];
    this.ws();
    if (this.s[this.i] === "]") {
      this.i++;
      return out;
    }
    for (;;) {
      this.ws();
      out.push(this.value(`${path}[${out.length}]`, depth));
      this.ws();
      const c = this.s[this.i++];
      if (c === "]") return out;
      if (c !== ",") this.syntax("expected , or ]");
    }
  }

  private object(path: string, depth: number): JsonObject {
    if (depth > MAX_DEPTH) fail("json.depth", path, `nesting deeper than ${MAX_DEPTH}`);
    this.i++;
    const out: JsonObject = {};
    const seen = new Set<string>();
    this.ws();
    if (this.s[this.i] === "}") {
      this.i++;
      return out;
    }
    for (;;) {
      this.ws();
      if (this.s[this.i] !== '"') this.syntax("expected a member name");
      const name = this.string();
      const p = `${path}.${name}`;
      checkName(name, p);
      if (seen.has(name)) fail("json.duplicate", p, "duplicate member");
      seen.add(name);
      this.ws();
      if (this.s[this.i++] !== ":") this.syntax("expected :");
      this.ws();
      out[name] = this.value(p, depth);
      this.ws();
      const c = this.s[this.i++];
      if (c === "}") return out;
      if (c !== ",") this.syntax("expected , or }");
    }
  }
}

/**
 * Parse JSON text strictly and check it against the 6.1 profile. Rejects duplicate member
 * names, numbers written with a fraction or exponent, and a byte order mark.
 */
export function parseJson(text: string): JsonValue {
  return new Parser(text).parse();
}

/** Decode UTF-8 (rejecting invalid sequences and a byte order mark) and parse. */
export function parseJsonBytes(bytes: Uint8Array): JsonValue {
  let text: string;
  try {
    text = utf8DecodeStrict(bytes);
  } catch {
    throw new ProtocolError("json.utf8", "invalid UTF-8");
  }
  return parseJson(text);
}
