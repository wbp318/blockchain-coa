# @vcoa/gateway

The production web process (plan P8.2): the API, the console, and the public verifier in one Node
process, each on its own host. Proprietary (spec section 12).

The verifier must share an origin with the lab's public endpoints (`/public/*`, `/.well-known/*`),
and the console with the API (`/api/*`, with its session cookie). A static host cannot route those
paths to an API, so this process does, with the rules the e2e stack ([tests/e2e/lab.ts](../../tests/e2e/lab.ts)) uses:

| Host | Serves |
|---|---|
| `CONSOLE_HOST` | `/api/*` to the API; otherwise the console's build, its single page for any other path, with the console's headers |
| A lab's verification host (any organization's `verifyBaseUrl` host) | `/public/*` and `/.well-known/*` to the API; `/verifier.json`, that lab's configuration with its issuer pinned and the deployment's RPC endpoints; otherwise the verifier's build with its Content Security Policy |
| Anything else | 404, so a host pointed here by mistake serves no lab's pages |

```mermaid
flowchart LR
  req["A request"] --> host{"Its Host"}
  host -->|"CONSOLE_HOST"| cpath{"Path"}
  cpath -->|"/api/*"| api["The API<br/>session cookie, CSRF header"]
  cpath -->|"anything else"| cfiles["The console's build<br/>its single page, the console's headers"]
  host -->|"a lab's verification host"| vpath{"Path"}
  vpath -->|"/public/* and /.well-known/*"| api
  vpath -->|"/verifier.json"| vcfg["That lab's configuration<br/>its issuer pinned, the deployment's RPC endpoints"]
  vpath -->|"anything else"| vfiles["The verifier's build<br/>with its Content Security Policy"]
  host -->|"any other host"| nf["404"]
```

`/healthz` answers on every host. Hashed assets are cached for a year, pages not at all; text is
gzipped when the browser accepts it. No path can reach outside the two builds.

## Run it

Build the two sites first (`pnpm build`), then:

```powershell
$env:CONSOLE_HOST = "console.verifiedcoa.example"
$env:VERIFIER_RPC = '{"84532":["https://<provider one>","https://<provider two>"]}'
pnpm --filter @vcoa/gateway start
```

It reads everything [apps/api/.env.example](../api/.env.example) lists, plus `VERIFIER_EXPLORERS` (chain id to a block
explorer's transaction URL prefix) and `CONSOLE_DIST` and `VERIFIER_DIST` (default: the two apps'
`dist` folders). `VERIFIER_RPC` needs two or more endpoints per chain, from independent providers
(spec 6.7); the lab's own server never chooses them.
