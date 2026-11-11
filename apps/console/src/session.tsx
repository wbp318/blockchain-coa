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
import type { Role } from "./roles.ts";
import { ErrorNote, usePageTitle } from "./ui.tsx";

export interface Me {
  kind: "user";
  userId: string;
  email: string;
  roles: Role[];
  organization: string;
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
  | { kind: "code" }
  | { kind: "enrol"; secret: string; qrSvg: string };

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
      const r = await api.post<{ secondFactor: "required" | "enrol" }>("/api/v1/auth/login", {
        organization,
        email: String(f.get("email") ?? ""),
        password: String(f.get("password") ?? ""),
      });
      remember(organization);
      if (r.secondFactor === "required") {
        setStep({ kind: "code" });
        return;
      }
      const enrol = await api.post<{ secret: string; qrSvg: string }>("/api/v1/auth/totp/enrol");
      setStep({ kind: "enrol", secret: enrol.secret, qrSvg: enrol.qrSvg });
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

  return (
    <main className="sign-in" id="main">
      <div className="sign-in-card">
        <p className="brand">
          <span className="mark" aria-hidden="true">
            ◆
          </span>{" "}
          Lab console
        </p>
        {step.kind === "password" && (
          <form onSubmit={password}>
            <h1>Sign in</h1>
            <label htmlFor="organization">Organization ID</label>
            <input
              id="organization"
              name="organization"
              autoComplete="organization"
              defaultValue={remembered()}
              required
            />
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" autoComplete="username" required />
            <label htmlFor="password">Password</label>
            <input
              id="password"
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
            <h1>Enter your code</h1>
            <p>Open your authenticator app and enter the 6-digit code for this console.</p>
            <label htmlFor="code">Code</label>
            <CodeField id="code" />
            <ErrorNote error={error} />
            <button type="submit" disabled={busy}>
              {busy ? "Checking…" : "Sign in"}
            </button>
          </form>
        )}
        {step.kind === "enrol" && (
          <form onSubmit={code}>
            <h1>Set up your second factor</h1>
            <p>
              Signing in needs a code from an authenticator app as well as your password. Scan this
              QR code with the app (for example Google Authenticator, Microsoft Authenticator, or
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
              Key:{" "}
              <code data-testid="totp-secret">{step.secret.replace(/(.{4})(?=.)/g, "$1 ")}</code>
            </p>
            <label htmlFor="code">Code from the app</label>
            <CodeField id="code" />
            <ErrorNote error={error} />
            <button type="submit" disabled={busy}>
              {busy ? "Checking…" : "Confirm and sign in"}
            </button>
          </form>
        )}
      </div>
    </main>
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

const StepUpContext = createContext<<T>(action: () => Promise<T>) => Promise<T>>((action) =>
  action(),
);

/** `run(action)`: the action, with the step-up prompt when the API asks for it. */
export const useStepUp = () => useContext(StepUpContext);

export function StepUpProvider({ api, children }: { api: Api; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const resolver = useRef<(ok: boolean) => void>(undefined);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const confirm = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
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
  const run = useCallback(<T,>(action: () => Promise<T>) => withStepUp(action, confirm), [confirm]);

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
            <p>This action needs a fresh code from your authenticator app.</p>
            <label htmlFor="step-up-code">Code</label>
            <CodeField id="step-up-code" />
            <ErrorNote error={error} />
            <div className="buttons">
              <button type="submit" disabled={busy}>
                {busy ? "Checking…" : "Confirm"}
              </button>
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
