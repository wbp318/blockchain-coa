// The few web-platform globals core uses. They exist in every browser and in Node 24.
// Declared here instead of pulling in the DOM or Node type libraries, so that nothing
// else from either can be used by accident: core must run in both.

interface TextDecoderOptions {
  fatal?: boolean;
  ignoreBOM?: boolean;
}

declare class TextDecoder {
  constructor(label?: string, options?: TextDecoderOptions);
  decode(input?: Uint8Array): string;
}

declare class TextEncoder {
  encode(input?: string): Uint8Array<ArrayBuffer>;
}
