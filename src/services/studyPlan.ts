import type {
  StudyPlan,
  StudyPlanGenerateInput,
  StudyPlanStatus,
} from "../domain/types";
import { request } from "./api";

export async function getStudyPlan(): Promise<StudyPlanStatus> {
  return request<StudyPlanStatus>("/study-plan");
}

export async function generateStudyPlan(
  input: StudyPlanGenerateInput,
): Promise<StudyPlan> {
  const data = await request<{ plan: StudyPlan }>("/study-plan/generate", {
    method: "POST",
    body: input,
  });
  return data.plan;
}

export async function updateStudyPlanTasks(
  completedTaskIds: string[],
): Promise<StudyPlan> {
  const data = await request<{ plan: StudyPlan }>("/study-plan/tasks", {
    method: "PATCH",
    body: { completed_task_ids: completedTaskIds },
  });
  return data.plan;
}

export async function deleteStudyPlan(): Promise<void> {
  await request<void>("/study-plan", { method: "DELETE" });
}
