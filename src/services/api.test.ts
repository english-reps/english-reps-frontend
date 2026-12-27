import { beforeEach, expect, it, vi } from "vitest";
import { ApiError, request, resetCsrf } from "./api";
beforeEach(() => resetCsrf());
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
it("bootstraps CSRF and includes cookies and cancellation without putting credentials in storage", async () => {
  const signal = new AbortController().signal;
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(json({ csrf_token: "csrf-1" }))
    .mockResolvedValueOnce(json({ saved: true }));
  vi.stubGlobal("fetch", fetcher);
  await request("/progress/events", {
    method: "POST",
    body: { event_id: "same-id" },
    signal,
  });
  expect(fetcher).toHaveBeenLastCalledWith(
    "/api/v1/progress/events",
    expect.objectContaining({
      credentials: "same-origin",
      signal,
      headers: expect.objectContaining({ "X-CSRF-Token": "csrf-1" }),
    }),
  );
  expect(localStorage.length).toBe(0);
});
it("reports structured errors and expires authentication after a private 401", async () => {
  const expired = vi.fn();
  window.addEventListener("english-reps:session-expired", expired);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      json(
        {
          error: { message: "請先登入", code: "unauthenticated" },
          request_id: "r-1",
        },
        401,
      ),
    ),
  );
  await expect(request("/progress")).rejects.toMatchObject({
    status: 401,
    code: "unauthenticated",
    requestId: "r-1",
  });
  expect(expired).toHaveBeenCalledOnce();
  window.removeEventListener("english-reps:session-expired", expired);
});
it("handles empty logout responses and malformed server pages", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(json({ csrf_token: "csrf" }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response("<html>bad gateway</html>", { status: 502 }),
      ),
  );
  await expect(
    request("/auth/logout", { method: "POST" }),
  ).resolves.toBeUndefined();
  await expect(request("/catalog/listening")).rejects.toMatchObject({
    status: 502,
    code: "upstream_unavailable",
    message: expect.stringContaining("HTTP 502"),
  });
});

it("dispatches upstream-unavailable event on Cloudflare 524 HTML responses", async () => {
  const listener = vi.fn();
  window.addEventListener("english-reps:upstream-unavailable", listener);
  try {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("<html>timeout</html>", { status: 524 }),
        ),
    );
    await expect(request("/auth/me")).rejects.toMatchObject({
      status: 524,
      code: "upstream_unavailable",
    });
    expect(listener).toHaveBeenCalledTimes(1);
    expect((listener.mock.calls[0][0] as CustomEvent).detail).toEqual({
      status: 524,
    });
  } finally {
    window.removeEventListener("english-reps:upstream-unavailable", listener);
  }
});

it("dispatches upstream-unavailable on GET network TypeError but not on POST network TypeError", async () => {
  const listener = vi.fn();
  window.addEventListener("english-reps:upstream-unavailable", listener);
  try {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValueOnce(json({ csrf_token: "csrf-1" }))
        .mockRejectedValueOnce(new TypeError("Failed to fetch")),
    );

    await expect(request("/health/ready")).rejects.toBeInstanceOf(TypeError);
    expect(listener).toHaveBeenCalledTimes(1);
    expect((listener.mock.calls[0][0] as CustomEvent).detail).toEqual({
      status: 0,
    });

    await expect(
      request("/progress/events", { method: "POST", body: { event_id: "1" } }),
    ).rejects.toBeInstanceOf(TypeError);
    expect(listener).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener("english-reps:upstream-unavailable", listener);
  }
});

it("dispatches upstream-unavailable on GET JSON 500 internal_error and 503 database_unavailable but not 429 auth_rate_limited", async () => {
  const listener = vi.fn();
  window.addEventListener("english-reps:upstream-unavailable", listener);
  try {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          json(
            { error: { code: "internal_error", message: "服務暫時無法使用。" } },
            500,
          ),
        )
        .mockResolvedValueOnce(
          json(
            {
              error: {
                code: "database_unavailable",
                message: "資料服務暫時無法使用。",
              },
            },
            503,
          ),
        )
        .mockResolvedValueOnce(
          json(
            { error: { code: "auth_rate_limited", message: "嘗試次數過多。" } },
            429,
          ),
        ),
    );

    await expect(request("/health/ready")).rejects.toMatchObject({
      status: 500,
      code: "internal_error",
    });
    await expect(request("/auth/me")).rejects.toMatchObject({
      status: 503,
      code: "database_unavailable",
    });
    await expect(request("/auth/me")).rejects.toMatchObject({
      status: 429,
      code: "auth_rate_limited",
    });

    expect(listener).toHaveBeenCalledTimes(2);
    expect((listener.mock.calls[0][0] as CustomEvent).detail).toEqual({
      status: 500,
    });
    expect((listener.mock.calls[1][0] as CustomEvent).detail).toEqual({
      status: 503,
    });
  } finally {
    window.removeEventListener("english-reps:upstream-unavailable", listener);
  }
});
