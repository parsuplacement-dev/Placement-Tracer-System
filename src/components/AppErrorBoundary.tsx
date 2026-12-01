import { Component, type ReactNode } from "react";
import ErrorState from "@/components/ui/ErrorState";

interface AppErrorBoundaryState {
  hasError: boolean;
}

export default class AppErrorBoundary extends Component<
  { children: ReactNode },
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    console.error("Vite application render failed", error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto flex min-h-[60dvh] w-full max-w-3xl items-center px-5">
          <ErrorState
            message="This section could not be displayed. Your saved records were not changed."
            retryLabel="Reload the application"
            onRetry={() => window.location.reload()}
          />
        </div>
      );
    }

    return this.props.children;
  }
}
