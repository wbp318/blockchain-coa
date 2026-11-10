/** An input that is outside the protocol (spec section 6). `code` is stable and machine-readable. */
export class ProtocolError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ProtocolError";
    this.code = code;
  }
}
