import { useEffect, useState } from "react";
import StudyScheduler, {
  type StudiesPayload,
} from "@/components/admin/studies/StudyScheduler";
import { useToast } from "@/components/ui/Toast";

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

  if (error) {
    return (
      <p
        className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5 text-sm text-destructive"
        role="alert"
      >
        {error}
      </p>
    );
  }
  if (!data) return <p role="status">Loading studies…</p>;

  return <StudyScheduler initialData={data} />;
}
