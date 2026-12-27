export const UPSTREAM_UNAVAILABLE_EVENT = "english-reps:upstream-unavailable";
export const BACKEND_READY_EVENT = "english-reps:backend-ready";
export const WAKE_CONFIG_CACHE_NAME = "english-reps-wake-config";

const WAKE_CONFIG_PATH = "/api-wake-config.json";
const VALID_WAKE_URL = /^https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/api\/v1\/health\/live$/;

let cachedWakeUrl: string | undefined;
let wakeUrlRequest: Promise<string> | undefined;
let inFlightWake: Promise<boolean> | undefined;
let wakeStateEpoch = 0;

export function isGatewayStatus(status: number): boolean {
  return (
    status === 408 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    (status >= 520 && status <= 530)
  );
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

export function getWakeErrorStatus(error: unknown): number | null {
  if (isAbortError(error)) return null;
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof (error as { status: unknown }).status === "number"
  ) {
    const code =
      "code" in error ? (error as { code?: unknown }).code : undefined;
    if (code === "gemini_not_configured" || code === "auth_rate_limited") {
      return null;
    }
    const status = (error as { status: number }).status;
    return isGatewayStatus(status) ? status : null;
  }
  return 0;
}

export function withTimeoutSignal(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
): {
  signal: AbortSignal;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => {
    window.clearTimeout(timer);
    controller.abort();
  };
  const timer = window.setTimeout(() => {
    if (!parentSignal?.aborted) {
      timedOut = true;
      controller.abort();
    }
  }, timeoutMs);
  if (parentSignal) {
    if (parentSignal.aborted) {
      window.clearTimeout(timer);
      controller.abort();
    } else {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      window.clearTimeout(timer);
      parentSignal?.removeEventListener("abort", onParentAbort);
    },
  };
}

function parseValidWakeUrl(data: unknown): string {
  const raw =
    typeof data === "object" && data !== null && "wake_url" in data
      ? (data as { wake_url?: unknown }).wake_url
      : undefined;
  const value = typeof raw === "string" ? raw.trim() : "";
  return VALID_WAKE_URL.test(value) ? value : "";
}

async function readPersistedWakeUrl(): Promise<string> {
  if (typeof caches === "undefined") return "";
  try {
    const cache = await caches.open(WAKE_CONFIG_CACHE_NAME);
    const response = await cache.match(WAKE_CONFIG_PATH);
    if (!response) return "";
    return parseValidWakeUrl(await response.json());
  } catch {
    return "";
  }
}

async function writePersistedWakeUrl(wakeUrl: string): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    const cache = await caches.open(WAKE_CONFIG_CACHE_NAME);
    if (wakeUrl) {
      await cache.put(
        WAKE_CONFIG_PATH,
        new Response(JSON.stringify({ wake_url: wakeUrl }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    } else {
      await cache.delete(WAKE_CONFIG_PATH);
    }
  } catch {
    // Ignore CacheStorage write failures (e.g. private mode or quota restrictions).
  }
}

async function fetchWakeUrlFromNetwork(
  epoch: number,
  signal?: AbortSignal,
): Promise<string> {
  try {
    const response = await fetch(WAKE_CONFIG_PATH, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) {
      if (response.status === 404 && epoch === wakeStateEpoch) {
        cachedWakeUrl = "";
        await writePersistedWakeUrl("");
      }
      return "";
    }
    const valid = parseValidWakeUrl(await response.json());
    if (epoch === wakeStateEpoch) {
      cachedWakeUrl = valid;
      await writePersistedWakeUrl(valid);
    }
    return valid;
  } catch {
    return "";
  }
}

export function resetWakeState() {
  wakeStateEpoch++;
  cachedWakeUrl = undefined;
  wakeUrlRequest = undefined;
  inFlightWake = undefined;
  if (typeof caches !== "undefined") {
    void caches.delete(WAKE_CONFIG_CACHE_NAME).catch(() => undefined);
  }
}

export async function loadWakeUrl(signal?: AbortSignal): Promise<string> {
  if (cachedWakeUrl !== undefined) return cachedWakeUrl;
  if (!wakeUrlRequest) {
    const epoch = wakeStateEpoch;
    wakeUrlRequest = (async () => {
      const persisted = await readPersistedWakeUrl();
      if (persisted) {
        if (epoch === wakeStateEpoch) cachedWakeUrl = persisted;
        return persisted;
      }
      if (signal?.aborted) return "";
      return fetchWakeUrlFromNetwork(epoch, signal);
    })().finally(() => {
      if (epoch === wakeStateEpoch) wakeUrlRequest = undefined;
    });
  }
  return wakeUrlRequest;
}

export async function refreshWakeUrl(signal?: AbortSignal): Promise<string> {
  return fetchWakeUrlFromNetwork(wakeStateEpoch, signal);
}

export async function triggerDirectWake(signal?: AbortSignal): Promise<boolean> {
  const wakeUrl = await loadWakeUrl(signal);
  if (!wakeUrl || signal?.aborted) return false;
  if (!inFlightWake) {
    inFlightWake = fetch(wakeUrl, {
      method: "GET",
      mode: "no-cors",
      cache: "no-store",
      credentials: "omit",
      signal,
    })
      .then(() => true)
      .catch(() => false)
      .finally(() => {
        inFlightWake = undefined;
      });
  }
  return inFlightWake;
}

export function sleepAbortable(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
