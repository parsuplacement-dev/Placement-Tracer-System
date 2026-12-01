import { useEffect, useState } from "react";
import StudyScheduler, {
  type StudiesPayload,
} from "../components/admin/studies/StudyScheduler";
import { Button } from "../components/ui/button";
import { LuPlus } from "../components/ui/icons";
import LoadingState from "../components/ui/LoadingState";
import { useToast } from "../components/ui/Toast";

type StudiesResponse = {
  success: boolean;
  data?: StudiesPayload;
  message?: string;
};

export default function AdminStudiesPage() {
  const { showToast } = useToast();
  const [data, setData] = useState<StudiesPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/admin/studies", {
      cache: "no-store",
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (response) => {
        const result = (await response.json()) as StudiesResponse;
        if (!response.ok || !result.success || !result.data) {
          throw new Error(result.message ?? "Failed to load studies.");
        }
        setData(result.data);
      })
      .catch((loadError: unknown) => {
        if (controller.signal.aborted) return;
        const message =
          loadError instanceof Error
            ? loadError.message
            : "Failed to load studies.";
        setError(message);
        showToast({ message, type: "error" });
      });

    return () => controller.abort();
  }, [showToast]);

  const header = (
    <header className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-border bg-card/80 p-5 shadow-lg">
      <div className="min-w-0 flex-1 basis-72">
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">
          Tracer Studies
        </h1>
        <p className="mt-1 text-sm leading-6 text-muted-foreground sm:text-base">
          Create studies, manually control access, and export responses.
        </p>
      </div>
      <Button type="button" variant="default" disabled={!data}>
        <LuPlus size={16} animated />
        Create Study
      </Button>
    </header>
  );

  if (error) {
    return (
      <div className="space-y-6">
        {header}
        <p
          className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-sm text-destructive"
          role="alert"
        >
          {error}
        </p>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="space-y-6">
        {header}
        <LoadingState message="Loading studies…" />
      </div>
    );
  }

  return <StudyScheduler initialData={data} />;
}
