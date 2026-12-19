// The lab console (spec 9.1): sign in, then the sections the user's roles work in.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Api, ApiError, createApi } from "./api.ts";
import { focusPageHeading, keepFocus } from "./focus.ts";
import { AccountPage } from "./pages/account.tsx";
import { AuditPage } from "./pages/audit.tsx";
import { CoaList, CoaPage, NewCoa } from "./pages/coas.tsx";
import { DashboardPage } from "./pages/dashboard.tsx";
import { EvidenceLeaf, EvidenceList } from "./pages/evidence.tsx";
import { IntakeDetail, IntakeList, NewIntake } from "./pages/intakes.tsx";
import { SettingsPage } from "./pages/settings.tsx";
import { ROLE_NAMES, sectionsFor } from "./roles.ts";
import { type Route, sectionOf, useRoute } from "./router.ts";
import { type Me, SignIn, SignInAgain, StepUpProvider } from "./session.tsx";
import { SessionWarning } from "./session-warning.tsx";
import { ErrorNote, Link, Page } from "./ui.tsx";

export function App({ api: given }: { api?: Api }) {
  const [me, setMe] = useState<Me | null>();
  const [failure, setFailure] = useState<unknown>();
  // An API call that finds the session over asks the user to sign in again, over the page.
  const [expired, setExpired] = useState(false);
  const api = useMemo(
    () => given ?? createApi({ onUnauthorized: () => setExpired(true) }),
    [given],
  );
  const load = useCallback(() => {
    setFailure(undefined);
    api.get<Me>("/api/v1/auth/me").then(setMe, (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) setMe(null);
      else setFailure(e);
    });
  }, [api]);
  useEffect(load, [load]);
  const route = useRoute();

  if (failure !== undefined) {
    return (
      <main className="sign-in" id="main">
        <div className="sign-in-card">
          <h1>The console could not start</h1>
          <ErrorNote error={failure} />
          <button type="button" onClick={load}>
            Try again
          </button>
        </div>
      </main>
    );
  }
  if (me === undefined) return <p className="loading">Loading…</p>;
  if (me === null) return <SignIn api={api} onSignedIn={load} />;
  const signedOut = () => {
    setExpired(false);
    setMe(null);
  };
  return (
    <StepUpProvider api={api}>
      {/* Another user signing in over an expired session gets a fresh console. */}
      <Shell
        key={me.userId}
        api={api}
        me={me}
        route={route}
        onSignedOut={signedOut}
        onChanged={load}
      />
      <SessionWarning
        api={api}
        expiresAt={me.sessionExpiresAt}
        onExtended={load}
        onSignOut={() => {
          void api.post("/api/v1/auth/logout").finally(signedOut);
        }}
      />
      {expired && (
        <SignInAgain
          api={api}
          onSignedIn={() => {
            setExpired(false);
            load();
          }}
          onSignOut={signedOut}
        />
      )}
    </StepUpProvider>
  );
}

export function Shell({
  api,
  me,
  route,
  onSignedOut,
  onChanged = () => {},
}: {
  api: Api;
  me: Me;
  route: Route;
  onSignedOut: () => void;
  /** The organization or the user changed: read them again. */
  onChanged?: () => void;
}) {
  const sections = sectionsFor(me.roles);
  const current = sectionOf(route);
  const main = useRef<HTMLElement>(null);
  useEffect(() => (main.current ? keepFocus(main.current) : undefined), []);
  // A new page: focus its heading (not on the first load, where the browser starts at the top).
  const shown = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the page changes
  useLayoutEffect(() => {
    if (!shown.current) {
      shown.current = true;
      return;
    }
    if (main.current) focusPageHeading(main.current);
  }, [route]);
  const signOut = async () => {
    try {
      await api.post("/api/v1/auth/logout");
    } finally {
      onSignedOut();
    }
  };
  return (
    <div className="shell">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="top">
        <p className="brand">
          <span className="mark" aria-hidden="true">
            ◆
          </span>{" "}
          Lab console
        </p>
        <p className="org" data-testid="org-name">
          {me.org.name}
        </p>
        <div className="who">
          <span className="email">{me.email}</span>
          <span className="roles">{me.roles.map((r) => ROLE_NAMES[r] ?? r).join(", ")}</span>
          <Link href="/account" aria-current={route.name === "account" ? "page" : undefined}>
            Your account
          </Link>
          <button type="button" className="secondary small" onClick={signOut}>
            Sign out
          </button>
        </div>
      </header>
      <nav className="side" aria-label="Sections">
        <ul>
          {sections.map((s) => (
            <li key={s.id}>
              <Link href={s.path} aria-current={current === s.id ? "page" : undefined}>
                {s.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <main id="main" className="content" ref={main} tabIndex={-1}>
        <Content api={api} me={me} route={route} onChanged={onChanged} />
      </main>
    </div>
  );
}

function Content({
  api,
  me,
  route,
  onChanged,
}: {
  api: Api;
  me: Me;
  route: Route;
  onChanged: () => void;
}) {
  switch (route.name) {
    case "intakes":
      return <IntakeList api={api} me={me} />;
    case "intake-new":
      return <NewIntake api={api} me={me} />;
    case "intake":
      return <IntakeDetail key={route.id} api={api} me={me} id={route.id} />;
    case "coas":
      return <CoaList api={api} me={me} />;
    case "coa-new":
      return <NewCoa api={api} me={me} />;
    case "coa":
      return <CoaPage key={route.id} api={api} me={me} id={route.id} />;
    case "evidence":
      return <EvidenceList api={api} />;
    case "evidence-leaf":
      return <EvidenceLeaf key={route.hash} api={api} hash={route.hash} />;
    case "dashboard":
      return <DashboardPage api={api} me={me} />;
    case "audit":
      return <AuditPage api={api} me={me} />;
    case "account":
      return <AccountPage api={api} me={me} />;
    case "settings":
      return <SettingsPage api={api} me={me} tab={route.tab} onChanged={onChanged} />;
    case "missing":
      return (
        <Page title="Page not found">
          <p>
            There is nothing at this address. <Link href="/">Go to the dashboard</Link>.
          </p>
        </Page>
      );
    default:
      return (
        <Page title="Not built yet">
          <p>This part of the console is still being built.</p>
        </Page>
      );
  }
}
