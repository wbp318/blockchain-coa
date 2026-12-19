// Signing in (spec 9.1): organization, email, and password, then a code from an authenticator app,
// enrolling one first if the user has none. And the step-up: approval, supersession, revocation,
// and settings changes need a code from the last few minutes; when the API asks for one, the
// console asks the user and tries again.
import {
  createContext,
  type FormEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { type Api, ApiError } from "./api.ts";
import { checkPasskey, passkeyMessage, passkeysSupported, registerPasskey } from "./passkey.ts";
import type { Role } from "./roles.ts";
import { ErrorNote, usePageTitle } from "./ui.tsx";

export interface Me {
  kind: "user";
  userId: string;
  email: string;
  roles: Role[];
  organization: string;
  /** How many passkeys this person has, and whether the server offers them (spec 9.1). */
  /** When the session ends (ISO 8601); null if the API did not say. */
  sessionExpiresAt?: string | null;
  passkeys?: number;
  passkeysOffered?: boolean;
  /** The organization, and the jurisdiction profile its forms follow (spec 9.9). */
  org: { id: string; slug: string; name: string; profile: string };
}

const ORG_KEY = "vcoa.console.organization";
const remembered = () => {
  try {
    return localStorage.getItem(ORG_KEY) ?? "";
  } catch {
    return "";
  }
};
const remember = (org: string) => {
  try {
    localStorage.setItem(ORG_KEY, org);
  } catch {
    // Private windows may refuse; the field is simply not filled next time.
  }
};

type Step =
  | { kind: "password" }
  | { kind: "code"; totp: boolean; passkey: boolean }
  | { kind: "enrol"; secret: string; qrSvg: string; passkeys: boolean };

/** A six-digit code field, as authenticator apps and password managers expect it. It takes the
 * focus when it appears, since entering the code is the only thing to do on that step. */
function CodeField({ id }: { id: string }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  return (
    <input
      ref={input}
      id={id}
      name="code"
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]{6}"
      maxLength={6}
      required
      className="code"
    />
  );
}

export function SignIn({ api, onSignedIn }: { api: Api; onSignedIn: () => void }) {
  usePageTitle("Sign in");
  return (
    <main className="sign-in" id="main">
      <div className="sign-in-card">
        <p className="brand">
          <span className="mark" aria-hidden="true">
            ◆
          </span>{" "}
          Lab console
        </p>
        <SignInSteps api={api} onSignedIn={onSignedIn} />
      </div>
    </main>
  );
}

/**
 * The session ended (it lasts a fixed number of hours) while the user was working: sign in again
 * over the page, which stays as it was, unsaved changes included (WCAG 2.2.1). A different user
 * signing in gets a fresh console.
 */
export function SignInAgain({
  api,
  onSignedIn,
  onSignOut,
}: {
  api: Api;
  onSignedIn: () => void;
  onSignOut: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="step-up sign-in-again"
      aria-labelledby="again-title"
      onCancel={(e) => e.preventDefault()}
    >
      <h2 id="again-title">Your session has ended</h2>
      <p>
        Sign in again to carry on. This page stays as it is, with anything you have not saved yet;
        then repeat what you were doing.
      </p>
      <SignInSteps api={api} onSignedIn={onSignedIn} again />
      <p>
        <button type="button" className="secondary small" onClick={onSignOut}>
          Sign out instead
        </button>
      </p>
    </dialog>
  );
}

function SignInSteps({
  api,
  onSignedIn,
  again = false,
}: {
  api: Api;
  onSignedIn: () => void;
  /** In the dialog over a page: headings one level down, and ids that cannot clash. */
  again?: boolean;
}) {
  const H = again ? "h3" : "h1";
  const id = (name: string) => (again ? `again-${name}` : name);
  const [step, setStep] = useState<Step>({ kind: "password" });
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);

  const attempt = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const password = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const organization = String(f.get("organization") ?? "").trim();
    void attempt(async () => {
      const r = await api.post<{
        secondFactor: "required" | "enrol";
        methods?: { totp: boolean; passkey: boolean };
        passkeysOffered?: boolean;
      }>("/api/v1/auth/login", {
        organization,
        email: String(f.get("email") ?? ""),
        password: String(f.get("password") ?? ""),
      });
      remember(organization);
      if (r.secondFactor === "required") {
        setStep({
          kind: "code",
          totp: r.methods?.totp ?? true,
          passkey:
            (r.methods?.passkey ?? false) && r.passkeysOffered === true && passkeysSupported(),
        });
        return;
      }
      const enrol = await api.post<{ secret: string; qrSvg: string }>("/api/v1/auth/totp/enrol");
      setStep({
        kind: "enrol",
        secret: enrol.secret,
        qrSvg: enrol.qrSvg,
        passkeys: r.passkeysOffered === true && passkeysSupported(),
      });
    });
  };

  const code = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const value = String(new FormData(e.currentTarget).get("code") ?? "").trim();
    void attempt(async () => {
      try {
        await api.post("/api/v1/auth/second-factor", { code: value });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          throw new Error(
            "That code is wrong or was already used. Wait for the next code and try again",
          );
        }
        throw err;
      }
      onSignedIn();
    });
  };

  /** A passkey, to confirm the second factor: the prompt is the browser's. */
  const signInWithPasskey = () =>
    void attempt(async () => {
      try {
        await checkPasskey(api);
      } catch (err) {
        const m = passkeyMessage(err);
        if (m !== undefined) throw new Error(m);
        if (err instanceof ApiError && err.status === 401)
          throw new Error("That passkey was not accepted. Try again, or use a code");
        throw err;
      }
      onSignedIn();
    });
  /** Set up a first passkey in place of an authenticator app, then use it to sign in. */
  const addPasskey = () =>
    void attempt(async () => {
      try {
        await registerPasskey(api, "This device");
        await checkPasskey(api);
      } catch (err) {
        const m = passkeyMessage(err);
        if (m !== undefined) throw new Error(m);
        throw err;
      }
      onSignedIn();
    });

  return (
    <>
      {step.kind === "password" && (
        <form onSubmit={password}>
          <H>Sign in</H>
          <label htmlFor={id("organization")}>Organization ID</label>
          <input
            id={id("organization")}
            name="organization"
            autoComplete="organization"
            defaultValue={remembered()}
            required
          />
          <label htmlFor={id("email")}>Email</label>
          <input id={id("email")} name="email" type="email" autoComplete="username" required />
          <label htmlFor={id("password")}>Password</label>
          <input
            id={id("password")}
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
          <ErrorNote error={error} />
          <button type="submit" disabled={busy}>
            {busy ? "Signing in…" : "Continue"}
          </button>
        </form>
      )}
      {step.kind === "code" && (
        <form onSubmit={code}>
          <H>{step.totp ? "Enter your code" : "Use your passkey"}</H>
          {step.passkey && (
            <p>
              <button type="button" disabled={busy} onClick={signInWithPasskey}>
                Use a passkey
              </button>
            </p>
          )}
          {step.totp && (
            <>
              <p>Open your authenticator app and enter the 6-digit code for this console.</p>
              <label htmlFor={id("code")}>Code</label>
              <CodeField id={id("code")} />
            </>
          )}
          <ErrorNote error={error} />
          {step.totp && (
            <button type="submit" disabled={busy}>
              {busy ? "Checking…" : "Sign in"}
            </button>
          )}
        </form>
      )}
      {step.kind === "enrol" && (
        <form onSubmit={code}>
          <H>Set up your second factor</H>
          <p>
            Signing in needs a code from an authenticator app as well as your password. Scan this QR
            code with the app (for example Google Authenticator, Microsoft Authenticator, or
            1Password), or type the key into it. Then enter the code it shows.
          </p>
          <img
            className="qr"
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(step.qrSvg)}`}
            alt="QR code that adds this console to an authenticator app"
            width={200}
            height={200}
          />
          <p className="key">
            Key: <code data-testid="totp-secret">{step.secret.replace(/(.{4})(?=.)/g, "$1 ")}</code>
          </p>
          <label htmlFor={id("code")}>Code from the app</label>
          <CodeField id={id("code")} />
          <ErrorNote error={error} />
          <button type="submit" disabled={busy}>
            {busy ? "Checking…" : "Confirm and sign in"}
          </button>
          {step.passkeys && (
            <>
              <h2>Or use a passkey</h2>
              <p>
                A passkey on this device or a security key can be your second factor instead. Your
                browser asks you to confirm with your fingerprint, face, or PIN.
              </p>
              <button type="button" className="secondary" disabled={busy} onClick={addPasskey}>
                Set up a passkey instead
              </button>
            </>
          )}
        </form>
      )}
    </>
  );
}

// ---------------------------------------------------------------- step-up

/** The user closed the step-up prompt: the action was not done, and there is nothing to report. */
export class Cancelled extends Error {
  constructor() {
    super("cancelled");
    this.name = "Cancelled";
  }
}

/** Runs `action`; if the API asks for a fresh second factor, asks for a code, then runs it again. */
export async function withStepUp<T>(
  action: () => Promise<T>,
  confirm: () => Promise<boolean>,
): Promise<T> {
  try {
    return await action();
  } catch (e) {
    if (!(e instanceof ApiError && e.stepUp)) throw e;
    if (!(await confirm())) throw new Cancelled();
    return action();
  }
}

/** Focus `el` once it can take it, unless focus has gone somewhere else meanwhile. */
function returnFocus(el: HTMLElement, frames = 120) {
  const active = document.activeElement;
  if (active !== null && active !== document.body) return;
  if (!el.isConnected) return;
  if (el.matches(":disabled")) {
    if (frames > 0) requestAnimationFrame(() => returnFocus(el, frames - 1));
    return;
  }
  el.focus();
}

const StepUpContext = createContext<<T>(action: () => Promise<T>) => Promise<T>>((action) =>
  action(),
);

/** `run(action)`: the action, with the step-up prompt when the API asks for it. */
export const useStepUp = () => useContext(StepUpContext);

export function StepUpProvider({ api, children }: { api: Api; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  // Whether this person has a passkey to confirm with, read when the prompt opens.
  const [hasPasskey, setHasPasskey] = useState(false);
  const resolver = useRef<(ok: boolean) => void>(undefined);
  const dialog = useRef<HTMLDialogElement>(null);
  // The control that ran the action: focus goes back to it when the prompt closes (WCAG 2.4.3).
  // It is usually disabled while its action runs, so the browser cannot do that itself.
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    api
      .get<Me>("/api/v1/auth/me")
      .then((me) => {
        if (live)
          setHasPasskey(
            (me.passkeys ?? 0) > 0 && me.passkeysOffered === true && passkeysSupported(),
          );
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, api]);

  const confirm = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        opener.current = document.activeElement;
        resolver.current = resolve;
        setError(undefined);
        setOpen(true);
      }),
    [],
  );
  const finish = (ok: boolean) => {
    setOpen(false);
    resolver.current?.(ok);
    resolver.current = undefined;
  };
  const run = useCallback(
    <T,>(action: () => Promise<T>) =>
      withStepUp(action, confirm).finally(() => {
        const el = opener.current;
        opener.current = null;
        if (el instanceof HTMLElement) returnFocus(el);
      }),
    [confirm],
  );

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code") ?? "").trim();
    setBusy(true);
    setError(undefined);
    try {
      await api.post("/api/v1/auth/second-factor", { code });
      finish(true);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? new Error(
              "That code is wrong or was already used. Wait for the next code and try again",
            )
          : err,
      );
    } finally {
      setBusy(false);
    }
  };

  const withPasskey = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await checkPasskey(api);
      finish(true);
    } catch (err) {
      const m = passkeyMessage(err);
      setError(m !== undefined ? new Error(m) : err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <StepUpContext.Provider value={run}>
      {children}
      <dialog
        ref={dialog}
        className="step-up"
        aria-labelledby="step-up-title"
        onCancel={(e) => {
          e.preventDefault();
          finish(false);
        }}
      >
        {open && (
          <form onSubmit={submit}>
            <h2 id="step-up-title">Confirm it's you</h2>
            <p>
              This action needs a fresh check:{" "}
              {hasPasskey
                ? "use your passkey, or a code from your authenticator app."
                : "a code from your authenticator app."}
            </p>
            <label htmlFor="step-up-code">Code</label>
            <CodeField id="step-up-code" />
            <ErrorNote error={error} />
            <div className="buttons">
              <button type="submit" disabled={busy}>
                {busy ? "Checking…" : "Confirm"}
              </button>
              {hasPasskey && (
                <button type="button" disabled={busy} onClick={() => void withPasskey()}>
                  Use a passkey
                </button>
              )}
              <button type="button" className="secondary" onClick={() => finish(false)}>
                Cancel
              </button>
            </div>
          </form>
        )}
      </dialog>
    </StepUpContext.Provider>
  );
}
