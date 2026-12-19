import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import {
  STUDY_PLAN_WEAK_AREAS,
  studyTaskShortcut,
  type MockExam,
  type StudyPlan,
  type StudyPlanWeakArea,
  type StudyTaskCategory,
} from "../domain/types";
import { errorMessage } from "../services/api";
import { listMockExams } from "../services/mockExams";
import {
  deleteStudyPlan,
  generateStudyPlan,
  getStudyPlan,
  updateStudyPlanTasks,
} from "../services/studyPlan";
import { ErrorNotice, Loading } from "../components/Common";

const TARGET_PRESETS = [
  { score: 550, label: "550" },
  { score: 650, label: "650" },
  { score: 785, label: "785 藍色證書" },
  { score: 860, label: "860 金色證書" },
  { score: 900, label: "900+" },
];

const DURATION_PRESETS: { value: number; unit: "months" | "weeks"; label: string }[] = [
  { value: 1, unit: "months", label: "1 個月" },
  { value: 2, unit: "months", label: "2 個月" },
  { value: 3, unit: "months", label: "3 個月" },
  { value: 6, unit: "months", label: "6 個月" },
];

const DAILY_MINUTE_PRESETS = [30, 60, 90, 120];

const CATEGORY_LABELS: Record<StudyTaskCategory, string> = {
  vocabulary: "單字",
  listening: "聽力",
  reading: "閱讀",
  mock_exam: "模擬考",
  review: "複習",
};

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("zh-TW", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function StudyPlanPage() {
  const auth = useAuth();
  const location = useLocation();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [geminiConfigured, setGeminiConfigured] = useState(true);
  const [plan, setPlan] = useState<StudyPlan | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [exams, setExams] = useState<MockExam[]>([]);

  // Goal form state
  const [currentScore, setCurrentScore] = useState(550);
  const [targetScore, setTargetScore] = useState(785);
  const [durationValue, setDurationValue] = useState(3);
  const [durationUnit, setDurationUnit] = useState<"months" | "weeks">("months");
  const [dailyMinutes, setDailyMinutes] = useState(60);
  const [weakAreas, setWeakAreas] = useState<StudyPlanWeakArea[]>([]);
  const [useSiteHistory, setUseSiteHistory] = useState(true);
  const [notes, setNotes] = useState("");

  const [generating, setGenerating] = useState(false);
  const [formError, setFormError] = useState("");
  const [taskError, setTaskError] = useState("");
  const [savingTasks, setSavingTasks] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const syncFormFromPlan = useCallback((existing: StudyPlan) => {
    setCurrentScore(existing.current_score);
    setTargetScore(existing.target_score);
    setDurationValue(existing.duration_value);
    setDurationUnit(existing.duration_unit);
    setDailyMinutes(existing.daily_minutes);
    setWeakAreas(existing.weak_areas);
    setUseSiteHistory(existing.use_site_history);
    setNotes(existing.notes);
  }, []);

  const loadData = useCallback(async () => {
    if (!auth.user) return;
    setLoading(true);
    setLoadError("");
    try {
      const [status, examList] = await Promise.all([
        getStudyPlan(),
        listMockExams().catch(() => [] as MockExam[]),
      ]);
      setGeminiConfigured(status.gemini_configured);
      setPlan(status.plan);
      setExams(examList);
      if (status.plan) {
        syncFormFromPlan(status.plan);
        setShowForm(false);
      } else {
        setShowForm(true);
      }
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [auth.user, syncFormFromPlan]);

  useEffect(() => {
    if (!auth.loading && auth.user) {
      void loadData();
    }
  }, [auth.loading, auth.user, loadData]);

  const latestCompletedScores = useMemo(() => {
    const completed = exams
      .filter((exam) => exam.status === "completed" && exam.scaled_score !== null)
      .sort((a, b) =>
        (b.completed_at || b.updated_at).localeCompare(a.completed_at || a.updated_at),
      );
    const listening = completed.find((exam) => exam.section === "listening") ?? null;
    const reading = completed.find((exam) => exam.section === "reading") ?? null;
    const listeningScore = listening?.scaled_score ?? null;
    const readingScore = reading?.scaled_score ?? null;
    const combined =
      listeningScore !== null && readingScore !== null
        ? Math.min(985, Math.max(10, listeningScore + readingScore))
        : null;
    return { listeningScore, readingScore, combined };
  }, [exams]);

  const totalTasks = useMemo(() => {
    if (!plan) return 0;
    return plan.plan_data.weeks.reduce((sum, week) => sum + week.tasks.length, 0);
  }, [plan]);

  const completedSet = useMemo(
    () => new Set(plan?.completed_task_ids ?? []),
    [plan?.completed_task_ids],
  );

  if (auth.loading) return <Loading />;
  if (!auth.user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  const maxDuration = durationUnit === "months" ? 12 : 52;
  const computedWeeks =
    durationUnit === "months" ? durationValue * 4 : durationValue;
  const scoreGap = targetScore - currentScore;
  const scoreInvalid =
    currentScore < 10 ||
    currentScore > 985 ||
    targetScore < 15 ||
    targetScore > 990 ||
    currentScore % 5 !== 0 ||
    targetScore % 5 !== 0 ||
    targetScore <= currentScore;

  const completedCount = plan
    ? plan.plan_data.weeks.reduce(
        (sum, week) =>
          sum + week.tasks.filter((task) => completedSet.has(task.id)).length,
        0,
      )
    : 0;
  const completionPct =
    totalTasks > 0 ? Math.round((completedCount / totalTasks) * 100) : 0;

  function toggleWeakArea(code: StudyPlanWeakArea) {
    setWeakAreas((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code],
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    if (currentScore % 5 !== 0 || targetScore % 5 !== 0) {
      setFormError("多益分數必須為 5 的倍數。");
      return;
    }
    if (targetScore <= currentScore) {
      setFormError("目標分數必須高於目前分數。");
      return;
    }
    if (durationUnit === "months" && (durationValue < 1 || durationValue > 12)) {
      setFormError("月份準備期限需介於 1 到 12 個月。");
      return;
    }
    if (durationUnit === "weeks" && (durationValue < 1 || durationValue > 52)) {
      setFormError("週數準備期限需介於 1 到 52 週。");
      return;
    }
    setGenerating(true);
    try {
      const nextPlan = await generateStudyPlan({
        current_score: currentScore,
        target_score: targetScore,
        duration_value: durationValue,
        duration_unit: durationUnit,
        daily_minutes: dailyMinutes,
        weak_areas: weakAreas,
        use_site_history: useSiteHistory,
        notes,
      });
      setPlan(nextPlan);
      syncFormFromPlan(nextPlan);
      setShowForm(false);
      setConfirmDelete(false);
      setTaskError("");
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setGenerating(false);
    }
  }

  async function handleToggleTask(taskId: string) {
    if (!plan || savingTasks) return;
    setTaskError("");
    const previousIds = plan.completed_task_ids;
    const nextSet = new Set(previousIds);
    if (nextSet.has(taskId)) {
      nextSet.delete(taskId);
    } else {
      nextSet.add(taskId);
    }
    const orderedIds = plan.plan_data.weeks.flatMap((week) =>
      week.tasks.filter((task) => nextSet.has(task.id)).map((task) => task.id),
    );
    setPlan({ ...plan, completed_task_ids: orderedIds });
    setSavingTasks(true);
    try {
      const updated = await updateStudyPlanTasks(orderedIds);
      setPlan(updated);
    } catch (error) {
      setPlan({ ...plan, completed_task_ids: previousIds });
      setTaskError(errorMessage(error));
    } finally {
      setSavingTasks(false);
    }
  }

  async function handleDeletePlan() {
    if (!plan || deleting) return;
    setDeleting(true);
    setTaskError("");
    try {
      await deleteStudyPlan();
      setPlan(null);
      setConfirmDelete(false);
      setShowForm(true);
    } catch (error) {
      setTaskError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <Loading />;

  return (
    <section className="study-plan-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">AI STUDY ROADMAP.</p>
          <h1>
            把目標分數，拆成<span>每天做得到的計畫</span>。
          </h1>
          <p>
            輸入目前分數、目標分數與準備時間，由 Gemini 為你安排分階段里程碑與每週練習課表。
          </p>
        </div>
        {plan && !showForm && (
          <div className="study-plan-heading-actions">
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                syncFormFromPlan(plan);
                setFormError("");
                setShowForm(true);
              }}
            >
              重新規劃目標
            </button>
          </div>
        )}
      </div>

      {loadError && <ErrorNotice message={loadError} retry={() => void loadData()} />}

      {!geminiConfigured && (
        <div className="study-plan-banner" role="status">
          <strong>提醒：後端尚未設定 Gemini API Key</strong>
          <p>
            目前伺服器環境尚未填入 <code>GEMINI_API_KEY</code>，因此暫時無法生成新的讀書計畫。請在後端{" "}
            <code>.env</code> 或 Render 環境變數補上金鑰後再試；已建立的計畫仍可正常查看與勾選進度。
          </p>
        </div>
      )}

      {showForm && (
        <section className="study-panel study-plan-form-card" aria-label="設定讀書計畫目標">
          <div className="study-plan-card-head">
            <div>
              <h2>{plan ? "重新規劃你的讀書計畫" : "設定你的多益目標"}</h2>
              <p className="study-plan-muted">
                {plan
                  ? "重新生成成功後才會覆蓋目前計畫與勾選紀錄；若生成失敗，原本的計畫會保留。"
                  : "生成後會儲存在你的帳號中，跨裝置都能查看與勾選完成任務。"}
              </p>
            </div>
            {plan && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setFormError("");
                  setShowForm(false);
                }}
              >
                取消編輯
              </button>
            )}
          </div>

          {latestCompletedScores.combined !== null ? (
            <div className="study-plan-autofill">
              <span>
                最近模擬考推估總分：
                <strong>
                  {latestCompletedScores.listeningScore! +
                    latestCompletedScores.readingScore!}{" "}
                  分
                </strong>
                （聽力 {latestCompletedScores.listeningScore}＋閱讀{" "}
                {latestCompletedScores.readingScore}）
              </span>
              <button
                type="button"
                className="button secondary small"
                onClick={() => setCurrentScore(latestCompletedScores.combined!)}
              >
                帶入最近模擬考推估總分（
                {latestCompletedScores.listeningScore! +
                  latestCompletedScores.readingScore!}{" "}
                分：聽力 {latestCompletedScores.listeningScore}＋閱讀{" "}
                {latestCompletedScores.readingScore}）
              </button>
            </div>
          ) : latestCompletedScores.listeningScore !== null ||
            latestCompletedScores.readingScore !== null ? (
            <div className="study-plan-autofill">
              <span>
                模擬考參考：
                {latestCompletedScores.listeningScore !== null &&
                  `聽力 ${latestCompletedScores.listeningScore} 分`}
                {latestCompletedScores.readingScore !== null &&
                  `閱讀 ${latestCompletedScores.readingScore} 分`}
                （完成另一科模擬考後可一鍵帶入推估總分）
              </span>
            </div>
          ) : null}

          <form onSubmit={(e) => void handleSubmit(e)} className="study-plan-form">
            <div className="study-plan-form-grid">
              <div className="study-plan-field">
                <label htmlFor="sp-current-score">目前多益總分（10–985）</label>
                <input
                  id="sp-current-score"
                  type="number"
                  min={10}
                  max={985}
                  step={5}
                  required
                  value={currentScore}
                  onChange={(e) => setCurrentScore(Number(e.target.value))}
                />
              </div>

              <div className="study-plan-field">
                <label htmlFor="sp-target-score">目標多益總分（15–990）</label>
                <input
                  id="sp-target-score"
                  type="number"
                  min={15}
                  max={990}
                  step={5}
                  required
                  value={targetScore}
                  onChange={(e) => setTargetScore(Number(e.target.value))}
                />
                <div className="study-plan-presets" role="group" aria-label="目標分數快捷選項">
                  {TARGET_PRESETS.map((preset) => (
                    <button
                      type="button"
                      key={preset.score}
                      className={`study-plan-pill ${targetScore === preset.score ? "active" : ""}`}
                      onClick={() => setTargetScore(preset.score)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="study-plan-gap-row" role="status">
              {scoreInvalid ? (
                <span className="study-plan-warn">
                  目標分數需高於目前分數，且兩者皆必須為 5 的倍數。
                </span>
              ) : (
                <span className="study-plan-gap-badge">
                  預計進步 +{scoreGap} 分（{currentScore} → {targetScore}）
                </span>
              )}
            </div>

            <div className="study-plan-form-grid">
              <div className="study-plan-field">
                <label htmlFor="sp-duration-value">準備期限</label>
                <div className="study-plan-duration-row">
                  <input
                    id="sp-duration-value"
                    type="number"
                    min={1}
                    max={maxDuration}
                    required
                    value={durationValue}
                    onChange={(e) => setDurationValue(Number(e.target.value))}
                  />
                  <select
                    aria-label="準備期限單位"
                    value={durationUnit}
                    onChange={(e) => {
                      const nextUnit = e.target.value as "months" | "weeks";
                      setDurationUnit(nextUnit);
                      if (nextUnit === "months" && durationValue > 12) {
                        setDurationValue(12);
                      }
                    }}
                  >
                    <option value="months">個月</option>
                    <option value="weeks">週</option>
                  </select>
                </div>
                <div className="study-plan-presets" role="group" aria-label="準備期限快捷選項">
                  {DURATION_PRESETS.map((preset) => (
                    <button
                      type="button"
                      key={preset.label}
                      className={`study-plan-pill ${
                        durationUnit === preset.unit && durationValue === preset.value
                          ? "active"
                          : ""
                      }`}
                      onClick={() => {
                        setDurationUnit(preset.unit);
                        setDurationValue(preset.value);
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <small className="study-plan-hint">換算約共 {computedWeeks} 週</small>
              </div>

              <div className="study-plan-field">
                <label htmlFor="sp-daily-minutes">每日可讀書時間（分鐘）</label>
                <input
                  id="sp-daily-minutes"
                  type="number"
                  min={15}
                  max={360}
                  step={5}
                  required
                  value={dailyMinutes}
                  onChange={(e) => setDailyMinutes(Number(e.target.value))}
                />
                <div className="study-plan-presets" role="group" aria-label="每日讀書時間快捷選項">
                  {DAILY_MINUTE_PRESETS.map((minutes) => (
                    <button
                      type="button"
                      key={minutes}
                      className={`study-plan-pill ${dailyMinutes === minutes ? "active" : ""}`}
                      onClick={() => setDailyMinutes(minutes)}
                    >
                      {minutes} 分鐘
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="study-plan-field">
              <span className="study-plan-label">想優先加強的弱項（可複選，選填）</span>
              <div className="study-plan-presets">
                {STUDY_PLAN_WEAK_AREAS.map((area) => {
                  const selected = weakAreas.includes(area.code);
                  return (
                    <button
                      type="button"
                      key={area.code}
                      aria-pressed={selected}
                      className={`study-plan-pill ${selected ? "active" : ""}`}
                      onClick={() => toggleWeakArea(area.code)}
                    >
                      {area.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="study-plan-checkbox">
              <input
                type="checkbox"
                checked={useSiteHistory}
                onChange={(e) => setUseSiteHistory(e.target.checked)}
              />
              <span>自動參考我的站內模擬考與重要題庫紀錄</span>
            </label>

            <div className="study-plan-field">
              <label htmlFor="sp-notes">補充偏好或備註（選填，最多 300 字）</label>
              <textarea
                id="sp-notes"
                rows={3}
                maxLength={300}
                placeholder="例如：平日通勤只有 30 分鐘適合聽力與單字，週末可以安排完整模擬考。"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            {formError && <ErrorNotice message={formError} />}

            <div className="study-plan-form-actions">
              <button
                type="submit"
                className="button primary"
                disabled={generating || scoreInvalid}
              >
                {generating ? "Gemini 正在規劃你的專屬課表…" : "使用 Gemini 生成讀書計畫"}
              </button>
              {generating && (
                <span className="study-plan-hint" role="status">
                  約需 10–30 秒，請勿關閉頁面。
                </span>
              )}
            </div>
          </form>
        </section>
      )}

      {plan && (
        <div className="study-plan-dashboard">
          <section className="study-panel study-plan-overview" aria-label="讀書計畫總覽">
            <div className="study-plan-overview-top">
              <div>
                <p className="eyebrow">
                  {plan.duration_value} {plan.duration_unit === "months" ? "個月" : "週"}計畫 ·
                  每日 {plan.daily_minutes} 分鐘
                </p>
                <h2 className="study-plan-score-title">
                  {plan.current_score} 分 → <span>{plan.target_score} 分</span>
                </h2>
                <p className="study-plan-split">
                  聽力目標 <strong>{plan.plan_data.target_listening_score}</strong> 分 · 閱讀目標{" "}
                  <strong>{plan.plan_data.target_reading_score}</strong> 分
                </p>
              </div>
              <div className="study-plan-meta-col">
                <span className="study-plan-progress-label">
                  已完成 {completedCount} / {totalTasks} 項任務（{completionPct}%）
                </span>
                <div
                  className="study-plan-progress-track"
                  role="progressbar"
                  aria-valuenow={completionPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="study-plan-progress-fill"
                    style={{ width: `${completionPct}%` }}
                  />
                </div>
                <small className="study-plan-hint">
                  更新於 {formatDate(plan.updated_at)} · 模型：{plan.model_name}
                </small>
              </div>
            </div>

            <p className="study-plan-overview-text">{plan.plan_data.overview}</p>

            <div className="study-plan-overview-actions">
              {!confirmDelete ? (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setConfirmDelete(true)}
                >
                  刪除目前計畫
                </button>
              ) : (
                <div className="study-plan-confirm-delete">
                  <span>確定要刪除這份讀書計畫與所有勾選紀錄嗎？</span>
                  <button
                    type="button"
                    className="button secondary small"
                    disabled={deleting}
                    onClick={() => void handleDeletePlan()}
                  >
                    {deleting ? "刪除中…" : "確定刪除計畫"}
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    disabled={deleting}
                    onClick={() => setConfirmDelete(false)}
                  >
                    取消
                  </button>
                </div>
              )}
            </div>
          </section>

          {taskError && <ErrorNotice message={taskError} />}

          <section className="study-plan-section" aria-label="每日學習節奏">
            <h2>每日建議節奏</h2>
            <div className="study-plan-routine-grid">
              {plan.plan_data.daily_routine.map((item, idx) => (
                <article className="study-panel study-plan-mini-card" key={`${item.activity}-${idx}`}>
                  <div className="study-plan-mini-head">
                    <strong>{item.activity}</strong>
                    <span className="study-plan-badge">{item.minutes} 分鐘</span>
                  </div>
                  <p>{item.tip}</p>
                </article>
              ))}
            </div>
          </section>

          <section className="study-plan-section" aria-label="分階段目標">
            <h2>分階段里程碑</h2>
            <div className="study-plan-phases-grid">
              {plan.plan_data.phases.map((phase) => (
                <article className="study-panel study-plan-phase-card" key={phase.phase_number}>
                  <p className="eyebrow">
                    PHASE {phase.phase_number} · {phase.week_range}
                  </p>
                  <h3>{phase.title}</h3>
                  <p className="study-plan-goal-score">目標：{phase.goal_score}</p>
                  <p>{phase.focus}</p>
                </article>
              ))}
            </div>
          </section>

          <section className="study-plan-section" aria-label="每週任務課表">
            <h2>每週任務課表</h2>
            <div className="study-plan-weeks">
              {plan.plan_data.weeks.map((week) => {
                const weekDone = week.tasks.filter((task) =>
                  completedSet.has(task.id),
                ).length;
                return (
                  <article className="study-panel study-plan-week-card" key={week.block_index}>
                    <header className="study-plan-week-head">
                      <div>
                        <p className="eyebrow">{week.label}</p>
                        <h3>{week.theme}</h3>
                        <p className="study-plan-muted">里程碑：{week.milestone}</p>
                      </div>
                      <span className="study-plan-badge">
                        已完成 {weekDone} / {week.tasks.length}
                      </span>
                    </header>

                    <ul className="study-plan-task-list">
                      {week.tasks.map((task) => {
                        const checked = completedSet.has(task.id);
                        const shortcut = studyTaskShortcut(task);
                        const partTag = task.target_part ? ` Part ${task.target_part}` : "";
                        return (
                          <li
                            key={task.id}
                            className={`study-plan-task-row ${checked ? "is-done" : ""}`}
                          >
                            <label className="study-plan-task-check">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={savingTasks}
                                onChange={() => void handleToggleTask(task.id)}
                              />
                              <span className="study-plan-task-body">
                                <span className="study-plan-task-title-row">
                                  <strong>{task.title}</strong>
                                  <span className="study-plan-tag">
                                    {CATEGORY_LABELS[task.category]}
                                    {partTag}
                                  </span>
                                  <span className="study-plan-time">
                                    {task.estimated_minutes} 分鐘
                                  </span>
                                </span>
                                <span className="study-plan-task-desc">{task.description}</span>
                              </span>
                            </label>
                            <Link className="button secondary small" to={shortcut.to}>
                              {shortcut.label} →
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </article>
                );
              })}
            </div>
          </section>

          <section className="study-panel study-plan-tips" aria-label="應考提醒與技巧">
            <h2>衝刺提醒與應考技巧</h2>
            <ul>
              {plan.plan_data.exam_tips.map((tip, idx) => (
                <li key={idx}>{tip}</li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </section>
  );
}
