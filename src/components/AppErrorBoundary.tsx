import { Component, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { Button } from "./ui/button";
import StatusPage from "./ui/StatusPage";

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
        <StatusPage
          code="500"
          title="This page could not load"
          description="Something went wrong while displaying this page. Your saved records were not changed."
          icon={TriangleAlert}
          tone="destructive"
        >
          <Button type="button" onClick={() => window.location.reload()}>
            Reload the application
          </Button>
        </StatusPage>
      );
    }

    return this.props.children;
  }
}
