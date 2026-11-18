// Where focus goes when the control that had it disappears (WCAG 2.4.3; plan P10.5). Many actions
// in the console replace the button that ran them: "Correct…" becomes a form, a form's Cancel
// brings the button back, "Remove" takes its row away, "Submit for approval" is gone once
// submitted, a button is disabled while its request runs. The browser then drops focus to the
// page's <body>, and a keyboard or screen-reader user has to start again from the top.
//
// So, inside the page's main region: remember where focus was. When that element is removed,
// move focus to the first control that now stands at or after its place, so a form that replaced
// a button gets the focus, and a button that came back gets it again; failing that, to the
// nearest one before it. When the element was only disabled, give it focus back once it is
// enabled. Nothing happens when focus is anywhere but <body>, so a page that moves focus itself,
// a dialog, or the reader clicking elsewhere always wins.

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

const usable = (el: Element): el is HTMLElement =>
  el instanceof HTMLElement &&
  el.isConnected &&
  !el.matches(":disabled") &&
  el.closest("[inert], [hidden]") === null &&
  el.getClientRects().length > 0;

const nothingFocused = () =>
  document.activeElement === null || document.activeElement === document.body;

/** Focusable elements in `root` after `anchor` (not inside it), or all of them without one. */
function after(root: Element, anchor: Element | null): HTMLElement[] {
  return [...root.querySelectorAll(FOCUSABLE)].filter(
    (el): el is HTMLElement =>
      usable(el) &&
      (anchor === null ||
        (anchor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) &&
      !(anchor?.contains(el) ?? false),
  );
}

/** Keeps focus in `main` when the focused control goes away. Returns a function that stops it. */
export function keepFocus(main: HTMLElement): () => void {
  // The focused element and its ancestors up to `main`, each with the sibling before it then.
  let chain: { el: Element; before: Element | null }[] = [];
  let lost = false;

  const onFocusIn = (e: FocusEvent) => {
    const el = e.target;
    if (!(el instanceof Element) || !main.contains(el) || el === main) return;
    chain = [];
    for (let n: Element | null = el; n !== null && n !== main; n = n.parentElement) {
      chain.push({ el: n, before: n.previousElementSibling });
    }
    chain.push({ el: main, before: null });
    lost = false;
  };

  const onFocusOut = (e: FocusEvent) => {
    if (e.relatedTarget !== null || chain[0]?.el !== e.target) return;
    // After the browser settles: removed or disabled means lost; otherwise the reader moved on.
    setTimeout(() => {
      const el = chain[0]?.el;
      if (el === undefined || e.target !== el) return;
      if (!el.isConnected || el.matches(":disabled")) lost = true;
      else if (nothingFocused()) chain = [];
    });
  };

  const rescue = () => {
    const first = chain[0];
    if (first === undefined || !nothingFocused()) return;
    if (first.el.isConnected) {
      // Disabled while its request ran, and enabled again.
      if (lost && usable(first.el)) {
        first.el.focus();
        lost = false;
      }
      return;
    }
    // Removed: the nearest ancestor still in the page, and what now stands where it was.
    for (let i = 1; i < chain.length; i++) {
      const level = chain[i] as (typeof chain)[number];
      if (!level.el.isConnected) continue;
      const prev = chain[i - 1] as (typeof chain)[number];
      const anchor =
        prev.before?.isConnected && prev.before.parentElement === level.el ? prev.before : null;
      const next = after(level.el, anchor)[0];
      if (next !== undefined) {
        next.focus();
        return;
      }
      // Nothing after it here: look further on, from this level's place in its parent.
      for (let j = i + 1; j < chain.length; j++) {
        const outer = chain[j] as (typeof chain)[number];
        const onward = after(outer.el, (chain[j - 1] as (typeof chain)[number]).el)[0];
        if (onward !== undefined) {
          onward.focus();
          return;
        }
      }
      // Nothing after it at all, so every control left comes before it: the nearest of them.
      after(main, null).at(-1)?.focus();
      return;
    }
  };

  const observer = new MutationObserver(rescue);
  observer.observe(main, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["disabled", "hidden", "inert"],
  });
  document.addEventListener("focusin", onFocusIn);
  document.addEventListener("focusout", onFocusOut);
  return () => {
    observer.disconnect();
    document.removeEventListener("focusin", onFocusIn);
    document.removeEventListener("focusout", onFocusOut);
  };
}

/**
 * After a change of page without a reload, focus its heading, as a page load would put a screen
 * reader at the top (WCAG 2.4.3). Not when a control inside the page still has focus, such as a
 * settings tab the reader just chose.
 */
export function focusPageHeading(main: HTMLElement): void {
  const active = document.activeElement;
  if (active !== null && active !== document.body && active !== main && main.contains(active)) {
    return;
  }
  const target = main.querySelector<HTMLElement>("h1") ?? main;
  if (target !== main) target.tabIndex = -1;
  target.focus({ preventScroll: true });
}
