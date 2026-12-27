export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function isStandaloneDisplayMode(): boolean {
  if (typeof window === "undefined") return false;
  const displayStandalone =
    window.matchMedia?.("(display-mode: standalone)")?.matches ?? false;
  const iosStandalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return displayStandalone || iosStandalone;
}

export function isIosInstallableBrowser(
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
  maxTouchPoints =
    typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints,
): boolean {
  if (isStandaloneDisplayMode()) return false;
  const isIosDevice =
    /iPhone|iPad|iPod/i.test(userAgent) ||
    (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
  return isIosDevice;
}

export function registerPwaServiceWorker(options?: {
  enabled?: boolean;
  swUrl?: string;
  reload?: () => void;
}): void {
  const enabled = options?.enabled ?? import.meta.env.PROD;
  const swUrl = options?.swUrl ?? "/sw.js";
  const reload = options?.reload ?? (() => window.location.reload());
  if (
    !enabled ||
    typeof window === "undefined" ||
    typeof navigator === "undefined" ||
    !("serviceWorker" in navigator)
  ) {
    return;
  }

  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  const onControllerChange = () => {
    if (!hadController || reloading) return;
    reloading = true;
    reload();
  };
  navigator.serviceWorker.addEventListener?.(
    "controllerchange",
    onControllerChange,
  );

  const register = () => {
    void navigator.serviceWorker
      .register(swUrl, { scope: "/" })
      .then((registration) => {
        const checkForUpdate = () => {
          void registration.update().catch(() => {});
        };
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") {
            checkForUpdate();
          }
        });
        window.addEventListener("online", checkForUpdate);
        window.addEventListener("english-reps:backend-ready", checkForUpdate);
      })
      .catch(() => {
        // Ignore service worker registration failures (e.g. private browsing restrictions).
      });
  };

  if (document.readyState === "complete") {
    register();
  } else {
    window.addEventListener("load", register, { once: true });
  }
}
