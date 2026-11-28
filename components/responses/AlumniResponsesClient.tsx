"use client";

import { useEffect, useState } from "react";

import ErrorState from "@/components/ui/ErrorState";
import ResponseWorkspace from "@/components/responses/ResponseWorkspace";
import { friendlyRequestMessage, readApiJson } from "@/lib/api/client-errors";
import { formResponseToSurvey } from "@/lib/forms/graduate-tracer-adapter";
import { defaultSurvey } from "@/lib/surveys/defaults";
import type { FormResponse, StudyContext, SurveyDocument } from "@/types";

interface AlumniResponsesPayload {
  userId: string;
  context: StudyContext | null;
  response: FormResponse | null;
  documents: SurveyDocument[];
}

export default function AlumniResponsesClient() {
  const [payload, setPayload] = useState<AlumniResponsesPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setRetrying(true);
      setError(null);

      try {
        const response = await fetch("/api/alumni/responses", {
          credentials: "include",
          cache: "no-store",
          signal: controller.signal,
        });
        const result = await readApiJson<{
          success: boolean;
          data?: AlumniResponsesPayload;
        }>(response, "Your tracer response could not be loaded.");

        if (!result.data) throw new Error("Your tracer response could not be loaded.");
        setPayload(result.data);
      } catch (requestError) {
        if (controller.signal.aborted) return;
        setPayload(null);
        setError(
          friendlyRequestMessage(
            requestError,
            requestError instanceof Error
              ? requestError.message
              : "Your tracer response could not be loaded.",
          ),
        );
      } finally {
        if (!controller.signal.aborted) setRetrying(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [retry]);

  if (error) {
    return (
      <div className="mx-auto flex min-h-[60dvh] w-full max-w-3xl items-center px-5">
        <ErrorState
          message={error}
          retryLabel="Try again"
          onRetry={() => setRetry((current) => current + 1)}
          retrying={retrying}
        />
      </div>
    );
  }

  if (!payload) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-6" role="status" aria-live="polite">
        <span className="sr-only">Loading your tracer response</span>
        <div className="space-y-3">
          <div className="h-3 w-36 animate-pulse rounded bg-muted" />
          <div className="h-9 w-3/4 animate-pulse rounded bg-muted" />
          <div className="h-5 w-full max-w-xl animate-pulse rounded bg-muted" />
        </div>
        <div className="min-h-56 animate-pulse rounded-3xl border border-border bg-card" />
      </div>
    );
  }

  const { context, response, documents, userId } = payload;
  if (!context) {
    return (
      <div className="w-full max-w-5xl rounded-3xl border border-warning/30 bg-warning/10 p-8 text-center text-warning">
        <h1 className="text-2xl font-semibold">No tracer study available</h1>
        <p className="mt-2 text-sm">
          There is no open study or previous response to display right now.
        </p>
      </div>
    );
  }

  const responseView = response
    ? formResponseToSurvey(response, documents)
    : { ...defaultSurvey, userId };
  const readOnly = context.study.status !== "open";

  return (
    <div className="flex flex-col items-center justify-center gap-8">
      <div className="w-full max-w-5xl text-left">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Academic Year {context.study.academicYear}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">
          {context.study.title}
        </h1>
        <p className="text-muted-foreground">
          {readOnly
            ? "This study is closed. Your response is available in read-only mode."
            : "Please answer all fields completely and accurately."}
        </p>
      </div>
      <ResponseWorkspace
        survey={responseView}
        isNew={!response}
        updatedAt={response?.updatedAt}
        responseId={response?.id}
        responseStatus={response?.status ?? "draft"}
        studyId={context.study.id}
        readOnly={readOnly}
      />
    </div>
  );
}
