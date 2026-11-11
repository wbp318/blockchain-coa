# Lab console

The web application lab staff use (spec 9.1): record intakes, publish COAs, approve, correct and withdraw them, watch the anchor worker, read the audit log, and manage settings. React and Vite. Proprietary.

The console talks only to the API (`apps/api`), on the same origin: the API's session cookie is `SameSite=Strict`, and every write carries the `x-vcoa-csrf: 1` header the API requires. The API alone decides what is allowed; the console leaves out what a user's roles cannot use, using the API's own role table (`@vcoa/api/roles`).

## Layout

| Path | What it is |
|---|---|
| `src/api.ts` | The API client: CSRF header on writes, problem details as `ApiError` (title, detail, request id, step-up flag), and a callback when the session has ended |
| `src/session.tsx` | Sign-in (password, then a TOTP code, enrolling an authenticator app the first time) and the step-up prompt for actions that need a fresh code |
| `src/roles.ts` | Role names and the sections each role sees |
| `src/router.ts` | The routes, with the History API; no router library |
| `src/App.tsx` | The shell: header with the organization and user, navigation by role, the current page |
| `src/ui.tsx` | Shared pieces: in-app links, error notes with the request id, page titles, data loading, state badges |
| `src/labels.ts` | Words for the protocol's codes (purposes, product types, panels, reasons, states), and time formats |
| `src/pages/intakes.tsx` | Intakes: list with search and filters, the new-intake form, the detail page with chain progress, linked COAs, and withdrawal |
| `src/intake-form.ts` | The new-intake form's values and the record body built from them, kept apart from the page so it is tested without a browser |
| `tooling/headers.ts` | The response headers the console's files are served with (CSP and the rest) |

## Sign-in and step-up

1. Organization ID, email, and password (`POST /api/v1/auth/login`).
2. A user without a second factor enrols one: the console shows a QR code and the key for an authenticator app, then asks for its code.
3. The code completes sign-in (`POST /api/v1/auth/second-factor`).

Approving, superseding, revoking, and changing settings need a code from the last five minutes. When the API answers `401` with `stepUp: true`, the console asks for a code in a dialog and repeats the action (`useStepUp()`).

## Profile-driven forms

The organization's jurisdiction profile (spec 9.9, `@vcoa/core` `PROFILES`, named in `/auth/me`) decides what a form asks for. On the intake form it sets the tracking schemes offered, the default, whether a tracking key is required, and the hint for the ID; `validateIntakeDraft` runs in the browser as the user types, and the API applies the same check when the intake is sent.

## Running it

The console needs an API with a lab behind it. The quickest is `pnpm present`, which serves the built console at http://localhost:8801 with a demo login printed in the terminal. To work on the console with hot reload, keep `pnpm present` running and start the dev server, which sends `/api` to port 8801 (or to `VCOA_API`):

```sh
pnpm present                          # terminal 1
pnpm --filter @vcoa/console dev       # terminal 2: http://localhost:5173
```

## Tests

- `pnpm --filter @vcoa/console test`: the API client, roles, routes, the step-up rule, and rendering, in Node.
- `tests/e2e/specs/console.spec.ts`: the console in a desktop Chromium against the whole local stack (`tests/e2e/lab.ts`), with accessibility and CSP checks. Run with `pnpm --filter @vcoa/e2e test`.
