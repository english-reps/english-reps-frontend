import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import words from "../data/vocabulary.json";
import listening from "../data/listening.js";
import reading from "../data/reading.json";
import {
  buildLocalMockExam,
  gradeLocalMockExam,
  type Listening,
  type MockExam,
  type Reading,
  type StudyPlan,
} from "./domain/types";
import { resetCsrf } from "./services/api";
import { resetWakeState } from "./services/wake";

let signedIn = false;
let events: Record<string, unknown>[];
let mockExamsDb: MockExam[];
let studyPlanDb: StudyPlan | null;
let studyPlanGeminiConfigured = true;
let studyPlanGeneratePayload: Record<string, unknown> | null;
let failSave = false;
let failListeningCatalog = false;
const user = { id: "owner-1", email: "learner@example.com" };
const listeningById = new Map(
  (listening.entries as Listening[]).map((item) => [item.id, item]),
);
const readingById = new Map(
  (reading.entries as Reading[]).map((item) => [item.id, item]),
);
const allById = new Map<string, Listening | Reading>([
  ...listeningById.entries(),
  ...readingById.entries(),
]);

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });

beforeEach(() => {
  signedIn = false;
  events = [];
  mockExamsDb = [];
  studyPlanDb = null;
  studyPlanGeminiConfigured = true;
  studyPlanGeneratePayload = null;
  failSave = false;
  failListeningCatalog = false;
  sessionStorage.clear();
  resetCsrf();
  resetWakeState();
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: undefined,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      const method = (init?.method || "GET").toUpperCase();
      if (path.endsWith("/health/ready")) return json({ status: "ready" });
      if (path.endsWith("/auth/me"))
        return signedIn
          ? json(user)
          : json({ error: { message: "請先登入" } }, 401);
      if (path.endsWith("/auth/csrf")) return json({ csrf_token: "csrf" });
      if (path.endsWith("/auth/login") || path.endsWith("/auth/register")) {
        signedIn = true;
        return json({ user, csrf_token: "after-login" });
      }
      if (path.endsWith("/auth/logout")) {
        signedIn = false;
        return new Response(null, { status: 204 });
      }
      if (path.endsWith("/catalog/vocabulary"))
        return json({ entries: words.entries });
      if (path.endsWith("/catalog/listening")) {
        if (failListeningCatalog)
          return json({ error: { message: "unavailable" } }, 503);
        return json({ entries: listening.entries });
      }
      if (path.endsWith("/catalog/reading"))
        return json({ entries: reading.entries });
      if (path.endsWith("/mock-exams") && method === "GET") {
        return json({ exams: mockExamsDb });
      }
      if (path.endsWith("/mock-exams") && method === "POST") {
        const body = JSON.parse(String(init?.body));
        const exam = buildLocalMockExam(
          body.section,
          listening.entries as Listening[],
          reading.entries as Reading[],
          () => 0.25,
        );
        mockExamsDb = [exam, ...mockExamsDb];
        return json({ exam }, 201);
      }
      const mockSubmitMatch = /\/mock-exams\/([^/]+)\/submit$/.exec(path);
      if (mockSubmitMatch && method === "POST") {
        const id = mockSubmitMatch[1];
        const existing = mockExamsDb.find((row) => row.id === id);
        if (!existing)
          return json({ error: { message: "not found" } }, 404);
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        const merged: MockExam = {
          ...existing,
          answers: body.answers ?? existing.answers,
          flagged_ids: body.flagged_ids ?? existing.flagged_ids,
          played_keys: body.played_keys ?? existing.played_keys,
          current_index: body.current_index ?? existing.current_index,
          remaining_seconds:
            body.remaining_seconds ?? existing.remaining_seconds,
        };
        const completed = gradeLocalMockExam(merged, allById);
        mockExamsDb = mockExamsDb.map((row) =>
          row.id === id ? completed : row,
        );
        return json({ exam: completed });
      }
      const mockIdMatch = /\/mock-exams\/([^/]+)$/.exec(path);
      if (mockIdMatch) {
        const id = mockIdMatch[1];
        const existing = mockExamsDb.find((row) => row.id === id);
        if (!existing)
          return json({ error: { message: "not found" } }, 404);
        if (method === "GET") return json({ exam: existing });
        if (method === "PATCH") {
          const body = JSON.parse(String(init?.body));
          const updated: MockExam = {
            ...existing,
            ...body,
            updated_at: new Date().toISOString(),
          };
          mockExamsDb = mockExamsDb.map((row) =>
            row.id === id ? updated : row,
          );
          return json({ exam: updated });
        }
        if (method === "DELETE") {
          mockExamsDb = mockExamsDb.filter((row) => row.id !== id);
          return new Response(null, { status: 204 });
        }
      }
      if (path.endsWith("/study-plan") && method === "GET") {
        if (!signedIn)
          return json({ error: { message: "請先登入" } }, 401);
        return json({
          plan: studyPlanDb,
          gemini_configured: studyPlanGeminiConfigured,
        });
      }
      if (path.endsWith("/study-plan/generate") && method === "POST") {
        if (!signedIn)
          return json({ error: { message: "請先登入" } }, 401);
        if (!studyPlanGeminiConfigured) {
          return json(
            {
              error: {
                code: "gemini_not_configured",
                message: "後端尚未設定 GEMINI_API_KEY",
              },
            },
            503,
          );
        }
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        studyPlanGeneratePayload = body;
        const now = new Date().toISOString();
        const generated: StudyPlan = {
          id: "plan-1",
          current_score: Number(body.current_score),
          target_score: Number(body.target_score),
          duration_value: Number(body.duration_value),
          duration_unit: body.duration_unit as "months" | "weeks",
          duration_weeks:
            body.duration_unit === "months"
              ? Number(body.duration_value) * 4
              : Number(body.duration_value),
          daily_minutes: Number(body.daily_minutes),
          weak_areas: (body.weak_areas as StudyPlan["weak_areas"]) || [],
          use_site_history: Boolean(body.use_site_history),
          notes: String(body.notes || ""),
          plan_data: {
            overview: "穩紮穩打從 550 分衝刺到 785 分的三個月讀書計畫。",
            target_listening_score: 410,
            target_reading_score: 375,
            daily_routine: [
              { activity: "高頻單字", minutes: 20, tip: "搭配例句朗讀記憶" },
              {
                activity: "聽力與閱讀訓練",
                minutes: 40,
                tip: "限時作答後檢討",
              },
            ],
            phases: [
              {
                phase_number: 1,
                title: "核心基礎強化",
                week_range: "第 1–4 週",
                goal_score: "550–650 分",
                focus: "補足商務單字與 Part 2/5 基礎題",
              },
            ],
            weeks: [
              {
                block_index: 1,
                label: "第 1 週",
                theme: "建立聽力與閱讀節奏",
                milestone: "完成 Part 7 雙篇練習與單字暖身",
                tasks: [
                  {
                    id: "w1-t1",
                    title: "閱讀 Part 7 長篇理解練習",
                    description: "練習掌握關鍵資訊與限時掃讀。",
                    category: "reading",
                    target_part: 7,
                    estimated_minutes: 30,
                  },
                  {
                    id: "w1-t2",
                    title: "聽力 Part 3 對話練習",
                    description: "先看問題再聽整段對話。",
                    category: "listening",
                    target_part: 3,
                    estimated_minutes: 30,
                  },
                ],
              },
            ],
            exam_tips: ["Part 7 注意時間分配", "聽力播放時善用預讀"],
          },
          completed_task_ids: [],
          model_name: "gemini-2.5-flash",
          created_at: now,
          updated_at: now,
        };
        studyPlanDb = generated;
        return json({ plan: generated });
      }
      if (path.endsWith("/study-plan/tasks") && method === "PATCH") {
        if (!signedIn || !studyPlanDb)
          return json({ error: { message: "not found" } }, 404);
        const body = JSON.parse(String(init?.body)) as {
          completed_task_ids: string[];
        };
        studyPlanDb = {
          ...studyPlanDb,
          completed_task_ids: body.completed_task_ids,
          updated_at: new Date().toISOString(),
        };
        return json({ plan: studyPlanDb });
      }
      if (path.endsWith("/study-plan") && method === "DELETE") {
        if (!signedIn || !studyPlanDb)
          return json({ error: { message: "not found" } }, 404);
        studyPlanDb = null;
        return new Response(null, { status: 204 });
      }
      if (path.endsWith("/progress/events")) {
        const body = JSON.parse(String(init?.body));
        events.push(body);
        if (failSave) throw new TypeError("network");
        const entryId = String(body.entry_id);
        const inferredCategory = entryId.startsWith("word-")
          ? "vocabulary"
          : listeningById.has(entryId)
            ? "listening"
            : "reading";
        return json({
          correct: body.kind === "card" ? null : true,
          record: {
            entry_id: entryId,
            category: inferredCategory,
            status: body.kind === "card" ? body.rating : "mastered",
            attempts: body.kind === "card" ? 0 : 1,
            correct: body.kind === "card" ? 0 : 1,
            updated_at: new Date().toISOString(),
          },
        });
      }
      if (path.endsWith("/progress"))
        return json({
          records: signedIn
            ? [
                {
                  entry_id: "word-0001",
                  category: "vocabulary",
                  status: "review",
                  attempts: 0,
                  correct: 0,
                  updated_at: new Date().toISOString(),
                },
              ]
            : [],
        });
      throw new Error(`Unexpected request ${method} ${path}`);
    }),
  );
});

function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

it("protected progress routes to login, shows starred words tab with remove only, and clears on logout", async () => {
  open("/progress");
  await screen.findByRole("heading", { name: "登入" });
  fireEvent.change(screen.getByLabelText("電子信箱"), {
    target: { value: user.email },
  });
  fireEvent.change(screen.getByLabelText("密碼（12～128 字元）"), {
    target: { value: "a-long-test-password" },
  });
  fireEvent.click(screen.getByRole("button", { name: "登入" }));
  await screen.findByRole("heading", { name: "我的進度" });
  expect(
    screen.queryByRole("heading", { name: "匯入這個瀏覽器的舊進度" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("測驗正確率")).not.toBeInTheDocument();
  expect(await screen.findByText("company")).toBeInTheDocument();
  expect(screen.getAllByText(/公司；陪伴/).length).toBeGreaterThan(0);
  expect(
    screen.queryByRole("button", { name: /標記為已記住/ }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "登出" }));
  await screen.findByRole("heading", { name: "登入" });
  expect(screen.queryByText("company")).not.toBeInTheDocument();
});

it.each(["/", "/practice"])(
  "opens the library from %s without a practice tab",
  async (path) => {
    open(path);
    await screen.findByRole("heading", { name: "單字庫" });
    expect(screen.getByRole("link", { name: "單字庫" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.queryByRole("link", { name: "單字練習" }),
    ).not.toBeInTheDocument();
  },
);

it("listening navigation opens the real page, plays 4 sequential segments, gates until end, and hides transcripts until answered", async () => {
  const utterances: SpeechSynthesisUtterance[] = [];
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    },
  );
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: {
      speak: (utterance: SpeechSynthesisUtterance) =>
        utterances.push(utterance),
      cancel: vi.fn(),
      getVoices: () => [],
    },
  });
  open("/library");
  fireEvent.click(screen.getByRole("link", { name: "聽力練習" }));
  const play = await screen.findByRole("button", {
    name: "▶ 播放題目與 A／B／C",
  });
  const option = screen.getByRole("button", { name: "A 回答 A" });
  expect(option).toBeDisabled();
  fireEvent.click(play);
  expect(utterances).toHaveLength(1);
  const question = listening.entries.find(
    (row) => row.prompt === utterances[0].text,
  )!;
  expect(question).toBeDefined();
  expect(screen.queryByText(question.prompt)).not.toBeInTheDocument();
  for (let step = 0; step < 4; step++) {
    await waitFor(() => expect(utterances).toHaveLength(step + 1));
    expect(option).toBeDisabled();
    utterances[step].onend?.(new Event("end") as SpeechSynthesisEvent);
  }
  await waitFor(() => expect(option).toBeEnabled());
  fireEvent.click(option);
  expect(await screen.findByText(question.prompt)).toBeInTheDocument();
  expect(events).toHaveLength(0);
});

it("listening remains completable with English-only text fallback when speech errors or stops", async () => {
  const utterances: SpeechSynthesisUtterance[] = [];
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    },
  );
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: {
      speak: (utterance: SpeechSynthesisUtterance) =>
        utterances.push(utterance),
      cancel: vi.fn(),
      getVoices: () => [],
    },
  });
  open("/listening");
  const play = await screen.findByRole("button", {
    name: "▶ 播放題目與 A／B／C",
  });
  const optionB = screen.getByRole("button", { name: "B 回答 B" });
  expect(optionB).toBeDisabled();
  fireEvent.click(play);
  expect(utterances).toHaveLength(1);
  const question = listening.entries.find(
    (row) => row.prompt === utterances[0].text,
  )!;
  utterances[0].onerror?.({ error: "network" } as SpeechSynthesisErrorEvent);
  await waitFor(() => expect(optionB).toBeEnabled());
  expect(screen.queryByText(question.prompt)).not.toBeInTheDocument();
  expect(screen.queryByText(question.explanation)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "顯示題目與選項文字" }));
  expect(screen.getByText(question.prompt)).toBeInTheDocument();
  expect(screen.queryByText(question.promptZh)).not.toBeInTheDocument();
  expect(screen.queryByText(question.explanation)).not.toBeInTheDocument();
  fireEvent.click(optionB);
  expect(await screen.findByText(question.explanation)).toBeInTheDocument();
});

it("listening auto-unlocks with text fallback on unsupported browsers and falls back to bundled data when catalog API fails", async () => {
  failListeningCatalog = true;
  open("/listening");
  expect(await screen.findByText(/已改用內建離線聽力題庫/)).toBeInTheDocument();
  expect(screen.queryByText("目前沒有符合的題目")).not.toBeInTheDocument();
  expect(screen.getByText(/此瀏覽器不支援語音播放/)).toBeInTheDocument();
  const optionA = screen.getByRole("button", { name: "A 回答 A" });
  expect(optionA).toBeEnabled();
  const fallbackBox = screen.getByLabelText("題目與選項文字");
  expect(fallbackBox).toBeInTheDocument();
  fireEvent.click(optionA);
  expect(await screen.findByText("逐字稿與中文")).toBeInTheDocument();
});

it("answering listening or reading does not auto-save to important bank; user explicitly stars into important bank", async () => {
  signedIn = true;
  open("/listening");
  const optionC = await screen.findByRole("button", { name: "C 回答 C" });
  fireEvent.click(optionC);
  expect(await screen.findByText("逐字稿與中文")).toBeInTheDocument();
  // Answering does NOT automatically push into important bank
  expect(events).toHaveLength(0);
  // Explicitly clicking star adds it to Important Bank
  const starBtn = screen.getAllByRole("button", { name: /加入重要題庫/ })[0];
  fireEvent.click(starBtn);
  await waitFor(() =>
    expect(
      screen.getAllByRole("button", { name: /從重要題庫移除/ }).length,
    ).toBeGreaterThan(0),
  );
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ kind: "card", rating: "review" });
});

it("allows immediate one-click switch to English text while audio is stuck starting", async () => {
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    },
  );
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: {
      speak: vi.fn(),
      cancel: vi.fn(),
      getVoices: () => [],
    },
  });
  open("/listening");
  fireEvent.click(
    await screen.findByRole("button", { name: "▶ 播放題目與 A／B／C" }),
  );
  const escape = screen.getByRole("button", {
    name: "沒聽到聲音？停止並改看文字作答",
  });
  fireEvent.click(escape);
  expect(screen.getByLabelText("題目與選項文字")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "A 回答 A" })).toBeEnabled();
});

it("library search finds English and Chinese and supports direct routes", async () => {
  open("/library");
  await screen.findByText("找到 1,000 個單字");
  const companyRow = screen.getByText("company").closest("summary");
  expect(companyRow?.querySelector(".list-number")).toHaveTextContent("0001");
  expect(companyRow?.querySelector(".list-word")).toHaveTextContent("company");
  expect(companyRow?.querySelector(".list-pos")).toHaveTextContent("n.");
  expect(companyRow?.querySelector(".list-meaning")).toHaveTextContent(
    "公司；陪伴",
  );
  fireEvent.click(companyRow!);
  expect(companyRow?.parentElement).toHaveAttribute("open");
  expect(screen.getByText(words.entries[0].example)).toBeVisible();
  fireEvent.change(screen.getByLabelText("搜尋單字或中文"), {
    target: { value: "乘客" },
  });
  expect(await screen.findByText("passenger")).toBeInTheDocument();
  expect(
    screen.queryByText("company", { exact: true }),
  ).not.toBeInTheDocument();
});

it("focuses library search with / and pronounces a word without opening or saving it", async () => {
  const speak = vi.fn();
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      constructor(public text: string) {}
    },
  );
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: { speak, cancel: vi.fn() },
  });
  open("/library");
  const audio = await screen.findByRole("button", { name: "聽 company 發音" });
  fireEvent.keyDown(window, { key: "/" });
  expect(screen.getByLabelText("搜尋單字或中文")).toHaveFocus();
  fireEvent.click(audio);
  expect(speak).toHaveBeenCalledWith(
    expect.objectContaining({ text: "company" }),
  );
  expect(screen.getByText("company").closest("details")).not.toHaveAttribute(
    "open",
  );
  expect(events).toHaveLength(0);
});

it("library star button toggles review/unseen progress, filters starred words, and retries failed saves", async () => {
  signedIn = true;
  open("/library");
  await screen.findByText("找到 1,000 個單字");
  const companyStar = await screen.findByRole("button", {
    name: "取消標記 company 為不熟",
  });
  expect(companyStar).toHaveAttribute("aria-pressed", "true");

  const passengerStar = screen.getByRole("button", {
    name: "標記 passenger 為不熟",
  });
  expect(passengerStar).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(passengerStar);

  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "取消標記 passenger 為不熟" }),
    ).toHaveAttribute("aria-pressed", "true"),
  );
  expect(events[0]).toMatchObject({
    entry_id: "word-0002",
    kind: "card",
    rating: "review",
  });

  fireEvent.click(screen.getByRole("checkbox", { name: /只看星號單字/ }));
  expect(await screen.findByText("找到 2 個單字")).toBeInTheDocument();

  failSave = true;
  fireEvent.click(
    screen.getByRole("button", { name: "取消標記 company 為不熟" }),
  );
  const retryButton = await screen.findByRole("button", { name: "重試" });
  expect(screen.getByText(/尚未確認儲存/)).toBeInTheDocument();
  expect(events).toHaveLength(2);
  expect(events[1]).toMatchObject({
    entry_id: "word-0001",
    kind: "card",
    rating: "unseen",
  });

  failSave = false;
  fireEvent.click(retryButton);
  expect(await screen.findByText("找到 1 個單字")).toBeInTheDocument();
  expect(events).toHaveLength(3);
  expect(events[2].event_id).toBe(events[1].event_id);
  expect(screen.getByText("passenger")).toBeInTheDocument();
  expect(
    screen.queryByText("company", { exact: true }),
  ).not.toBeInTheDocument();
});

it("guest clicking star in library prompts login and returns to library after signing in", async () => {
  open("/library");
  await screen.findByText("找到 1,000 個單字");
  fireEvent.click(screen.getByRole("button", { name: "標記 company 為不熟" }));
  expect(events).toHaveLength(0);
  expect(await screen.findByText(/登入後即可收藏單字/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "前往登入 / 註冊" }));
  await screen.findByRole("heading", { name: "登入" });
  fireEvent.change(screen.getByLabelText("電子信箱"), {
    target: { value: user.email },
  });
  fireEvent.change(screen.getByLabelText("密碼（12～128 字元）"), {
    target: { value: "a-long-test-password" },
  });
  fireEvent.click(screen.getByRole("button", { name: "登入" }));
  await screen.findByRole("heading", { name: "單字庫" });
  expect(
    await screen.findByRole("button", { name: "取消標記 company 為不熟" }),
  ).toHaveAttribute("aria-pressed", "true");
});

it("displays cold-start guidance and keeps guest listening usable when API gateway returns 502", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string) => {
      if (
        path.endsWith("/health/ready") ||
        path.endsWith("/auth/me") ||
        path.endsWith("/catalog/listening")
      ) {
        return new Response("<html>502 Bad Gateway</html>", { status: 502 });
      }
      throw new Error(`Unexpected request ${path}`);
    }),
  );
  open("/listening");
  expect(
    await screen.findByText(/帳號服務正在喚醒或暫時無回應（HTTP 502）/),
  ).toBeInTheDocument();
  expect(
    await screen.findByText(/後端喚醒中或暫時無回應（502）/),
  ).toBeInTheDocument();
  expect(await screen.findByText(/已改用內建離線聽力題庫/)).toBeInTheDocument();
});

it("progress page manages starred words (remove only), important questions bank, and mock exam history", async () => {
  signedIn = true;
  open("/progress");
  await screen.findByRole("heading", { name: "我的進度" });
  expect(await screen.findByText("company")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "聽 company 發音" }),
  ).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "從星號單字移除 company" }),
  );
  await waitFor(() =>
    expect(screen.queryByText("company")).not.toBeInTheDocument(),
  );
  expect(events[0]).toMatchObject({
    entry_id: "word-0001",
    kind: "card",
    rating: "unseen",
  });

  // Switch to Important Questions Bank tab
  fireEvent.click(screen.getByRole("tab", { name: /重要題庫/ }));
  expect(
    await screen.findByRole("heading", { name: "重要題庫（聽力＋閱讀）" }),
  ).toBeInTheDocument();

  // Switch to Mock Exam History tab
  fireEvent.click(screen.getByRole("tab", { name: /模擬考紀錄/ }));
  expect(
    await screen.findByRole("heading", { name: "模擬多益考試紀錄" }),
  ).toBeInTheDocument();
});

it("automatically wakes a sleeping backend via direct wake_url and recovers auth and offline catalog", async () => {
  const wakeUrl =
    "https://english-reps-api-staging-uvmg.onrender.com/api/v1/health/live";
  let backendAwake = false;
  let directWakeCalls = 0;

  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api-wake-config.json") {
        return json({ wake_url: wakeUrl });
      }
      if (path === wakeUrl) {
        expect(init).toMatchObject({
          method: "GET",
          mode: "no-cors",
          credentials: "omit",
          cache: "no-store",
        });
        directWakeCalls++;
        backendAwake = true;
        return new Response(null, { status: 200 });
      }
      if (!backendAwake) {
        return new Response("<html>502 Bad Gateway</html>", { status: 502 });
      }
      if (path.endsWith("/health/ready")) return json({ status: "ready" });
      if (path.endsWith("/auth/me")) return json(user);
      if (path.endsWith("/progress")) return json({ records: [] });
      if (path.endsWith("/catalog/listening"))
        return json({ entries: listening.entries });
      throw new Error(`Unexpected request ${path}`);
    }),
  );

  open("/listening");
  expect(await screen.findByText("服務已連線")).toBeInTheDocument();
  expect(await screen.findByText(user.email)).toBeInTheDocument();
  await waitFor(() =>
    expect(
      screen.queryByText(/帳號服務正在喚醒或暫時無回應/),
    ).not.toBeInTheDocument(),
  );
  await waitFor(() =>
    expect(
      screen.queryByText(/已改用內建離線聽力題庫/),
    ).not.toBeInTheDocument(),
  );
  expect(directWakeCalls).toBe(1);
});

it("recovers from Cloudflare 524 and network TypeError on PWA cold start using CacheStorage wake_url", async () => {
  const originalCaches = Object.getOwnPropertyDescriptor(globalThis, "caches");
  const wakeUrl =
    "https://english-reps-api-staging-uvmg.onrender.com/api/v1/health/live";
  const bucket = new Map<string, Response>([
    [
      "/api-wake-config.json",
      new Response(JSON.stringify({ wake_url: wakeUrl }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ],
  ]);
  const memoryCaches = {
    async open() {
      return {
        async match(key: RequestInfo | URL) {
          return bucket
            .get(typeof key === "string" ? key : key.toString())
            ?.clone();
        },
        async put(key: RequestInfo | URL, response: Response) {
          bucket.set(
            typeof key === "string" ? key : key.toString(),
            response.clone(),
          );
        },
        async delete(key: RequestInfo | URL) {
          return bucket.delete(typeof key === "string" ? key : key.toString());
        },
      };
    },
    async delete() {
      bucket.clear();
      return true;
    },
  };
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: memoryCaches,
  });

  let backendAwake = false;
  let directWakeCalls = 0;
  let configFetchedBeforeWake = false;
  let resolveWake!: () => void;
  const wakeGate = new Promise<void>((resolve) => {
    resolveWake = resolve;
  });

  try {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (path: string, init?: RequestInit) => {
        if (path === "/api-wake-config.json") {
          if (!backendAwake) configFetchedBeforeWake = true;
          return json({ wake_url: wakeUrl });
        }
        if (path === wakeUrl) {
          expect(init).toMatchObject({
            method: "GET",
            mode: "no-cors",
            credentials: "omit",
            cache: "no-store",
          });
          directWakeCalls++;
          await wakeGate;
          backendAwake = true;
          return new Response(null, { status: 200 });
        }
        if (!backendAwake) {
          if (path.endsWith("/auth/me")) {
            throw new TypeError("Failed to fetch");
          }
          return new Response("<html>524 A Timeout Occurred</html>", {
            status: 524,
          });
        }
        if (path.endsWith("/health/ready")) return json({ status: "ready" });
        if (path.endsWith("/auth/me")) return json(user);
        if (path.endsWith("/progress")) return json({ records: [] });
        if (path.endsWith("/catalog/vocabulary"))
          return json({ entries: words.entries });
        throw new Error(`Unexpected request ${path}`);
      }),
    );

    open("/library");
    expect(
      await screen.findByText(/帳號服務正在喚醒/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("帳號服務暫時無法連線。"),
    ).not.toBeInTheDocument();
    expect(await screen.findByText("找到 1,000 個單字")).toBeInTheDocument();
    expect(
      await screen.findByText(/已改用內建離線單字庫/),
    ).toBeInTheDocument();
    await waitFor(() => expect(directWakeCalls).toBe(1));
    expect(configFetchedBeforeWake).toBe(false);

    resolveWake();
    expect(await screen.findByText("服務已連線")).toBeInTheDocument();
    expect(await screen.findByText(user.email)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByText(/帳號服務正在喚醒/)).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(
        screen.queryByText(/已改用內建離線單字庫/),
      ).not.toBeInTheDocument(),
    );
    expect(directWakeCalls).toBe(1);
    expect(configFetchedBeforeWake).toBe(false);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  } finally {
    resolveWake();
    if (originalCaches) {
      Object.defineProperty(globalThis, "caches", originalCaches);
    } else {
      Reflect.deleteProperty(globalThis, "caches");
    }
  }
});

it("lets signed-in readers jump to a fixed question number without saving answers or position", async () => {
  signedIn = true;
  const page = open("/reading");
  const rows = reading.entries.filter((item) => item.part === 5);
  await screen.findByText(rows[0].prompt);
  expect(screen.getByRole("button", { name: "← 上一題" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "選題" }));
  fireEvent.click(screen.getByRole("button", { name: "Part 5 · 第 328 題" }));
  expect(screen.getByText(rows[327].prompt)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "下一題 →" })).toBeDisabled();
  fireEvent.click(
    screen.getByRole("group", { name: "選擇答案" }).querySelector("button")!,
  );
  expect(screen.getByText("題目與中文解析")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "← 上一題" }));
  expect(screen.getByText(rows[326].prompt)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "下一題 →" }));
  expect(screen.queryByText("題目與中文解析")).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText(/練習主題/), {
    target: { value: rows[1].topic },
  });
  expect(screen.getByText("Part 5 · 第 2 題")).toBeInTheDocument();
  expect(screen.getByText(rows[1].prompt)).toBeInTheDocument();
  page.unmount();
  open("/reading");
  await screen.findByText(rows[0].prompt);
  expect(events).toHaveLength(0);
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
});

it("moves by intact listening groups and only writes on explicit bookmarking", async () => {
  signedIn = true;
  open("/listening?part=3");
  const rows = listening.entries.filter((item) => item.part === 3);
  await screen.findByText("Part 3 · 第 1 組");
  fireEvent.click(screen.getByRole("button", { name: "選題" }));
  fireEvent.click(screen.getByRole("button", { name: "Part 3 · 第 2 組" }));
  for (const item of rows.slice(3, 6)) {
    expect(screen.getByText(item.prompt)).toBeInTheDocument();
  }
  fireEvent.click(
    screen
      .getByRole("group", { name: "第 1 小題選項" })
      .querySelector("button")!,
  );
  fireEvent.click(screen.getByRole("button", { name: "下一組 →" }));
  expect(screen.getByText(rows[6].prompt)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "← 上一組" }));
  expect(screen.getByText("已選 0 / 3 小題")).toBeInTheDocument();
  expect(events).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: /加入重要題庫/ }));
  await waitFor(() => expect(events).toHaveLength(3));
  expect(events.map((event) => event.entry_id)).toEqual(
    rows.slice(3, 6).map((item) => item.id),
  );
  fireEvent.click(screen.getByLabelText(/只練重要聽力/));
  expect(screen.getByText("Part 3 · 第 2 組")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "下一組 →" })).toBeDisabled();
});

it("supports whole-group display and whole-group starring for Listening Part 3 and Reading Part 6/7", async () => {
  signedIn = true;
  open("/listening");
  await screen.findByRole("button", { name: "A 回答 A" });

  fireEvent.click(screen.getByRole("tab", { name: /圖片描述/ }));
  expect(
    await screen.findByRole("img", { name: /Part 1/i }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "D 回答 D" })).toBeInTheDocument();

  // Part 3 shows all 3 sub-questions of the conversation together on one screen
  fireEvent.click(screen.getByRole("tab", { name: /簡短對話/ }));
  expect(
    await screen.findByText(/聽一段雙人對話，完成下方 3 個問題/),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("group", { name: "第 1 小題選項" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("group", { name: "第 3 小題選項" }),
  ).toBeInTheDocument();

  // Navigate to Reading Practice
  fireEvent.click(screen.getByRole("link", { name: "閱讀練習" }));
  expect(
    await screen.findByRole("heading", { name: "閱讀練習" }),
  ).toBeInTheDocument();

  // Part 6 shows passage + all 4 sub-questions together on one screen
  fireEvent.click(screen.getByRole("tab", { name: /短文填空/ }));
  expect(await screen.findByLabelText("閱讀文章")).toBeInTheDocument();
  expect(
    screen.getByRole("group", { name: "第 1 小題選項" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("group", { name: "第 4 小題選項" }),
  ).toBeInTheDocument();

  // Select all 4 sub-questions and submit the whole group; answering does not auto-star
  for (let i = 1; i <= 4; i++) {
    const groupEl = screen.getByRole("group", { name: `第 ${i} 小題選項` });
    fireEvent.click(groupEl.querySelector("button")!);
  }
  fireEvent.click(
    screen.getByRole("button", { name: "送出本題組答案（對答案）" }),
  );
  expect(await screen.findByText(/本篇答對/)).toBeInTheDocument();
  expect(events).toHaveLength(0);

  // Clicking whole-group star saves ALL 4 sub-questions of the group into Important Bank
  fireEvent.click(screen.getAllByRole("button", { name: /加入重要題庫/ })[0]);
  await waitFor(() => expect(events).toHaveLength(4));
  expect(events.every((e) => e.kind === "card" && e.rating === "review")).toBe(
    true,
  );
});

it("supports full TOEIC Reading Mock Exam flow with whole-group Part 6/7 screen, whole-group flagging, review, starring, and deletion", async () => {
  signedIn = true;
  open("/mock-exam");
  await screen.findByRole("heading", { name: "模擬測驗" });

  fireEvent.click(
    screen.getByRole("button", { name: "開始閱讀模擬考（100 題）" }),
  );
  expect(await screen.findByText(/答題卡（1–100）/)).toBeInTheDocument();

  // Jump directly to Question #31 (Part 6: a 4-question group, #31–34 shown together!)
  fireEvent.click(screen.getByRole("button", { name: /跳至第 31 題/ }));
  expect(await screen.findByLabelText("模擬考閱讀文章")).toBeInTheDocument();
  expect(
    screen.getByRole("group", { name: "第 31 題作答選項" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("group", { name: "第 34 題作答選項" }),
  ).toBeInTheDocument();

  // Answer #31 and flag the ENTIRE group (#31–34) for post-exam review
  fireEvent.click(
    screen
      .getByRole("group", { name: "第 31 題作答選項" })
      .querySelector("button")!,
  );
  fireEvent.click(
    screen.getByRole("button", { name: /標記本題組（考後檢討）/ }),
  );
  expect(
    await screen.findByRole("button", { name: /已標記本題組（考後檢討）/ }),
  ).toBeInTheDocument();
  expect(events).toHaveLength(0);

  // Submit mock exam
  fireEvent.click(screen.getByRole("button", { name: "交卷計分" }));
  fireEvent.click(await screen.findByRole("button", { name: "確定交卷" }));

  expect(
    await screen.findByRole("heading", { name: "閱讀模擬考成績與檢討" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: /錯題＋標記/ })).toBeInTheDocument();
  expect(
    screen.getByRole("tab", { name: /只看考中標記 \(1\)/ }),
  ).toBeInTheDocument();
  // Wrong answers were NOT auto-added to Important Bank
  expect(events).toHaveLength(0);

  // Filter to flagged group (#31–34) and manually star the WHOLE group into Important Bank
  fireEvent.click(screen.getByRole("tab", { name: /只看考中標記 \(1\)/ }));
  expect(await screen.findByText("第 31–34 題")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /加入重要題庫/ }));
  await waitFor(() => expect(events).toHaveLength(4));
  expect(events.every((e) => e.kind === "card" && e.rating === "review")).toBe(
    true,
  );

  // Delete the mock exam record
  fireEvent.click(screen.getByRole("button", { name: "刪除這次測驗" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "確定刪除此紀錄" }),
  );
  expect(
    await screen.findByRole("heading", { name: "模擬測驗" }),
  ).toBeInTheDocument();
  expect(mockExamsDb).toHaveLength(0);
});

it("supports Listening Mock Exam single-play with safety escape hatch, pause/resume, and deleting in-progress exam", async () => {
  signedIn = true;
  const utterances: SpeechSynthesisUtterance[] = [];
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      text: string;
      lang = "en-US";
      constructor(text: string) {
        this.text = text;
      }
    },
  );
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: {
      speak: (utterance: SpeechSynthesisUtterance) =>
        utterances.push(utterance),
      cancel: vi.fn(),
      getVoices: () => [],
    },
  });

  open("/mock-exam");
  await screen.findByRole("heading", { name: "模擬測驗" });
  fireEvent.click(
    screen.getByRole("button", { name: "開始聽力模擬考（100 題）" }),
  );
  // Part 1 question #1 has photo and single-play button
  expect(
    await screen.findByRole("img", { name: /Part 1/i }),
  ).toBeInTheDocument();
  const playBtn = screen.getByRole("button", {
    name: "▶ 播放本題音檔（限播一次）",
  });
  fireEvent.click(playBtn);
  for (let step = 0; step < 4; step++) {
    await waitFor(() => expect(utterances).toHaveLength(step + 1));
    utterances[step].onend?.(new Event("end") as SpeechSynthesisEvent);
  }
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "✓ 本段音檔已播放完畢（限播一次）" }),
    ).toBeDisabled(),
  );
  // Emergency escape hatch is available after single play
  expect(
    screen.getByRole("button", { name: "語音異常？緊急重播一次" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "沒聽到聲音？顯示英文文字" }),
  ).toBeInTheDocument();

  // Pause & save, verify it appears in "尚未完成的模擬測驗", then delete in-progress exam
  fireEvent.click(screen.getByRole("button", { name: "暫停並保存" }));
  expect(
    await screen.findByRole("heading", { name: "尚未完成的模擬測驗" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "繼續作答" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "刪除進度" }));
  fireEvent.click(await screen.findByRole("button", { name: "確定刪除" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("heading", { name: "尚未完成的模擬測驗" }),
    ).not.toBeInTheDocument(),
  );
  expect(mockExamsDb).toHaveLength(0);
});

it("redirects unauthenticated /study-plan visits to /login and back after signing in", async () => {
  signedIn = false;
  open("/study-plan");
  expect(
    await screen.findByRole("heading", { name: "登入" }),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("電子信箱"), {
    target: { value: "learner@example.com" },
  });
  fireEvent.change(screen.getByLabelText("密碼（12～128 字元）"), {
    target: { value: "a-long-test-password" },
  });
  fireEvent.click(screen.getByRole("button", { name: "登入" }));

  expect(
    await screen.findByRole("heading", { name: "設定你的多益目標" }),
  ).toBeInTheDocument();
});

it("autofills score from completed mock exams, generates a study plan, checks tasks, and deep-links to Reading Part 7", async () => {
  signedIn = true;
  const now = new Date().toISOString();
  mockExamsDb = [
    {
      id: "exam-l",
      section: "listening",
      status: "completed",
      question_ids: ["l1"],
      answers: {},
      flagged_ids: [],
      played_keys: [],
      current_index: 0,
      duration_seconds: 2700,
      remaining_seconds: 0,
      total_questions: 100,
      correct_count: 60,
      scaled_score: 300,
      wrong_ids: [],
      part_stats: [],
      created_at: now,
      updated_at: now,
      completed_at: now,
    },
    {
      id: "exam-r",
      section: "reading",
      status: "completed",
      question_ids: ["r1"],
      answers: {},
      flagged_ids: [],
      played_keys: [],
      current_index: 0,
      duration_seconds: 4500,
      remaining_seconds: 0,
      total_questions: 100,
      correct_count: 50,
      scaled_score: 250,
      wrong_ids: [],
      part_stats: [],
      created_at: now,
      updated_at: now,
      completed_at: now,
    },
  ];

  open("/study-plan");
  expect(
    await screen.findByRole("button", {
      name: /帶入最近模擬考推估總分（550 分：聽力 300＋閱讀 250）/,
    }),
  ).toBeInTheDocument();

  // Click autofill & submit default 785 / 3 months goal
  fireEvent.click(
    screen.getByRole("button", {
      name: /帶入最近模擬考推估總分（550 分：聽力 300＋閱讀 250）/,
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "閱讀 Part 7" }));
  fireEvent.click(
    screen.getByRole("button", { name: "使用 Gemini 生成讀書計畫" }),
  );

  expect(
    await screen.findByRole("heading", { name: "550 分 → 785 分" }),
  ).toBeInTheDocument();
  expect(studyPlanGeneratePayload).toMatchObject({
    current_score: 550,
    target_score: 785,
    duration_value: 3,
    duration_unit: "months",
    weak_areas: ["part7"],
  });
  expect(screen.getByText("已完成 0 / 2 項任務（0%）")).toBeInTheDocument();

  // Toggle first task checkbox
  fireEvent.click(
    screen.getByRole("checkbox", { name: /閱讀 Part 7 長篇理解練習/ }),
  );
  expect(
    await screen.findByText("已完成 1 / 2 項任務（50%）"),
  ).toBeInTheDocument();
  expect(studyPlanDb?.completed_task_ids).toEqual(["w1-t1"]);

  // Click task shortcut to Reading Part 7
  fireEvent.click(screen.getByRole("link", { name: "練閱讀 Part 7 →" }));
  expect(
    await screen.findByRole("heading", { name: "閱讀練習" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: /閱讀理解/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

it("shows unconfigured Gemini banner and supports deleting an active study plan", async () => {
  signedIn = true;
  studyPlanGeminiConfigured = false;
  const now = new Date().toISOString();
  studyPlanDb = {
    id: "plan-existing",
    current_score: 500,
    target_score: 700,
    duration_value: 2,
    duration_unit: "months",
    duration_weeks: 8,
    daily_minutes: 60,
    weak_areas: ["part5"],
    use_site_history: true,
    notes: "",
    plan_data: {
      overview: "既有讀書計畫摘要。",
      target_listening_score: 360,
      target_reading_score: 340,
      daily_routine: [{ activity: "文法題", minutes: 30, tip: "整理錯題" }],
      phases: [
        {
          phase_number: 1,
          title: "文法打底",
          week_range: "第 1–4 週",
          goal_score: "500–600 分",
          focus: "Part 5 高頻詞性",
        },
      ],
      weeks: [
        {
          block_index: 1,
          label: "第 1 週",
          theme: "Part 5 基礎",
          milestone: "完成 50 題",
          tasks: [
            {
              id: "w1-t1",
              title: "複習核心單字",
              description: "閱讀收藏單字的例句。",
              category: "vocabulary",
              target_part: null,
              estimated_minutes: 25,
            },
          ],
        },
      ],
      exam_tips: ["先看空格前後詞性"],
    },
    completed_task_ids: [],
    model_name: "gemini-2.5-flash",
    created_at: now,
    updated_at: now,
  };

  open("/study-plan");
  expect(await screen.findByText(/暫時無法產生新計畫/)).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "500 分 → 700 分" }),
  ).toBeInTheDocument();

  expect(screen.getByRole("link", { name: "前往單字庫 →" })).toHaveAttribute(
    "href",
    "/library",
  );
  fireEvent.click(screen.getByRole("button", { name: "刪除目前計畫" }));
  fireEvent.click(await screen.findByRole("button", { name: "確定刪除計畫" }));
  expect(
    await screen.findByRole("heading", { name: "設定你的多益目標" }),
  ).toBeInTheDocument();
  expect(studyPlanDb).toBeNull();
});

it("shows 安裝 App button on beforeinstallprompt, prompts install, and hides when accepted", async () => {
  open("/library");
  await screen.findByRole("heading", { name: "單字庫" });
  expect(
    screen.queryByRole("button", { name: "安裝 App" }),
  ).not.toBeInTheDocument();

  const prompt = vi.fn().mockResolvedValue(undefined);
  const installEvent = Object.assign(
    new Event("beforeinstallprompt", { cancelable: true }),
    {
      prompt,
      userChoice: Promise.resolve({ outcome: "accepted" as const }),
    },
  );
  window.dispatchEvent(installEvent);
  expect(installEvent.defaultPrevented).toBe(true);

  const installBtn = await screen.findByRole("button", { name: "安裝 App" });
  fireEvent.click(installBtn);
  await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "安裝 App" }),
    ).not.toBeInTheDocument(),
  );
});

it("shows 安裝 App button and opens/closes home-screen guide on iOS Safari", async () => {
  const originalUserAgent = Object.getOwnPropertyDescriptor(
    navigator,
    "userAgent",
  );
  const originalMaxTouchPoints = Object.getOwnPropertyDescriptor(
    navigator,
    "maxTouchPoints",
  );
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15",
  });
  Object.defineProperty(navigator, "maxTouchPoints", {
    configurable: true,
    value: 5,
  });

  try {
    open("/library");
    const installBtn = await screen.findByRole("button", { name: "安裝 App" });
    fireEvent.click(installBtn);

    const dialog = await screen.findByRole("dialog", {
      name: "安裝至主畫面說明",
    });
    expect(dialog).toHaveTextContent("加入主畫面");

    fireEvent.click(screen.getByRole("button", { name: "知道了" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "安裝至主畫面說明" }),
      ).not.toBeInTheDocument(),
    );
  } finally {
    if (originalUserAgent) {
      Object.defineProperty(navigator, "userAgent", originalUserAgent);
    }
    if (originalMaxTouchPoints) {
      Object.defineProperty(
        navigator,
        "maxTouchPoints",
        originalMaxTouchPoints,
      );
    }
  }
});
