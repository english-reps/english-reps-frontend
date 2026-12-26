import {
  BookOpen,
  CalendarDays,
  ClipboardList,
  Download,
  Headphones,
  LibraryBig,
  LogIn,
  LogOut,
  Star,
  UserRound,
} from "lucide-react";
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { Navigate, NavLink, Outlet, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { ProgressProvider } from "./contexts/ProgressContext";
import { AuthPage } from "./pages/AuthPage";
import { ListeningPage } from "./pages/ListeningPage";
import { ReadingPage } from "./pages/ReadingPage";
import { MockExamPage } from "./pages/MockExamPage";
import { StudyPlanPage } from "./pages/StudyPlanPage";
import { LibraryPage } from "./pages/LibraryPage";
import { ProgressPage } from "./pages/ProgressPage";
import { ErrorNotice, Loading } from "./components/Common";
import { errorMessage, request } from "./services/api";
import {
  isIosInstallableBrowser,
  isStandaloneDisplayMode,
  type BeforeInstallPromptEvent,
} from "./pwa";
import {
  BACKEND_READY_EVENT,
  getWakeErrorStatus,
  refreshWakeUrl,
  sleepAbortable,
  triggerDirectWake,
  UPSTREAM_UNAVAILABLE_EVENT,
  withTimeoutSignal,
} from "./services/wake";

const WAKE_POLL_INTERVAL_MS = 4000;
const MAX_WAKE_ATTEMPTS = 36;
const PROACTIVE_WAKE_DELAY_MS = 1200;
const HEALTH_POLL_TIMEOUT_MS = 15_000;

function formatWakeHealth(status: number): string {
  if (status > 0) {
    return `後端喚醒中或暫時無回應（${status}），正在自動喚醒並重新連線…`;
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return "目前處於離線狀態，恢復網路後將自動重新連線…";
  }
  return "後端喚醒中或連線逾時，正在自動喚醒並重新連線…";
}

class ErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <main>
        <h1>頁面暫時無法顯示</h1>
        <button
          className="button primary"
          onClick={() => window.location.reload()}
        >
          重新載入
        </button>
      </main>
    ) : (
      this.props.children
    );
  }
}
const navigation = [
  ["/library", "單字庫", "單字", LibraryBig],
  ["/listening", "聽力練習", "聽力", Headphones],
  ["/reading", "閱讀練習", "閱讀", BookOpen],
  ["/mock-exam", "模擬測驗", "模考", ClipboardList],
  ["/study-plan", "讀書計畫", "計畫", CalendarDays],
  ["/progress", "我的進度", "進度", Star],
] as const;

function Layout() {
  const auth = useAuth(),
    [logoutError, setLogoutError] = useState(""),
    [busy, setBusy] = useState(false),
    [health, setHealth] = useState("檢查服務中…"),
    [deferredPrompt, setDeferredPrompt] =
      useState<BeforeInstallPromptEvent | null>(null),
    [installed, setInstalled] = useState(() => isStandaloneDisplayMode()),
    [iosInstallable, setIosInstallable] = useState(() =>
      isIosInstallableBrowser(),
    ),
    [showIosGuide, setShowIosGuide] = useState(false),
    wakingRef = useRef(false),
    unhealthyRef = useRef(false);

  useEffect(() => {
    const syncStandalone = () => {
      const standalone = isStandaloneDisplayMode();
      setInstalled(standalone);
      setIosInstallable(isIosInstallableBrowser());
      if (standalone) {
        setDeferredPrompt(null);
        setShowIosGuide(false);
      }
    };
    const onBeforeInstallPrompt = (event: Event) => {
      if (isStandaloneDisplayMode()) return;
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
      setIosInstallable(false);
      setShowIosGuide(false);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    const media = window.matchMedia?.("(display-mode: standalone)");
    media?.addEventListener?.("change", syncStandalone);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
      media?.removeEventListener?.("change", syncStandalone);
    };
  }, []);

  async function handleInstallClick() {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setInstalled(true);
        setDeferredPrompt(null);
      }
      return;
    }
    if (iosInstallable) {
      setShowIosGuide((prev) => !prev);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const initialHealthController = new AbortController();
    const abortInitialHealth = () => initialHealthController.abort();
    signal.addEventListener("abort", abortInitialHealth, { once: true });
    let proactiveWakeTimer = window.setTimeout(() => {
      if (!signal.aborted && !wakingRef.current) {
        setHealth("後端喚醒中，正在自動喚醒並重新連線…");
        void triggerDirectWake(signal);
      }
    }, PROACTIVE_WAKE_DELAY_MS);

    async function wakeAndRecover(initialStatus: number) {
      window.clearTimeout(proactiveWakeTimer);
      initialHealthController.abort();
      if (wakingRef.current || signal.aborted) return;
      wakingRef.current = true;
      unhealthyRef.current = true;
      let lastStatus = initialStatus;
      try {
        setHealth(formatWakeHealth(lastStatus));
        let wakePromise: Promise<boolean> | undefined =
          triggerDirectWake(signal);
        for (
          let attempt = 1;
          attempt <= MAX_WAKE_ATTEMPTS && !signal.aborted;
          attempt++
        ) {
          if (wakePromise) {
            const waitController = new AbortController();
            const abortWait = () => waitController.abort();
            signal.addEventListener("abort", abortWait, { once: true });
            let wakeResolved: "woke" | "none" | "timeout";
            try {
              wakeResolved = await Promise.race([
                wakePromise.then((woke): "woke" | "none" =>
                  woke ? "woke" : "none",
                ),
                sleepAbortable(
                  WAKE_POLL_INTERVAL_MS,
                  waitController.signal,
                ).then((): "timeout" => "timeout"),
              ]);
            } finally {
              waitController.abort();
              signal.removeEventListener("abort", abortWait);
            }
            if (wakeResolved === "woke") {
              wakePromise = undefined;
            } else if (wakeResolved === "none") {
              wakePromise = undefined;
              await sleepAbortable(WAKE_POLL_INTERVAL_MS, signal);
            }
          } else {
            if (attempt === 6 || attempt === 12 || attempt === 18) {
              wakePromise = triggerDirectWake(signal);
            }
            await sleepAbortable(WAKE_POLL_INTERVAL_MS, signal);
          }
          if (signal.aborted) return;
          const pollTimeout = withTimeoutSignal(signal, HEALTH_POLL_TIMEOUT_MS);
          try {
            await request("/health/ready", { signal: pollTimeout.signal });
            if (signal.aborted) return;
            unhealthyRef.current = false;
            setHealth("服務已連線");
            if (typeof caches !== "undefined") void refreshWakeUrl(signal);
            window.dispatchEvent(new Event(BACKEND_READY_EVENT));
            return;
          } catch (error) {
            if (signal.aborted) return;
            const wakeStatus = pollTimeout.didTimeout()
              ? 0
              : getWakeErrorStatus(error);
            if (wakeStatus !== null) {
              lastStatus = wakeStatus;
              setHealth(formatWakeHealth(lastStatus));
              continue;
            }
            setHealth("服務暫時無法連線");
            return;
          } finally {
            pollTimeout.cleanup();
          }
        }
        if (!signal.aborted) {
          setHealth(
            lastStatus > 0
              ? `後端喚醒逾時或暫時無回應（${lastStatus}）`
              : "後端喚醒逾時，請確認網路或稍後重試",
          );
        }
      } finally {
        wakingRef.current = false;
      }
    }

    const onUpstreamUnavailable = (event: Event) => {
      const status =
        event instanceof CustomEvent &&
        typeof event.detail?.status === "number"
          ? event.detail.status
          : 502;
      void wakeAndRecover(status);
    };
    const onResume = () => {
      if (unhealthyRef.current && !wakingRef.current && !signal.aborted) {
        void wakeAndRecover(0);
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") onResume();
    };
    window.addEventListener(UPSTREAM_UNAVAILABLE_EVENT, onUpstreamUnavailable);
    window.addEventListener("online", onResume);
    document.addEventListener("visibilitychange", onVisibilityChange);

    const initialTimeout = withTimeoutSignal(
      initialHealthController.signal,
      HEALTH_POLL_TIMEOUT_MS,
    );
    request("/health/ready", { signal: initialTimeout.signal })
      .then(() => {
        window.clearTimeout(proactiveWakeTimer);
        if (signal.aborted) return;
        const neededRecovery = unhealthyRef.current;
        unhealthyRef.current = false;
        setHealth("服務已連線");
        if (typeof caches !== "undefined") void refreshWakeUrl(signal);
        if (neededRecovery) {
          window.dispatchEvent(new Event(BACKEND_READY_EVENT));
        }
      })
      .catch((error) => {
        window.clearTimeout(proactiveWakeTimer);
        if (
          signal.aborted ||
          (initialHealthController.signal.aborted &&
            !initialTimeout.didTimeout())
        ) {
          return;
        }
        const wakeStatus = initialTimeout.didTimeout()
          ? 0
          : getWakeErrorStatus(error);
        if (wakeStatus !== null) {
          void wakeAndRecover(wakeStatus);
        } else {
          unhealthyRef.current = true;
          setHealth("服務暫時無法連線");
        }
      })
      .finally(() => {
        initialTimeout.cleanup();
      });
    return () => {
      window.clearTimeout(proactiveWakeTimer);
      signal.removeEventListener("abort", abortInitialHealth);
      window.removeEventListener(
        UPSTREAM_UNAVAILABLE_EVENT,
        onUpstreamUnavailable,
      );
      window.removeEventListener("online", onResume);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      controller.abort();
    };
  }, []);
  async function logout() {
    setBusy(true);
    setLogoutError("");
    try {
      await auth.logout();
    } catch (error) {
      setLogoutError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <a className="skip-link" href="#main">
        跳至主要內容
      </a>
      <header className="app-rail">
        <NavLink className="wordmark" to="/library">
          <img src="/favicon.svg" width="32" height="35" alt="" />
          English Reps
        </NavLink>
        <nav aria-label="主要導覽" className="app-links">
          {navigation.map(([path, label, short, Icon]) => (
            <NavLink to={path} key={path} aria-label={label}>
              <Icon size={20} aria-hidden="true" />
              <span>{label}</span>
              <span className="short-label">{short}</span>
            </NavLink>
          ))}
        </nav>
        <img
          className="rail-reader"
          src="/reader.svg"
          alt=""
          width="240"
          height="198"
        />
        {!installed && (deferredPrompt !== null || iosInstallable) && (
          <button
            type="button"
            className="rail-install"
            onClick={() => void handleInstallClick()}
          >
            <Download size={17} aria-hidden="true" />
            <span>安裝 App</span>
          </button>
        )}
        <div className="rail-account">
          {auth.loading ? (
            <span>連線中…</span>
          ) : auth.user ? (
            <>
              <UserRound size={19} aria-hidden="true" />
              <span title={auth.user.email}>{auth.user.email}</span>
              <button
                type="button"
                aria-label="登出"
                title="登出"
                disabled={busy}
                onClick={() => void logout()}
              >
                <LogOut size={18} aria-hidden="true" />
              </button>
            </>
          ) : (
            <NavLink to="/login">
              <LogIn size={18} aria-hidden="true" />
              登入 / 註冊
            </NavLink>
          )}
        </div>
      </header>
      {showIosGuide && (
        <div
          className="pwa-ios-guide"
          role="dialog"
          aria-modal="true"
          aria-label="安裝至主畫面說明"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowIosGuide(false);
          }}
        >
          <div className="pwa-ios-guide-card">
            <h2>安裝至主畫面</h2>
            <ol>
              <li>點選 Safari 工具列的「分享」圖示</li>
              <li>選擇「加入主畫面」，即可從桌面全螢幕開啟 English Reps</li>
            </ol>
            <button
              type="button"
              className="button primary"
              onClick={() => setShowIosGuide(false)}
            >
              知道了
            </button>
          </div>
        </div>
      )}
      <main id="main" tabIndex={-1}>
        {auth.error && (
          <ErrorNotice message={auth.error} retry={() => void auth.refresh()} />
        )}{" "}
        {logoutError && <ErrorNotice message={logoutError} />}
        {auth.loading ? <Loading /> : <Outlet />}
      </main>
      <footer className="site-footer">
        <span role="status">{health}</span>
      </footer>
    </>
  );
}
export function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ProgressProvider>
          <Routes>
            <Route element={<Layout />}>
              <Route
                index
                element={
                  <Navigate
                    to={
                      window.location.hash === "#listening"
                        ? "/listening"
                        : window.location.hash === "#reading"
                          ? "/reading"
                          : window.location.hash === "#mock-exam"
                            ? "/mock-exam"
                            : window.location.hash === "#study-plan"
                              ? "/study-plan"
                              : "/library"
                    }
                    replace
                  />
                }
              />
              <Route
                path="practice"
                element={<Navigate to="/library" replace />}
              />
              <Route path="listening" element={<ListeningPage />} />
              <Route path="reading" element={<ReadingPage />} />
              <Route path="mock-exam" element={<MockExamPage />} />
              <Route path="mock-exam/:examId" element={<MockExamPage />} />
              <Route path="study-plan" element={<StudyPlanPage />} />
              <Route path="library" element={<LibraryPage />} />
              <Route path="progress" element={<ProgressPage />} />
              <Route path="login" element={<AuthPage mode="login" />} />
              <Route path="register" element={<AuthPage mode="register" />} />
              <Route
                path="*"
                element={
                  <section className="empty-state">
                    <h1>找不到這個頁面</h1>
                    <NavLink to="/library">回到單字庫</NavLink>
                  </section>
                }
              />
            </Route>
          </Routes>
        </ProgressProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
