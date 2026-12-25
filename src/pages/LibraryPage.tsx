import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Search, Star, Volume2 } from "lucide-react";
import { SpeechPlayer } from "../domain/speech.js";
import { Link } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useProgress } from "../contexts/ProgressContext";
import { useCatalog } from "../services/catalog";
import { errorMessage } from "../services/api";
import {
  createUuid,
  definition,
  type StudyEvent,
  type Word,
} from "../domain/types";
import { ErrorNotice, Loading } from "../components/Common";
import { WordDetails } from "../components/WordDetails";
export function LibraryPage() {
  const auth = useAuth();
  const progress = useProgress();
  const bank = useCatalog<Word>("vocabulary");
  const [query, setQuery] = useState(""),
    [unit, setUnit] = useState("all"),
    [pos, setPos] = useState("all"),
    [starredOnly, setStarredOnly] = useState(false),
    [page, setPage] = useState(0),
    [pendingIds, setPendingIds] = useState<Record<string, boolean>>({}),
    [loginPrompt, setLoginPrompt] = useState(false),
    [saveError, setSaveError] = useState<{
      message: string;
      event: StudyEvent;
    } | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const player = useMemo(() => {
    try {
      return new SpeechPlayer({
        synthesis: window.speechSynthesis,
        Utterance: window.SpeechSynthesisUtterance,
      });
    } catch {
      return new SpeechPlayer();
    }
  }, []);
  const [speaking, setSpeaking] = useState("");
  const [speechError, setSpeechError] = useState(false);

  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if (
        event.key !== "/" ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing ||
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement
      )
        return;
      event.preventDefault();
      search.current?.focus();
    }
    window.addEventListener("keydown", focusSearch);
    return () => {
      window.removeEventListener("keydown", focusSearch);
      player.stop();
    };
  }, [player]);

  function pronounce(word: Word) {
    setSpeechError(false);
    setSpeaking(word.id);
    player.play(word.word, {
      onComplete: () => setSpeaking(""),
      onError: () => {
        setSpeaking("");
        setSpeechError(true);
      },
    });
  }

  const starredIds = new Set(
    progress.records
      .filter((row) => row.category === "vocabulary" && row.status === "review")
      .map((row) => row.entry_id),
  );
  const result = bank.entries.filter(
    (word) =>
      (unit === "all" || word.unit === Number(unit)) &&
      (pos === "all" || word.senses.some((sense) => sense.pos === pos)) &&
      (!starredOnly || starredIds.has(word.id)) &&
      `${word.word} ${definition(word)}`
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  );
  const totalPages = Math.max(1, Math.ceil(result.length / 20));
  const currentPage = Math.min(page, totalPages - 1);
  async function submitStarEvent(event: StudyEvent) {
    if (pendingIds[event.entry_id]) return;
    setPendingIds((previous) => ({ ...previous, [event.entry_id]: true }));
    setSaveError(null);
    try {
      await progress.submit(event);
    } catch (error) {
      setSaveError({
        message: `${errorMessage(error)} 尚未確認儲存。`,
        event,
      });
    } finally {
      setPendingIds((previous) => {
        const next = { ...previous };
        delete next[event.entry_id];
        return next;
      });
    }
  }
  function toggleStar(word: Word) {
    if (!auth.user) {
      setLoginPrompt(true);
      return;
    }
    setLoginPrompt(false);
    const starred = starredIds.has(word.id);
    void submitStarEvent({
      event_id: createUuid(),
      entry_id: word.id,
      kind: "card",
      rating: starred ? "unseen" : "review",
    });
  }
  if (bank.loading) return <Loading />;
  if (bank.error)
    return <ErrorNotice message={bank.error} retry={bank.retry} />;
  return (
    <section className="library-page">
      <div className="page-heading">
        <h1>單字庫</h1>
        <label className="saved-filter">
          <input
            type="checkbox"
            checked={starredOnly}
            onChange={(e) => {
              setStarredOnly(e.target.checked);
              setPage(0);
            }}
          />
          <Star size={17} aria-hidden="true" />
          只看星號單字
          <span>{starredIds.size}</span>
        </label>
      </div>
      {bank.offline && (
        <ErrorNotice
          message="目前無法連線到題庫伺服器，已改用內建離線單字庫。"
          retry={bank.retry}
        />
      )}
      <div className="library-toolbar">
        <label className="search-field">
          <Search size={19} aria-hidden="true" />
          <input
            ref={search}
            type="search"
            aria-label="搜尋單字或中文"
            placeholder="搜尋單字或中文"
            aria-keyshortcuts="/"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
          {!query && <kbd aria-hidden="true">/</kbd>}
        </label>
        <label>
          <span className="sr-only">單元</span>
          <select
            value={unit}
            onChange={(e) => {
              setUnit(e.target.value);
              setPage(0);
            }}
          >
            <option value="all">全部單元</option>
            {[...new Set(bank.entries.map((word) => word.unit))]
              .sort((a, b) => a - b)
              .map((item) => (
                <option key={item} value={item}>
                  單元 {item}
                </option>
              ))}
          </select>
        </label>
        <label>
          <span className="sr-only">詞性</span>
          <select
            value={pos}
            onChange={(e) => {
              setPos(e.target.value);
              setPage(0);
            }}
          >
            <option value="all">全部詞性</option>
            {[
              ...new Set(
                bank.entries.flatMap((word) =>
                  word.senses.map((sense) => sense.pos),
                ),
              ),
            ]
              .sort()
              .map((pos) => (
                <option key={pos}>{pos}</option>
              ))}
          </select>
        </label>
      </div>
      {speechError && (
        <ErrorNotice message="無法播放發音，請確認裝置已安裝英文語音。" />
      )}
      {!auth.user && loginPrompt && (
        <div className="notice library-auth-notice" role="alert">
          登入後即可收藏單字。{" "}
          <Link
            className="text-button"
            to="/login"
            state={{ from: "/library" }}
          >
            前往登入 / 註冊
          </Link>
        </div>
      )}
      {saveError && (
        <ErrorNotice
          message={saveError.message}
          retry={() => void submitStarEvent(saveError.event)}
        />
      )}
      <div className="word-count">
        <p role="status">找到 {result.length.toLocaleString()} 個單字</p>
        <span>
          第 {currentPage + 1} / {totalPages} 頁
        </span>
      </div>
      <div className="study-panel word-list">
        <div className="word-head" aria-hidden="true">
          <span>編號</span>
          <span>單字</span>
          <span>詞性</span>
          <span>中文釋義</span>
        </div>
        {result.slice(currentPage * 20, currentPage * 20 + 20).map((word) => {
          const starred = starredIds.has(word.id);
          const saving = Boolean(pendingIds[word.id]);
          return (
            <div
              className={`word-row ${starred ? "is-starred" : ""}`}
              key={word.id}
            >
              <button
                type="button"
                className={`word-star-button ${starred ? "is-starred" : ""}`}
                aria-label={
                  starred
                    ? `取消標記 ${word.word} 為不熟`
                    : `標記 ${word.word} 為不熟`
                }
                aria-pressed={starred}
                title={
                  starred
                    ? "已標記為不熟（點擊取消）"
                    : "存下不熟的單字（點擊標記 ★）"
                }
                disabled={saving}
                onClick={() => toggleStar(word)}
              >
                <Star
                  size={19}
                  fill={starred ? "currentColor" : "none"}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                className="word-sound"
                data-playing={speaking === word.id}
                aria-label={`聽 ${word.word} 發音`}
                onClick={() => pronounce(word)}
              >
                <Volume2 size={18} aria-hidden="true" />
              </button>
              <details className="word-row-details">
                <summary className="word-row-summary">
                  <span className="list-number">
                    {word.id.replace(/^word-/, "")}
                  </span>
                  <strong className="list-word" lang="en">
                    {word.word}
                  </strong>
                  <span className="list-pos" data-pos={word.senses[0]?.pos}>
                    {[...new Set(word.senses.map((sense) => sense.pos))].join(
                      " / ",
                    )}
                  </span>
                  <span className="list-meaning">{definition(word)}</span>
                  <ChevronDown
                    className="expand-icon"
                    size={18}
                    aria-hidden="true"
                  />
                </summary>
                <div className="word-row-content">
                  <WordDetails word={word} />
                  <p className="word-source">
                    原始表第 {word.page} 頁 · 單元 {word.unit}
                  </p>
                </div>
              </details>
            </div>
          );
        })}
        {!result.length && (
          <p className="empty-state">
            {starredOnly ? (
              !auth.user ? (
                <>
                  登入帳號後即可標記並篩選不熟的單字。{" "}
                  <Link
                    className="text-button"
                    to="/login"
                    state={{ from: "/library" }}
                  >
                    前往登入 / 註冊
                  </Link>
                </>
              ) : starredIds.size === 0 ? (
                "目前還沒有標記為不熟的單字，點擊單字左側的 ☆ 即可加入。"
              ) : (
                "沒有找到符合的星號單字。"
              )
            ) : (
              "沒有找到符合的單字。"
            )}
          </p>
        )}
      </div>
      <div className="pagination">
        <button
          className="button secondary"
          disabled={currentPage === 0}
          onClick={() => setPage(currentPage - 1)}
        >
          上一頁
        </button>
        <span>
          {currentPage + 1} / {totalPages}
        </span>
        <button
          className="button secondary"
          disabled={currentPage + 1 >= totalPages}
          onClick={() => setPage(currentPage + 1)}
        >
          下一頁
        </button>
      </div>
    </section>
  );
}
