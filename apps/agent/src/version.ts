// The agent's version: the release tag it was packaged from (`git describe`), set by the
// packaging script; "dev" when it runs from source.
declare const __AGENT_VERSION__: string | undefined;

export const AGENT_VERSION: string =
  typeof __AGENT_VERSION__ === "string" ? __AGENT_VERSION__ : "dev";
