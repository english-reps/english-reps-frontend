import { useMemo, useState } from "react";
import { readingPartMeta, type Reading } from "../domain/types";
import { BookmarkButton } from "../components/BookmarkButton";
import { PracticeBank, type ExerciseProps } from "../components/PracticeBank";

export function ReadingPage() {
  return (
    <PracticeBank<Reading> category="reading" Exercise={ReadingUnitExercise}>
      <p className="eyebrow">READ WITH PRECISION EVERY DAY</p>
      <h1>把多益閱讀，讀成直覺。</h1>
    </PracticeBank>
  );
}

function ReadingUnitExercise({
  unit,
  navigation,
}: ExerciseProps<Reading>) {
  const first = unit.items[0];
  const isGroup = unit.items.length > 1;
  const partInfo = readingPartMeta[first.part];
  const unitIds = useMemo(() => unit.items.map((item) => item.id), [unit.items]);

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);

  function choose(questionId: string, optionLabel: string) {
    if (submitted) return;
    if (!isGroup) {
      setAnswers({ [questionId]: optionLabel });
      setSubmitted(true);
      return;
    }
    setAnswers((prev) => ({ ...prev, [questionId]: optionLabel }));
  }

  const answeredInGroup = unit.items.filter((q) => Boolean(answers[q.id])).length;
  const correctInGroup = unit.items.filter(
    (q) => answers[q.id] === q.answer,
  ).length;
  const singleCorrect = !isGroup && answers[first.id] === first.answer;

  return (
    <div className="exercise-content">
      <div className="word-heading">
        <span className="word-number">
          {first.topic}
          {first.difficulty ? ` · TOEIC ${first.difficulty}+` : ""}
        </span>
        <div className="heading-actions">
          <BookmarkButton
            entryIds={unitIds}
            category="reading"
            itemLabel={unit.groupId || first.id}
            compact
          />
          <span className="listening-type">
            {partInfo.shortTitle}
            {isGroup ? ` · 共 ${unit.items.length} 小題` : ""}
          </span>
        </div>
      </div>

      {!isGroup ? (
        <>
          {first.passage && (
            <article className="reading-passage" aria-label="閱讀文章">
              <div className="reading-passage-header">
                <span className="tiny-label">
                  {first.part === 6
                    ? "PASSAGE · 短文填空"
                    : "PASSAGE · 閱讀文件"}
                </span>
              </div>
              <div className="reading-passage-body" lang="en">
                {first.passage}
              </div>
            </article>
          )}
          <div className="reading-prompt-box">
            <span className="tiny-label">
              {first.part === 5 ? "SENTENCE" : "QUESTION"}
            </span>
            <p className="reading-prompt-text" lang="en">
              {first.prompt}
            </p>
          </div>
          <div className="listening-choices" role="group" aria-label="選擇答案">
            {first.options.map((option) => (
              <button
                type="button"
                key={option.label}
                className={`quiz-option listening-choice ${submitted && option.label === first.answer ? "correct" : ""} ${submitted && answers[first.id] === option.label && !singleCorrect ? "incorrect" : ""}`}
                disabled={submitted}
                onClick={() => choose(first.id, option.label)}
              >
                <span className="option-letter">{option.label}</span>
                <span lang="en">{option.text}</span>
                {submitted && (
                  <span className="option-result">
                    {option.label === first.answer
                      ? "✓ 正解"
                      : answers[first.id] === option.label
                        ? "×"
                        : ""}
                  </span>
                )}
              </button>
            ))}
          </div>
          {submitted && (
            <div className="listening-feedback" role="status">
              <p
                className={`quiz-feedback ${singleCorrect ? "is-correct" : "is-incorrect"}`}
              >
                {singleCorrect
                  ? "✓ 答對了！"
                  : `沒關係，看解析把考點記起來。正確答案是 ${first.answer}。`}
              </p>
              <div className="listening-transcript">
                <h3>題目與中文解析</h3>
                <p className="transcript-prompt" lang="en">
                  {first.prompt}
                </p>
                {first.promptZh && (
                  <p className="example-zh">{first.promptZh}</p>
                )}
                {first.options.map((row) => (
                  <div
                    key={row.label}
                    className={`transcript-response ${row.label === first.answer ? "is-answer" : ""}`}
                  >
                    <p lang="en">
                      {row.label}. {row.text}
                    </p>
                    {row.translation && (
                      <p className="example-zh">{row.translation}</p>
                    )}
                  </div>
                ))}
              </div>
              <div className="listening-explanation">
                <h3>為什麼選這個？</h3>
                <p>{first.explanation}</p>
                {first.evidence && (
                  <div className="reading-evidence">
                    <strong>
                      關鍵證據句
                      {first.evidenceLocation
                        ? `（${first.evidenceLocation}）`
                        : ""}
                      ：
                    </strong>
                    <blockquote lang="en">{first.evidence}</blockquote>
                  </div>
                )}
              </div>
              <div className="listening-keywords">
                {first.keywords.map((word) => (
                  <span key={word}>{word}</span>
                ))}
              </div>
              <div className="feedback-actions">
                <BookmarkButton
                  entryIds={unitIds}
                  category="reading"
                  itemLabel={first.id}
                />
                {navigation}
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="group-reading-layout">
          {first.passage && (
            <article
              className="reading-passage group-passage-pane"
              aria-label="閱讀文章"
            >
              <div className="reading-passage-header">
                <span className="tiny-label">
                  {first.part === 6
                    ? "PASSAGE · 短文填空"
                    : "PASSAGE · 閱讀文件"}
                </span>
                {unit.groupId && (
                  <span className="reading-group-tag">
                    共 {unit.items.length} 小題
                  </span>
                )}
              </div>
              <div className="reading-passage-body" lang="en">
                {first.passage}
              </div>
            </article>
          )}

          <div className="group-questions-stack">
            {submitted && (
              <div className="listening-feedback group-summary-bar" role="status">
                <p
                  className={`quiz-feedback ${correctInGroup === unit.items.length ? "is-correct" : "is-incorrect"}`}
                >
                  本篇答對 {correctInGroup} / {unit.items.length} 小題
                </p>
              </div>
            )}

            {unit.items.map((q, subIdx) => {
              const chosen = answers[q.id];
              const isRight = chosen === q.answer;
              return (
                <div className="group-subquestion-card" key={q.id}>
                  <div className="group-subquestion-head">
                    <span className="tiny-label">
                      第 {subIdx + 1} 小題
                    </span>
                    {submitted && (
                      <span
                        className={`mock-verdict-pill ${isRight ? "is-correct" : "is-wrong"}`}
                      >
                        {isRight
                          ? `✓ 答對（${chosen}）`
                          : `✗ 正解 ${q.answer}`}
                      </span>
                    )}
                  </div>
                  <p className="reading-prompt-text" lang="en">
                    {q.prompt}
                  </p>
                  {submitted && q.promptZh && (
                    <p className="example-zh">{q.promptZh}</p>
                  )}
                  <div
                    className="listening-choices group-sub-choices"
                    role="group"
                    aria-label={`第 ${subIdx + 1} 小題選項`}
                  >
                    {q.options.map((option) => (
                      <button
                        type="button"
                        key={option.label}
                        className={`quiz-option listening-choice ${!submitted && chosen === option.label ? "is-selected" : ""} ${submitted && option.label === q.answer ? "correct" : ""} ${submitted && chosen === option.label && !isRight ? "incorrect" : ""}`}
                        aria-pressed={
                          !submitted ? chosen === option.label : undefined
                        }
                        disabled={submitted}
                        onClick={() => choose(q.id, option.label)}
                      >
                        <span className="option-letter">{option.label}</span>
                        <span lang="en">{option.text}</span>
                        {submitted && (
                          <span className="option-result">
                            {option.label === q.answer
                              ? "✓ 正解"
                              : chosen === option.label
                                ? "×"
                                : ""}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                  {submitted && (
                    <div className="group-sub-explanation">
                      <p>
                        <strong>解析：</strong>
                        {q.explanation}
                      </p>
                      {q.evidence && (
                        <div className="reading-evidence">
                          <strong>
                            關鍵證據句
                            {q.evidenceLocation
                              ? `（${q.evidenceLocation}）`
                              : ""}
                            ：
                          </strong>
                          <blockquote lang="en">{q.evidence}</blockquote>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {!submitted ? (
              <div className="group-submit-bar">
                <span>
                  已選 {answeredInGroup} / {unit.items.length} 小題
                </span>
                <button
                  type="button"
                  className="button primary"
                  disabled={answeredInGroup < unit.items.length}
                  onClick={() => setSubmitted(true)}
                >
                  送出本題組答案（對答案）
                </button>
              </div>
            ) : (
              <div className="feedback-actions group-footer-actions">
                <BookmarkButton
                  entryIds={unitIds}
                  category="reading"
                  itemLabel={unit.groupId || first.id}
                />
                {navigation}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
