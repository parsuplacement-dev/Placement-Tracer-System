import { graduateTracerV1 } from "@/lib/forms/registry";
import type { Survey } from "@/types";

export { formResponseToSurvey } from "./form-response-view";

const answerKeys = graduateTracerV1.sections.flatMap(
  (section) => section.fieldKeys,
);

export function surveyToAnswers(survey: Survey): Record<string, unknown> {
  const values = survey as unknown as Record<string, unknown>;

  return Object.fromEntries(answerKeys.map((key) => [key, values[key]]));
}
