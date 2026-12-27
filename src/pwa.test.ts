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

  const addedWindowListeners: Array<[string, EventListenerOrEventListenerObject]> = [];
  const addedDocListeners: Array<[string, EventListenerOrEventListenerObject]> = [];
  const origWindowAdd = window.addEventListener.bind(window);
  const origDocAdd = document.addEventListener.bind(document);

  beforeEach(() => {
    addedWindowListeners.length = 0;
    addedDocListeners.length = 0;
    vi.spyOn(window, "addEventListener").mockImplementation(
      (
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | AddEventListenerOptions,
      ) => {
        if (type === "online" || type === "english-reps:backend-ready" || type === "load") {
          addedWindowListeners.push([type, listener]);
        }
        origWindowAdd(type, listener, options);
      },
    );
    vi.spyOn(document, "addEventListener").mockImplementation(
      (
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | AddEventListenerOptions,
      ) => {
        if (type === "visibilitychange") {
          addedDocListeners.push([type, listener]);
        }
        origDocAdd(type, listener, options);
      },
    );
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
    for (const [type, listener] of addedWindowListeners) {
      window.removeEventListener(type, listener);
    }
    for (const [type, listener] of addedDocListeners) {
      document.removeEventListener(type, listener);
    }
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

  it("does not reload on controllerchange during initial SW install", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    const register = vi.fn().mockResolvedValue({ update });
    const listeners = new Map<string, EventListener[]>();
    const addEventListener = vi.fn(
      (type: string, listener: EventListener) => {
        const list = listeners.get(type) ?? [];
        list.push(listener);
        listeners.set(type, list);
      },
    );

    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { controller: null, register, addEventListener },
    });
    const reloadInitial = vi.fn();
    registerPwaServiceWorker({ enabled: true, reload: reloadInitial });
    await Promise.resolve();
    for (const cb of listeners.get("controllerchange") ?? []) {
      cb(new Event("controllerchange"));
    }
    expect(reloadInitial).not.toHaveBeenCalled();
  });

  it("reloads once on controllerchange when already controlled, and updates on online/backend-ready", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    const register = vi.fn().mockResolvedValue({ update });
    const listeners = new Map<string, EventListener[]>();
    const addEventListener = vi.fn(
      (type: string, listener: EventListener) => {
        const list = listeners.get(type) ?? [];
        list.push(listener);
        listeners.set(type, list);
      },
    );

    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        controller: {} as ServiceWorker,
        register,
        addEventListener,
      },
    });
    const reloadUpdate = vi.fn();
    registerPwaServiceWorker({ enabled: true, reload: reloadUpdate });
    await Promise.resolve();

    for (const cb of listeners.get("controllerchange") ?? []) {
      cb(new Event("controllerchange"));
      cb(new Event("controllerchange"));
    }
    expect(reloadUpdate).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("english-reps:backend-ready"));
    expect(update).toHaveBeenCalledTimes(2);
  });
});
