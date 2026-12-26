import { useEffect, useRef, useState } from "react";
import type { Category } from "../domain/types";
import { errorMessage, request } from "./api";
import {
  BACKEND_READY_EVENT,
  UPSTREAM_UNAVAILABLE_EVENT,
  withTimeoutSignal,
} from "./wake";

const CATALOG_BOOT_TIMEOUT_MS = 10_000;

async function loadFallback<T>(category: Category): Promise<T[]> {
  if (category === "listening") {
    const data = await import("../../data/listening.js");
    return data.default.entries as unknown as T[];
  }
  if (category === "reading") {
    const data = await import("../../data/reading.json");
    return data.default.entries as unknown as T[];
  }
  const data = await import("../../data/vocabulary.json");
  return data.default.entries as unknown as T[];
}

export function useCatalog<T>(category: Category) {
  const [entries, setEntries] = useState<T[]>([]),
    [error, setError] = useState(""),
    [offline, setOffline] = useState(false),
    [loading, setLoading] = useState(true),
    [version, setVersion] = useState(0);
  const needsRecovery = useRef(false);
  const entriesRef = useRef<T[]>(entries);
  entriesRef.current = entries;
  needsRecovery.current = offline || Boolean(error);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = withTimeoutSignal(
      controller.signal,
      CATALOG_BOOT_TIMEOUT_MS,
    );
    setLoading(true);
    setError("");
    setOffline(false);
    request<{ entries: T[] }>(`/catalog/${category}`, {
      signal: timeout.signal,
    })
      .then((result) => {
        if (!controller.signal.aborted) {
          setEntries(result.entries);
          setOffline(false);
        }
      })
      .catch(async (apiError) => {
        if (controller.signal.aborted) return;
        if (timeout.didTimeout()) {
          window.dispatchEvent(
            new CustomEvent(UPSTREAM_UNAVAILABLE_EVENT, {
              detail: { status: 0 },
            }),
          );
        }
        try {
          const fallback = await loadFallback<T>(category);
          if (!controller.signal.aborted) {
            setEntries(fallback);
            setOffline(true);
          }
        } catch {
          if (!controller.signal.aborted) setError(errorMessage(apiError));
        }
      })
      .finally(() => {
        timeout.cleanup();
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      timeout.cleanup();
      controller.abort();
    };
  }, [category, version]);

  useEffect(() => {
    let recoveryController: AbortController | undefined;
    const onReady = () => {
      if (!needsRecovery.current) return;
      recoveryController?.abort();
      recoveryController = new AbortController();
      const { signal } = recoveryController;
      request<{ entries: T[] }>(`/catalog/${category}`, { signal })
        .then((result) => {
          if (signal.aborted) return;
          if (
            JSON.stringify(result.entries) !==
            JSON.stringify(entriesRef.current)
          ) {
            setEntries(result.entries);
          }
          setError("");
          setOffline(false);
        })
        .catch(() => undefined);
    };
    window.addEventListener(BACKEND_READY_EVENT, onReady);
    return () => {
      window.removeEventListener(BACKEND_READY_EVENT, onReady);
      recoveryController?.abort();
    };
  }, [category]);

  return {
    entries,
    error,
    offline,
    loading,
    retry: () => setVersion((value) => value + 1),
  };
}
