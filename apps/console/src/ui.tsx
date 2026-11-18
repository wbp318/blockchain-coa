// Small shared pieces: in-app links, error notes, page titles.
import {
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { ApiError } from "./api.ts";
import { STATE_LABELS, STATE_TONE } from "./labels.ts";
import { navigate } from "./router.ts";

/** A link that changes the page without reloading; new tabs and downloads work as usual. */
export function Link({
  href,
  onClick,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
      return;
    if (rest.target !== undefined || rest.download !== undefined) return;
    e.preventDefault();
    navigate(href);
  };
  return <a href={href} {...rest} onClick={click} />;
}

/** The first letter in capitals, for messages the API writes in lower case. */
export const sentence = (s: string) => (s === "" ? s : s[0]?.toUpperCase() + s.slice(1));

/** What went wrong, in words, with the request id support needs. */
export function ErrorNote({ error }: { error: unknown }) {
  if (error === undefined || error === null) return null;
  const e = error instanceof ApiError ? error : undefined;
  const text = e
    ? sentence(e.detail ?? e.title)
    : error instanceof Error
      ? error.message
      : String(error);
  return (
    <div className="error" role="alert">
      <p>{text.endsWith(".") ? text : `${text}.`}</p>
      {e?.requestId && <p className="reference">Reference for support: {e.requestId}</p>}
    </div>
  );
}

export function usePageTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · Lab console`;
  }, [title]);
}

export function Page({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  usePageTitle(title);
  return (
    <>
      <div className="page-head">
        <h1>{title}</h1>
        {actions && <div className="actions">{actions}</div>}
      </div>
      {children}
    </>
  );
}

/** Data from the API for a page: loading, then the data or the error; `reload` fetches again. */
export function useLoad<T>(load: () => Promise<T>, deps: readonly unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: unknown; loading: boolean }>({
    loading: true,
  });
  const [tick, setTick] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the caller lists what the load reads
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    load().then(
      (data) => live && setState({ data, loading: false }),
      (error: unknown) => live && setState({ error, loading: false }),
    );
    return () => {
      live = false;
    };
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

/** A state in words, coloured by what it means for the reader. */
export function StateBadge({ state }: { state: string }) {
  return (
    <span className={`badge tone-${STATE_TONE[state] ?? "plain"}`}>
      {STATE_LABELS[state] ?? state}
    </span>
  );
}

/**
 * A hash or address, shortened for reading, whole for copying and for screen readers: the short
 * form is shown and cannot be selected, the whole value is read out and is what a selection
 * copies (WCAG 1.3.1). The tooltip has it too, for a mouse.
 */
export function Hash({ value }: { value: string | null | undefined }) {
  if (!value) return null;
  if (value.length <= 20) return <code className="hash">{value}</code>;
  return (
    <code className="hash" title={value}>
      <span className="short" aria-hidden="true">
        {value.slice(0, 10)}…{value.slice(-8)}
      </span>
      <span className="visually-hidden">{value}</span>
    </code>
  );
}

/** How many rows a list shows, said when it changes, as after a search (WCAG 4.1.3). */
export function Shown({
  loading,
  count,
  noun,
}: {
  loading: boolean;
  count: number;
  /** Singular and plural. */
  noun: readonly [string, string];
}) {
  return (
    <p role="status" className="visually-hidden">
      {loading
        ? ""
        : count === 0
          ? `No ${noun[1]} shown.`
          : `Showing ${count} ${count === 1 ? noun[0] : noun[1]}.`}
    </p>
  );
}

/** A ref that takes the focus when its element appears: the heading of a form just opened. */
export function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.tabIndex < 0 && !el.hasAttribute("tabindex")) el.tabIndex = -1;
    el.focus();
  }, []);
  return ref;
}
