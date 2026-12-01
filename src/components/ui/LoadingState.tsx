interface LoadingStateProps {
  message?: string;
  title?: string;
  className?: string;
  fullPage?: boolean;
}

export default function LoadingState({
  message = "Loading...",
  title,
  className = "",
  fullPage = false,
}: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={`w-full ${
        fullPage ? "min-h-dvh px-4 py-6 sm:px-6 sm:py-8" : "min-h-48"
      } ${className}`}
    >
      <span className="sr-only">{message}</span>
      <div
        className={`w-full space-y-5 ${fullPage ? "mx-auto max-w-6xl" : ""}`}
      >
        {title && (
          <div className="space-y-3">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground">
              {title}
            </h1>
            <div
              aria-hidden="true"
              className="h-4 w-2/3 max-w-lg animate-pulse rounded bg-muted"
            />
          </div>
        )}
        <div aria-hidden="true" className="animate-pulse space-y-5">
          <div className="h-36 rounded-3xl border border-border bg-card sm:h-44" />
          <div className="grid gap-5 md:grid-cols-2">
            <div className="h-40 rounded-3xl border border-border bg-card" />
            <div className="h-40 rounded-3xl border border-border bg-card" />
          </div>
        </div>
      </div>
    </div>
  );
}
