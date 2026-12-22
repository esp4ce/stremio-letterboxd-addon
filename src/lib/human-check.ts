/**
 * The human check some backend routes ask for (Cloudflare Turnstile): a token its widget gives
 * this page, good for one request. Off, with no script loaded, until
 * NEXT_PUBLIC_TURNSTILE_SITE_KEY is set.
 * https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/
 */
const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/** A person may have a challenge to answer: they are left the time to. */
const TOKEN_TIMEOUT_MS = 120_000;
/** The width of the widget at its normal size; a narrower host gets the compact one. */
const NORMAL_WIDGET_WIDTH = 300;

/** The parts of the widget's API this page uses. */
interface Turnstile {
  render(container: string, params: Record<string, unknown>): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let loading: Promise<Turnstile> | null = null;
let widgets = 0;

/** Loads the widget's script once; a failed load is tried again on the next request. */
function loadTurnstile(): Promise<Turnstile> {
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile did not load")));
    script.onerror = () => reject(new Error("Turnstile did not load"));
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

/**
 * A fresh token for one request, or undefined when the check is off or could not be made: the
 * request then goes without one, and the backend says whether it wanted it.
 *
 * The widget stays out of sight unless Cloudflare wants an answer from the person. It then shows
 * inside `host`, next to the button that was pressed, or at the bottom of the page without one. A
 * dialog must give a host: the page behind it cannot be clicked.
 */
export async function humanToken(host?: HTMLElement | null): Promise<string | undefined> {
  if (!SITE_KEY) return undefined;

  let turnstile: Turnstile;
  try {
    turnstile = await loadTurnstile();
  } catch {
    return undefined;
  }

  const container = document.createElement("div");
  container.id = `human-check-${++widgets}`;
  if (!host) container.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:1000";
  (host ?? document.body).appendChild(container);
  const room = host ? host.clientWidth : window.innerWidth;

  // Out of sight until Cloudflare wants an answer: the widget is then brought into view.
  const reveal = new ResizeObserver(() => {
    if (container.offsetHeight > 0) container.scrollIntoView({ block: "nearest", behavior: "smooth" });
  });
  reveal.observe(container);

  let widgetId: string | undefined;
  let timer: number | undefined;
  try {
    return await new Promise<string | undefined>((resolve) => {
      timer = window.setTimeout(() => resolve(undefined), TOKEN_TIMEOUT_MS);
      widgetId = turnstile.render(`#${container.id}`, {
        sitekey: SITE_KEY,
        appearance: "interaction-only",
        // The site is dark unless the visitor chose light with the header toggle (globals.css).
        theme: document.documentElement.dataset.theme === "light" ? "light" : "dark",
        size: room < NORMAL_WIDGET_WIDTH ? "compact" : "normal",
        callback: (token: string) => resolve(token),
        "error-callback": () => resolve(undefined),
      });
    });
  } catch {
    return undefined;
  } finally {
    window.clearTimeout(timer);
    reveal.disconnect();
    if (widgetId !== undefined) turnstile.remove(widgetId);
    container.remove();
  }
}

/** What to tell a person the backend refused for the human check, by error code; null for any other refusal. */
export function humanCheckMessage(code: string | undefined): string | null {
  return code === "HUMAN_CHECK_REQUIRED" || code === "HUMAN_CHECK_FAILED"
    ? "We could not verify your browser. Reload the page and try again."
    : null;
}
