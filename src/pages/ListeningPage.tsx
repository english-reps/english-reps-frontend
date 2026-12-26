import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildListeningGroupSpeechSegments,
  topics,
  type Listening,
  type ListeningPart,
} from "../domain/types";
import { SpeechPlayer } from "../domain/speech.js";
import { BookmarkButton } from "../components/BookmarkButton";
import { PracticeBank, type ExerciseProps } from "../components/PracticeBank";

function speechErrorMessage(code: string) {
  if (code === "unsupported")
    return "此瀏覽器不支援英語語音播放，已開放直接閱讀英文題目與選項作答。";
  if (code === "not-allowed")
    return "瀏覽器限制了語音播放，已解鎖作答；可確認音量與權限後重試，或顯示文字作答。";
  if (code === "not-started")
    return "語音引擎未順利啟動（可能無英文語音包或裝置處於靜音），已解鎖作答或可改看文字。";
  if (code === "network")
    return "雲端語音連線失敗，已解鎖作答；可重試播放或直接閱讀英文題目。";
  if (code === "timeout")
    return "語音播放逾時未完成，已解鎖作答；可重試播放或直接閱讀英文題目。";
  return "語音播放未完成，已解鎖作答；請確認裝置音量與英語語音後重試，或顯示文字作答。";
}

export function ListeningPage() {
  return (
    <PracticeBank<Listening>
      category="listening"
      Exercise={ListeningUnitExercise}
    />
  );
}

function ListeningUnitExercise({
  unit,
  rate,
  navigation,
}: ExerciseProps<Listening>) {
  const first = unit.items[0];
  const isGroup = unit.items.length > 1;
  const qPart: ListeningPart = first.part ?? 2;
  const isPrintedOptionsPart = qPart === 3 || qPart === 4;
  const unitIds = useMemo(
    () => unit.items.map((item) => item.id),
    [unit.items],
  );

  const speechData = useMemo(
    () => buildListeningGroupSpeechSegments(unit.items),
    [unit.items],
  );

  const player = useMemo(() => {
    let synthesis, Utterance;
    try {
      synthesis = window.speechSynthesis;
      Utterance = window.SpeechSynthesisUtterance;
    } catch {}
    return new SpeechPlayer({ synthesis, Utterance });
  }, []);

  const [playing, setPlaying] = useState(false),
    [playState, setPlayState] = useState(""),
    [playStep, setPlayStep] = useState(0),
    [attempted, setAttempted] = useState(false),
    [heard, setHeard] = useState(false),
    [showText, setShowText] = useState(false),
    [speechError, setSpeechError] = useState(""),
    [answers, setAnswers] = useState<Record<string, string>>({}),
    [submitted, setSubmitted] = useState(false);

  const prevRateRef = useRef(rate);

  useEffect(() => {
    function stop() {
      player.stop();
      setPlaying(false);
      setPlayState("");
    }
    function hidden() {
      if (document.hidden) stop();
    }
    if (prevRateRef.current !== rate) {
      prevRateRef.current = rate;
      stop();
    }
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", stop);
    return () => {
      player.stop();
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", stop);
    };
  }, [player, rate]);

  // For Part 3 & 4 (multi-question sets), allow selecting options while/after listening like real TOEIC
  const canAnswer =
    isPrintedOptionsPart ||
    heard ||
    !player.supported ||
    Boolean(speechError) ||
    showText;
  const showFallbackText =
    !submitted && (showText || !player.supported);

  function play() {
    if (playing) {
      player.stop();
      setPlaying(false);
      setPlayState("");
      return;
    }
    setSpeechError("");
    setAttempted(true);
    setPlayStep(0);
    setPlayState("starting");
    setPlaying(true);
    player.play(speechData.segments, {
      rate,
      onState: (state) => setPlayState(state),
      onStep: (step) => setPlayStep(step),
      onComplete: () => {
        setPlaying(false);
        setPlayState("");
        setHeard(true);
      },
      onError: (code) => {
        setPlaying(false);
        setPlayState("");
        setSpeechError(speechErrorMessage(code));
      },
    });
  }

  function choose(questionId: string, optionLabel: string) {
    if (!canAnswer || submitted) return;
    if (!isGroup) {
      if (playing) return;
      setAnswers({ [questionId]: optionLabel });
      setSubmitted(true);
      return;
    }
    setAnswers((prev) => ({ ...prev, [questionId]: optionLabel }));
  }

  function submitGroup() {
    if (submitted) return;
    player.stop();
    setPlaying(false);
    setPlayState("");
    setSubmitted(true);
  }

  const totalSteps = speechData.segments.length;
  const currentStepLabel = speechData.labels[playStep] || "題目";
  const optionSlashText = qPart === 2 ? "A／B／C" : "A／B／C／D";

  const playButtonIdleLabel =
    qPart === 1
      ? "▶ 播放 A／B／C／D 四個敘述"
      : qPart === 3
        ? `▶ 播放整組對話與 ${unit.items.length} 個問題`
        : qPart === 4
          ? `▶ 播放整段獨白與 ${unit.items.length} 個問題`
          : "▶ 播放題目與 A／B／C";

  const statusText = !player.supported
    ? "此瀏覽器不支援語音播放，可直接閱讀英文作答。"
    : playing
      ? playState === "starting"
        ? "準備播放中…"
        : `${currentStepLabel}（${playStep + 1} / ${totalSteps}）`
      : heard && !submitted && !isGroup
        ? "播放完畢，請選擇答案。"
        : "";

  const answeredInGroup = unit.items.filter((q) =>
    Boolean(answers[q.id]),
  ).length;
  const correctInGroup = unit.items.filter(
    (q) => answers[q.id] === q.answer,
  ).length;
  const singleCorrect = !isGroup && answers[first.id] === first.answer;

  return (
    <div className="exercise-content">
      <div className="word-heading">
        <span className="word-number">
          {topics[first.topic] || first.topic}
          {first.difficulty ? ` · TOEIC ${first.difficulty}+` : ""}
          {isGroup && ` · 共 ${unit.items.length} 小題`}
        </span>
        <div className="heading-actions">
          <BookmarkButton
            entryIds={unitIds}
            category="listening"
            itemLabel={unit.groupId || first.id}
            compact
          />
        </div>
      </div>

      {qPart === 1 && first.image && (
        <figure className="part1-figure">
          <div className="part1-image-frame">
            <img
              src={first.image}
              alt={first.imageAlt || "Part 1 圖片描述照片"}
              className="part1-image"
            />
          </div>
          {first.imageCredit && (
            <figcaption className="part1-credit">
              Photo by{" "}
              {first.imageSource ? (
                <a
                  href={first.imageSource}
                  target="_blank"
                  rel="noreferrer"
                >
                  {first.imageCredit}
                </a>
              ) : (
                first.imageCredit
              )}{" "}
              (Pexels)
            </figcaption>
          )}
        </figure>
      )}

      <div className="listening-center">
        <div className="sound-bars" aria-hidden="true" data-playing={playing}>
          {[
            9, 16, 23, 14, 36, 48, 27, 18, 35, 52, 31, 60, 39, 25, 45, 23, 15,
            29, 17, 9,
          ].map((height, i) => (
            <i key={i} style={{ height, animationDelay: `-${i * 0.17}s` }} />
          ))}
        </div>
        <h2>
          {qPart === 1
            ? "看圖片，聽四句敘述選出最符合的選項"
            : qPart === 3
              ? `聽一段雙人對話，完成下方 ${unit.items.length} 個問題`
              : qPart === 4
                ? `聽一段獨白或公告，完成下方 ${unit.items.length} 個問題`
                : "聽完後選出最合適的回答"}
        </h2>
        <button
          type="button"
          className="button primary listening-play"
          disabled={!player.supported}
          onClick={play}
        >
          {playing
            ? "■ 停止播放"
            : speechError
              ? "↻ 重試播放"
              : heard
                ? "↻ 再聽一次"
                : playButtonIdleLabel}
        </button>
        <p className="listening-audio-status" role="status">
          {statusText}
        </p>
        {speechError && (
          <p className="listening-error" role="alert">
            {speechError}
          </p>
        )}
        {!submitted && player.supported && (
          <div className="listening-fallback-actions">
            {playing ? (
              !canAnswer && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    player.stop();
                    setPlaying(false);
                    setPlayState("");
                    setShowText(true);
                  }}
                >
                  沒聽到聲音？停止並改看文字作答
                </button>
              )
            ) : speechError || attempted || showText ? (
              <>
                <button
                  type="button"
                  className="button secondary small"
                  onClick={() => setShowText((value) => !value)}
                >
                  {showText
                    ? "隱藏逐字稿文字"
                    : isPrintedOptionsPart
                      ? "顯示對話／獨白英文文字"
                      : "顯示題目與選項文字"}
                </button>
                {!canAnswer && (
                  <button
                    type="button"
                    className="button secondary small"
                    onClick={() => setHeard(true)}
                  >
                    直接選擇 {optionSlashText}
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                className="text-button"
                onClick={() => setShowText(true)}
              >
                改看英文作答
              </button>
            )}
          </div>
        )}
      </div>

      {showFallbackText && (
        <div className="listening-fallback-text" aria-label="題目與選項文字">
          {isPrintedOptionsPart && first.audioText ? (
            <p className="transcript-prompt" lang="en">
              {first.audioText}
            </p>
          ) : (
            <>
              <p className="transcript-prompt" lang="en">
                {first.prompt}
              </p>
              <ul>
                {first.options.map((row) => (
                  <li key={row.label} lang="en">
                    {row.label}. {row.text}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {!isGroup ? (
        <>
          <div className="listening-choices" role="group" aria-label="選擇回答">
            {first.options.map((option) => (
              <button
                type="button"
                key={option.label}
                className={`quiz-option listening-choice ${submitted && option.label === first.answer ? "correct" : ""} ${submitted && answers[first.id] === option.label && !singleCorrect ? "incorrect" : ""}`}
                disabled={!canAnswer || playing || submitted}
                onClick={() => choose(first.id, option.label)}
              >
                <span className="option-letter">{option.label}</span>
                {!submitted && !isPrintedOptionsPart
                  ? `回答 ${option.label}`
                  : option.text}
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
                {singleCorrect ? "✓ 答對了！" : `正確答案是 ${first.answer}。`}
              </p>
              <div className="listening-transcript">
                <h3>逐字稿與中文</h3>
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
              </div>
              <div className="listening-keywords">
                {first.keywords.map((word) => (
                  <span key={word}>{word}</span>
                ))}
              </div>
              <div className="feedback-actions">
                <BookmarkButton
                  entryIds={unitIds}
                  category="listening"
                  itemLabel={first.id}
                />
                {navigation}
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="group-questions-stack">
          {submitted && first.audioText && (
            <div className="listening-feedback group-transcript-box" role="status">
              <p
                className={`quiz-feedback ${correctInGroup === unit.items.length ? "is-correct" : "is-incorrect"}`}
              >
                本題組答對 {correctInGroup} / {unit.items.length} 小題
              </p>
              <div className="listening-transcript">
                <h3>整段逐字稿與中文</h3>
                <p className="transcript-prompt" lang="en">
                  {first.audioText}
                </p>
                {first.audioTranslation && (
                  <p className="example-zh">{first.audioTranslation}</p>
                )}
              </div>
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
                      aria-pressed={!submitted ? chosen === option.label : undefined}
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
                    <strong>解析：</strong>
                    {q.explanation}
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
                onClick={submitGroup}
              >
                送出本題組答案（對答案）
              </button>
            </div>
          ) : (
            <div className="feedback-actions group-footer-actions">
              <BookmarkButton
                entryIds={unitIds}
                category="listening"
                itemLabel={unit.groupId || first.id}
              />
              {navigation}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
