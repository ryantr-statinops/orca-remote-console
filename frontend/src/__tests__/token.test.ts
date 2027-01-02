import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearToken,
  getToken,
  initTokenOnboarding,
  isStandaloneDisplayMode,
  parseTokenFromHash,
} from "../services/token";

function mockMatchMedia(standalone: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: standalone && query === "(display-mode: standalone)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function setNavigatorStandalone(value: boolean | undefined): void {
  Object.defineProperty(window.navigator, "standalone", {
    configurable: true,
    get: () => value,
  });
}

describe("token onboarding (#token= standalone vs Safari replaceState)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
    mockMatchMedia(false);
    setNavigatorStandalone(undefined);
  });

  afterEach(() => {
    clearToken();
    vi.restoreAllMocks();
  });

  it("parses valid tokens from hash and ignores empty/missing values", () => {
    expect(parseTokenFromHash("#token=abc-123")).toBe("abc-123");
    expect(parseTokenFromHash("#foo=bar&token=%20trimmed%20")).toBe("trimmed");
    expect(parseTokenFromHash("#token=   ")).toBeNull();
    expect(parseTokenFromHash("#other=1")).toBeNull();
    expect(parseTokenFromHash("")).toBeNull();
  });

  it("keeps #token= in URL in Safari browser mode (does not call replaceState)", () => {
    window.history.replaceState(null, "", "/?tab=overview#token=safari-secret");
    const replaceSpy = vi.spyOn(window.history, "replaceState");

    expect(isStandaloneDisplayMode()).toBe(false);
    const token = initTokenOnboarding();

    expect(token).toBe("safari-secret");
    expect(getToken()).toBe("safari-secret");
    expect(replaceSpy).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("#token=safari-secret");
  });

  it("strips #token= via history.replaceState in display-mode: standalone", () => {
    mockMatchMedia(true);
    window.history.replaceState(null, "", "/?tab=fleet#token=pwa-secret&view=1");
    const replaceSpy = vi.spyOn(window.history, "replaceState");

    expect(isStandaloneDisplayMode()).toBe(true);
    const token = initTokenOnboarding();

    expect(token).toBe("pwa-secret");
    expect(getToken()).toBe("pwa-secret");
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(replaceSpy).toHaveBeenCalledWith(null, "", "/?tab=fleet#view=1");
    expect(window.location.hash).toBe("#view=1");
  });

  it("strips #token= completely when no other hash params exist in iOS standalone mode", () => {
    setNavigatorStandalone(true);
    window.history.replaceState(null, "", "/#token=ios-secret");
    const replaceSpy = vi.spyOn(window.history, "replaceState");

    expect(isStandaloneDisplayMode()).toBe(true);
    const token = initTokenOnboarding();

    expect(token).toBe("ios-secret");
    expect(getToken()).toBe("ios-secret");
    expect(replaceSpy).toHaveBeenCalledWith(null, "", "/");
    expect(window.location.hash).toBe("");
  });

  it("falls back to stored localStorage token when hash has no token", () => {
    window.localStorage.setItem("orca_console_token", "stored-token");
    window.history.replaceState(null, "", "/");

    expect(initTokenOnboarding()).toBe("stored-token");
  });
});
