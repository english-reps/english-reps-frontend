import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import {
  getWakeErrorStatus,
  isGatewayStatus,
  loadWakeUrl,
  refreshWakeUrl,
  resetWakeState,
  triggerDirectWake,
  WAKE_CONFIG_CACHE_NAME,
} from "./wake";

function createMemoryCaches() {
  const buckets = new Map<string, Map<string, Response>>();
  const getBucket = (name: string) => {
    let bucket = buckets.get(name);
    if (!bucket) {
      bucket = new Map();
      buckets.set(name, bucket);
    }
    return bucket;
  };
  return {
    async open(name: string) {
      const bucket = getBucket(name);
      return {
        async match(request: RequestInfo | URL) {
          const key = typeof request === "string" ? request : request.toString();
          return bucket.get(key)?.clone();
        },
        async put(request: RequestInfo | URL, response: Response) {
          const key = typeof request === "string" ? request : request.toString();
          bucket.set(key, response.clone());
        },
        async delete(request: RequestInfo | URL) {
          const key = typeof request === "string" ? request : request.toString();
          return bucket.delete(key);
        },
      };
    },
    async delete(name: string) {
      return buckets.delete(name);
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetWakeState();
});

it("loads and validates HTTPS wake_url from /api-wake-config.json and caches it", async () => {
  const fetcher = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        wake_url:
          "https://english-reps-api-staging-uvmg.onrender.com/api/v1/health/live",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ),
  );
  vi.stubGlobal("fetch", fetcher);

  await expect(loadWakeUrl()).resolves.toBe(
    "https://english-reps-api-staging-uvmg.onrender.com/api/v1/health/live",
  );
  await expect(loadWakeUrl()).resolves.toBe(
    "https://english-reps-api-staging-uvmg.onrender.com/api/v1/health/live",
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("rejects non-HTTPS or unexpected paths in wake_url", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ wake_url: "http://api:8000/api/v1/health/live" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  await expect(loadWakeUrl()).resolves.toBe("");
});

it("sends a credential-free no-cors wake request and deduplicates concurrent triggers", async () => {
  let resolveWake!: (value: Response) => void;
  const wakePromise = new Promise<Response>((resolve) => {
    resolveWake = resolve;
  });
  const fetcher = vi.fn((input: string) => {
    if (input === "/api-wake-config.json") {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            wake_url:
              "https://english-reps-api-staging-uvmg.onrender.com/api/v1/health/live",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    return wakePromise;
  });
  vi.stubGlobal("fetch", fetcher);

  const first = triggerDirectWake();
  const second = triggerDirectWake();
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(fetcher).toHaveBeenLastCalledWith(
    "https://english-reps-api-staging-uvmg.onrender.com/api/v1/health/live",
    expect.objectContaining({
      method: "GET",
      mode: "no-cors",
      cache: "no-store",
      credentials: "omit",
    }),
  );

  resolveWake(new Response(null, { status: 200 }));
  await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
});

it("treats transient proxy/server 408/429/500/502-504/520-530 responses as gateway statuses", () => {
  for (const status of [
    408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530,
  ]) {
    expect(isGatewayStatus(status)).toBe(true);
  }
  for (const status of [200, 400, 401, 403, 404, 422]) {
    expect(isGatewayStatus(status)).toBe(false);
  }
});

it("maps wakeable errors properly in getWakeErrorStatus", () => {
  expect(getWakeErrorStatus(new ApiError(524, "timeout"))).toBe(524);
  expect(
    getWakeErrorStatus(new ApiError(503, "db down", "database_unavailable")),
  ).toBe(503);
  expect(
    getWakeErrorStatus(new ApiError(500, "internal", "internal_error")),
  ).toBe(500);
  expect(
    getWakeErrorStatus(
      new ApiError(429, "proxy rate limit", "upstream_unavailable"),
    ),
  ).toBe(429);
  expect(
    getWakeErrorStatus(
      new ApiError(429, "too many attempts", "auth_rate_limited"),
    ),
  ).toBeNull();
  expect(
    getWakeErrorStatus(new ApiError(503, "no key", "gemini_not_configured")),
  ).toBeNull();
  expect(getWakeErrorStatus(new ApiError(404, "not found"))).toBeNull();
  expect(getWakeErrorStatus(new TypeError("Failed to fetch"))).toBe(0);
  expect(
    getWakeErrorStatus(new DOMException("aborted", "AbortError")),
  ).toBeNull();
});

it("persists wake_url in CacheStorage and wakes directly without re-fetching /api-wake-config.json", async () => {
  const originalCaches = Object.getOwnPropertyDescriptor(globalThis, "caches");
  const wakeUrl =
    "https://english-reps-api-staging-uvmg.onrender.com/api/v1/health/live";
  const memoryCaches = createMemoryCaches();
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: memoryCaches,
  });

  try {
    const refreshFetcher = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ wake_url: wakeUrl }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", refreshFetcher);
    await expect(refreshWakeUrl()).resolves.toBe(wakeUrl);

    const cache = await memoryCaches.open(WAKE_CONFIG_CACHE_NAME);
    const saved = await cache.match("/api-wake-config.json");
    expect(saved).toBeDefined();
    expect(await saved!.json()).toEqual({ wake_url: wakeUrl });

    // Simulate a fresh PWA cold start: clear in-memory state only, keep CacheStorage entry.
    const freshCaches = createMemoryCaches();
    const freshCache = await freshCaches.open(WAKE_CONFIG_CACHE_NAME);
    await freshCache.put(
      "/api-wake-config.json",
      new Response(JSON.stringify({ wake_url: wakeUrl }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    Object.defineProperty(globalThis, "caches", {
      configurable: true,
      value: createMemoryCaches(),
    });
    resetWakeState();
    Object.defineProperty(globalThis, "caches", {
      configurable: true,
      value: freshCaches,
    });

    const coldStartFetcher = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", coldStartFetcher);

    await expect(triggerDirectWake()).resolves.toBe(true);
    expect(coldStartFetcher).toHaveBeenCalledTimes(1);
    expect(coldStartFetcher).toHaveBeenCalledWith(
      wakeUrl,
      expect.objectContaining({
        method: "GET",
        mode: "no-cors",
        cache: "no-store",
        credentials: "omit",
      }),
    );
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  } finally {
    if (originalCaches) {
      Object.defineProperty(globalThis, "caches", originalCaches);
    } else {
      Reflect.deleteProperty(globalThis, "caches");
    }
  }
});
