import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isIosInstallableBrowser,
  isStandaloneDisplayMode,
  registerPwaServiceWorker,
} from "./pwa";

describe("pwa helpers", () => {
  const originalMatchMedia = window.matchMedia;
  const originalServiceWorker = navigator.serviceWorker;
  const originalVisibilityState = Object.getOwnPropertyDescriptor(
    document,
    "visibilityState",
  );
  const originalReadyState = Object.getOwnPropertyDescriptor(
    document,
    "readyState",
  );

  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: false }),
    });
    Object.defineProperty(navigator, "standalone", {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(document, "readyState", {
      configurable: true,
      value: "complete",
    });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: originalMatchMedia,
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: originalServiceWorker,
    });
    if (originalVisibilityState) {
      Object.defineProperty(document, "visibilityState", originalVisibilityState);
    }
    if (originalReadyState) {
      Object.defineProperty(document, "readyState", originalReadyState);
    }
  });

  it("detects standalone display mode via matchMedia or navigator.standalone", () => {
    expect(isStandaloneDisplayMode()).toBe(false);

    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });
    expect(isStandaloneDisplayMode()).toBe(true);

    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: false }),
    });
    Object.defineProperty(navigator, "standalone", {
      configurable: true,
      value: true,
    });
    expect(isStandaloneDisplayMode()).toBe(true);
  });

  it("distinguishes iOS/iPadOS browsers from Android, desktop, and standalone mode", () => {
    const iphoneUa =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";
    const ipadDesktopUa =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
    const androidUa =
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0";
    const desktopUa =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0";

    expect(isIosInstallableBrowser(iphoneUa, 5)).toBe(true);
    expect(isIosInstallableBrowser(ipadDesktopUa, 5)).toBe(true);
    expect(isIosInstallableBrowser(ipadDesktopUa, 0)).toBe(false);
    expect(isIosInstallableBrowser(androidUa, 5)).toBe(false);
    expect(isIosInstallableBrowser(desktopUa, 0)).toBe(false);

    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });
    expect(isIosInstallableBrowser(iphoneUa, 5)).toBe(false);
  });

  it("does nothing when disabled", () => {
    const register = vi.fn();
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { register },
    });

    registerPwaServiceWorker({ enabled: false });
    expect(register).not.toHaveBeenCalled();
  });

  it("registers /sw.js with root scope and checks for updates on visibilitychange", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    const register = vi.fn().mockResolvedValue({ update });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { register },
    });

    registerPwaServiceWorker({ enabled: true });
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/" });

    await Promise.resolve();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(update).toHaveBeenCalledTimes(1);
  });
});
