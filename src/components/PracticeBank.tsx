import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { ChevronDown, SlidersHorizontal, Star } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useProgress } from "../contexts/ProgressContext";
import {
  numberedUnits,
  listeningPartMeta,
  readingPartMeta,
  topics,
  type Listening,
  type QuestionUnit,
  type Reading,
} from "../domain/types";
import { useCatalog } from "../services/catalog";
import { ErrorNotice, Loading } from "./Common";
import "./PracticeBank.css";

type Item = Listening | Reading;
type Category = "listening" | "reading";
const parts = {
  listening: Object.values(listeningPartMeta),
  reading: Object.values(readingPartMeta),
};

export interface ExerciseProps<T extends Item> {
  unit: QuestionUnit<T>;
  rate: number;
  navigation: ReactNode;
}

type NumberedUnit = ReturnType<typeof numberedUnits>[number];

function QuestionPicker({
  units,
  index,
  select,
}: {
  units: NumberedUnit[];
  index: number;
  select: (key: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const activeButton = useRef<HTMLButtonElement>(null);
  const current = units[index];
  const partNumbers = [...new Set(units.map((unit) => unit.part))];
  const countLabel = partNumbers.length > 1 ? "項" : current.noun;

  useEffect(() => {
    if (open) {
      activeButton.current?.scrollIntoView?.({
        block: "nearest",
      });
    }
  }, [open, current.key]);

  function go(unit: NumberedUnit) {
    select(unit.key);
    setOpen(false);
    toggle.current?.focus({ preventScroll: true });
  }

  return (
    <div
      className="bank-picker"
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <div className="bank-nav">
        <div className="bank-position" aria-live="polite">
          <strong>{current.label}</strong>
          <span>
            共 {units.length} {countLabel}
          </span>
        </div>
        <div className="bank-controls">
          <button
            type="button"
            disabled={!index}
            onClick={() => go(units[index - 1])}
          >
            ← 上一{units[index - 1]?.noun ?? current.noun}
          </button>
          <button
            type="button"
            ref={toggle}
            aria-expanded={open}
            aria-controls="question-picker"
            className="bank-toggle"
            onClick={() => setOpen(!open)}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path d="M1 1h5v5H1zM10 1h5v5h-5zM1 10h5v5H1zM10 10h5v5h-5z" />
            </svg>
            {open ? "收起" : "選題"}
          </button>
          <button
            type="button"
            disabled={index === units.length - 1}
            onClick={() => go(units[index + 1])}
          >
            下一{units[index + 1]?.noun ?? current.noun} →
          </button>
        </div>
      </div>
      <div id="question-picker" className="bank-picker-list" hidden={!open}>
        {open &&
          partNumbers.map((part) => {
            const rows = units.filter((unit) => unit.part === part);
            return (
              <section key={part}>
                <h3>
                  Part {part} · {rows[0].groupId ? "選擇題組" : "選擇題號"}
                </h3>
                <div className="bank-numbers">
                  {rows.map((unit) => (
                    <button
                      type="button"
                      key={unit.key}
                      aria-label={unit.label}
                      aria-current={unit === current ? "true" : undefined}
                      ref={unit === current ? activeButton : undefined}
                      onClick={() => go(unit)}
                    >
                      {unit.number}
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
      </div>
    </div>
  );
}

export function PracticeBank<T extends Item>({
  category,
  Exercise,
}: {
  category: Category;
  Exercise: ComponentType<ExerciseProps<T>>;
}) {
  const bank = useCatalog<T>(category);
  const { user } = useAuth();
  const progress = useProgress();
  const [searchParams] = useSearchParams();
  const listening = category === "listening";
  const title = listening ? "聽力" : "閱讀";
  const tabs = parts[category];
  const requested = Number(searchParams.get("part"));
  const initialPart =
    tabs.find((tab) => tab.part === requested)?.part ?? (listening ? 2 : 5);
  const [part, setPart] = useState<number | "all">(initialPart);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [topic, setTopic] = useState("all");
  const [difficulty, setDifficulty] = useState("all");
  const [starredOnly, setStarredOnly] = useState(false);
  const [rate, setRate] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const panel = useRef<HTMLElement>(null);

  const units = useMemo(() => numberedUnits(bank.entries), [bank.entries]);
  const starred = new Set(
    progress.records
      .filter((row) => row.category === category && row.status === "review")
      .map((row) => row.entry_id),
  );
  const hasStar = (unit: QuestionUnit<T>) =>
    unit.items.some((item) => starred.has(item.id));
  const partUnits = units.filter(
    (unit) => part === "all" || unit.part === part,
  );
  const topicOptions = [
    ...new Set(partUnits.map((unit) => unit.items[0].topic)),
  ];
  const visible = partUnits.filter(
    (unit) =>
      (topic === "all" || unit.items[0].topic === topic) &&
      (difficulty === "all" ||
        unit.items.some((item) => (item.difficulty || "600") === difficulty)) &&
      (!starredOnly || hasStar(unit)),
  );
  const index = Math.max(
    0,
    visible.findIndex((unit) => unit.key === selected),
  );
  const current = visible[index];
  const next = visible[index + 1];

  function choosePart(value: number | "all") {
    setPart(value);
    setTopic("all");
    setSelected(null);
  }

  function select(key: string) {
    setSelected(key);
    if (panel.current && panel.current.getBoundingClientRect().top < 0) {
      panel.current.scrollIntoView?.({ block: "start" });
    }
  }

  if (bank.loading) return <Loading />;
  if (bank.error)
    return <ErrorNotice message={bank.error} retry={bank.retry} />;

  return (
    <>
      <div className="page-heading">
        <h1>{title}練習</h1>
        <Link to="/progress?tab=questions" className="bank-saved">
          <Star size={17} aria-hidden="true" /> 重要題庫
        </Link>
      </div>
      {progress.error && (
        <ErrorNotice
          message={progress.error}
          retry={() => void progress.refresh()}
        />
      )}
      <div className={`practice-layout practice-bank bank-${category}`}>
        <div className="study-column">
          {bank.offline && (
            <ErrorNotice
              message={`目前無法連線到題庫伺服器，已改用內建離線${title}題庫。`}
              retry={bank.retry}
            />
          )}
          <div
            className="part-selector"
            role="tablist"
            aria-label={`多益${title} Part 選擇`}
          >
            {tabs.map((tab) => {
              const rows = units.filter((unit) => unit.part === tab.part);
              const total = rows.reduce(
                (sum, unit) => sum + unit.items.length,
                0,
              );
              return (
                <button
                  type="button"
                  role="tab"
                  aria-selected={part === tab.part}
                  key={tab.part}
                  className={`part-tab ${part === tab.part ? "active" : ""}`}
                  onClick={() => choosePart(tab.part)}
                >
                  <span className="part-tab-badge">{tab.badge}</span>
                  <strong>{tab.title}</strong>
                  <small>
                    {rows.length < total
                      ? `${rows.length} 組（${total} 題）`
                      : `${total} 題`}
                  </small>
                </button>
              );
            })}
            <button
              type="button"
              role="tab"
              aria-selected={part === "all"}
              className={`part-tab ${part === "all" ? "active" : ""}`}
              onClick={() => choosePart("all")}
            >
              <span className="part-tab-badge">ALL PARTS</span>
              <strong>全部題型</strong>
              <small>{bank.entries.length} 題</small>
            </button>
          </div>
          <button
            type="button"
            className="filter-toggle"
            aria-controls="practice-filters"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen(!filtersOpen)}
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            篩選
            <span>
              {[
                topic === "all" ? "全部主題" : topics[topic] || topic,
                difficulty === "all" ? "全部難度" : difficulty + "+",
                listening && rate + "×",
                starredOnly && "只練重要題",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
          <div id="practice-filters" className="range-bar listening-range">
            <label>
              練習主題
              <select
                value={topic}
                onChange={(e) => {
                  setTopic(e.target.value);
                  setSelected(null);
                }}
              >
                <option value="all">全部主題</option>
                {topicOptions.map((key) => (
                  <option key={key} value={key}>
                    {topics[key] || key}
                  </option>
                ))}
              </select>
            </label>
            <label>
              難度分級
              <select
                value={difficulty}
                onChange={(e) => {
                  setDifficulty(e.target.value);
                  setSelected(null);
                }}
              >
                <option value="all">全部難度</option>
                <option value="400">TOEIC 400+ 基礎</option>
                <option value="600">TOEIC 600+ 核心</option>
                <option value="800">TOEIC 800+ 進階</option>
              </select>
            </label>
            {listening && (
              <label>
                播放速度
                <select
                  value={rate}
                  onChange={(e) => setRate(Number(e.target.value))}
                >
                  <option value={0.8}>0.8× 慢速</option>
                  <option value={1}>1× 一般</option>
                  <option value={1.15}>1.15× 加速</option>
                </select>
              </label>
            )}
            <label className="review-toggle">
              <input
                type="checkbox"
                checked={starredOnly}
                onChange={(e) => {
                  setStarredOnly(e.target.checked);
                  setSelected(null);
                }}
              />
              只練重要{title}
              <span>{partUnits.filter(hasStar).length}</span>
            </label>
          </div>
          <section className="study-panel" ref={panel}>
            {starredOnly && progress.loading && !current ? (
              <Loading />
            ) : !current ? (
              <div className="empty-state">
                <h2>目前沒有符合的題目</h2>
                <p>可調整篩選條件，或按 ★ 將題目加入重要題庫。</p>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    setTopic("all");
                    setDifficulty("all");
                    setStarredOnly(false);
                    setSelected(null);
                  }}
                >
                  清除篩選
                </button>
              </div>
            ) : (
              <>
                <QuestionPicker units={visible} index={index} select={select} />
                <Exercise
                  key={`${user?.id}:${current.key}:${retry}`}
                  unit={current}
                  rate={rate}
                  navigation={
                    <button
                      type="button"
                      className="button primary next-button"
                      onClick={() => {
                        if (!next) setRetry((value) => value + 1);
                        select(next?.key ?? current.key);
                      }}
                    >
                      {next ? `下一${next.noun} →` : `重練本${current.noun}`}
                    </button>
                  }
                />
              </>
            )}
          </section>
          <p className="local-note">只儲存手動標星的題目。切題後會清除答案。</p>
        </div>
      </div>
    </>
  );
}
