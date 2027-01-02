const TOKEN_STORAGE_KEY = "orca_console_token";

/**
 * Returns true when running as an installed Home Screen PWA (`display-mode: standalone`).
 * iOS Safari and standalone PWAs have isolated `localStorage` partitions, so `#token=`
 * must only be stripped in standalone mode.
 */
export function isStandaloneDisplayMode(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const mediaStandalone =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone =
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return mediaStandalone || iosStandalone;
}

/**
 * Extracts `token` from a URL hash fragment such as `#token=<CONSOLE_TOKEN>`.
 */
export function parseTokenFromHash(hash: string): string | null {
  if (!hash || !hash.startsWith("#")) {
    return null;
  }
  const params = new URLSearchParams(hash.slice(1));
  const raw = params.get("token");
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function stripTokenFromUrlHash(): void {
  const params = new URLSearchParams(window.location.hash.slice(1));
  params.delete("token");
  const remaining = params.toString();
  const nextUrl = `${window.location.pathname}${window.location.search}${remaining ? `#${remaining}` : ""}`;
  window.history.replaceState(null, "", nextUrl);
}

export function getToken(): string | null {
  try {
    const value = window.localStorage.getItem(TOKEN_STORAGE_KEY);
    return value && value.trim().length > 0 ? value : null;
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  const trimmed = token.trim();
  try {
    if (!trimmed) {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(TOKEN_STORAGE_KEY, trimmed);
  } catch {
    // Ignore storage quota/privacy-mode errors; caller can still use in-memory state.
  }
}

export function clearToken(): void {
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Reads `#token=<CONSOLE_TOKEN>` from `window.location.hash`, persists it to
 * `localStorage`, and strips `#token=` via `history.replaceState` ONLY when
 * `display-mode: standalone` is active.
 */
export function initTokenOnboarding(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  const hashToken = parseTokenFromHash(window.location.hash);
  if (hashToken) {
    setToken(hashToken);
    if (isStandaloneDisplayMode()) {
      stripTokenFromUrlHash();
    }
    return hashToken;
  }
  return getToken();
}
