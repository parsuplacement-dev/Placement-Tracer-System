import { useEffect, useState } from "react";
import ManualResponseEntry from "../components/admin/responses/ManualResponseEntry";
import ErrorState from "../components/ui/ErrorState";
import LoadingState from "../components/ui/LoadingState";
import { friendlyRequestMessage, readApiJson } from "../../lib/api/client-errors";
import type { StudyPeriodSummary } from "../../types";

interface StudiesPayload {
  studies: StudyPeriodSummary[];
  allowedProgramValues: string[] | null;
}

export default function AdminManualResponsePage() {
  const [payload, setPayload] = useState<StudiesPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function loadStudies() {
      setError(null);
      try {
        const response = await fetch("/api/admin/studies", {
          cache: "no-store",
          credentials: "include",
          signal: controller.signal,
        });
        const result = await readApiJson<{
          success: boolean;
          data?: StudiesPayload;
        }>(response, "Available tracer studies could not be loaded.");
        if (!result.data) {
          throw new Error("Available tracer studies could not be loaded.");
        }
        setPayload(result.data);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          friendlyRequestMessage(
            loadError,
            "Available tracer studies could not be loaded.",
          ),
        );
      }
    }

    void loadStudies();
    return () => controller.abort();
  }, [retry]);

  if (error) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-5 px-5">
        <header>
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">
            Add Manual Response
          </h1>
          <p className="mt-1 text-sm leading-6 text-muted-foreground sm:text-base">
            Transcribe a historical response collected through Google Forms.
          </p>
        </header>
        <ErrorState
          message={error}
          retryLabel="Try again"
          onRetry={() => setRetry((current) => current + 1)}
        />
      </div>
    );
  }
  if (!payload) {
    return (
      <div className="mx-auto w-full max-w-5xl space-y-6 pb-16">
        <header>
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">
            Add Manual Response
          </h1>
          <p className="mt-1 text-sm leading-6 text-muted-foreground sm:text-base">
            Transcribe a historical response collected through Google Forms.
          </p>
        </header>
        <LoadingState message="Loading tracer studies…" />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 pb-16">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">
          Add Manual Response
        </h1>
        <p className="mt-1 text-sm leading-6 text-muted-foreground sm:text-base">
          Transcribe a historical response collected through Google Forms.
        </p>
      </header>
      <ManualResponseEntry
        studies={payload.studies.filter((study) => study.status !== "archived")}
        allowedProgramValues={payload.allowedProgramValues}
      />
    </div>
  );
}
