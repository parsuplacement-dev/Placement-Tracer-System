import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import ResponseWorkspace from "@/components/responses/ResponseWorkspace";
import ErrorState from "@/components/ui/ErrorState";
import { friendlyRequestMessage } from "@/lib/api/client-errors";
import type { Survey } from "@/types";
import NotFoundPage from "@/src/screens/NotFoundPage";

interface ResponsePayload {
  response: Survey;
}

export default function AdminResponseDetailsPage() {
  const { id } = useParams();
  const [payload, setPayload] = useState<ResponsePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!id) return;

    const controller = new AbortController();

    async function loadResponse() {
      setError(null);
      setNotFound(false);
      try {
        const response = await fetch(`/api/admin/responses/${id}`, {
          cache: "no-store",
          credentials: "include",
          signal: controller.signal,
        });
        if (response.status === 404) {
          setNotFound(true);
          return;
        }
        const result = (await response.json()) as {
          success?: boolean;
          response?: Survey;
          message?: string;
        };
        if (!response.ok || !result.success || !result.response) {
          throw new Error(result.message ?? "Failed to load response.");
        }
        setPayload({ response: result.response });
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          friendlyRequestMessage(
            loadError,
            "This response could not be loaded.",
          ),
        );
      }
    }

    void loadResponse();
    return () => controller.abort();
  }, [id, retry]);

  if (!id || notFound) return <NotFoundPage />;
  if (error) {
    return (
      <div className="mx-auto flex min-h-[60dvh] w-full max-w-3xl items-center px-5">
        <ErrorState
          message={error}
          retryLabel="Refresh this section"
          onRetry={() => setRetry((current) => current + 1)}
        />
      </div>
    );
  }
  if (!payload) return <p role="status">Loading response…</p>;

  return (
    <ResponseWorkspace
      survey={payload.response}
      isNew={false}
      responseId={id}
      readOnly
    />
  );
}
