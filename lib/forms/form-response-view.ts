import { defaultSurvey } from "../surveys/defaults.ts";
import type { FormResponse } from "../../types/forms.ts";
import type { Survey } from "../../types/survey.ts";
import type { SurveyDocument } from "../../types/survey-document.ts";

export function formResponseToSurvey(
  response: FormResponse,
  documents: SurveyDocument[] = [],
): Survey {
  return {
    ...defaultSurvey,
    ...(response.answers as Partial<Survey>),
    id: response.id,
    userId: response.userId ?? "",
    documents,
    createdAt: response.createdAt,
    updatedAt: response.updatedAt,
  };
}
