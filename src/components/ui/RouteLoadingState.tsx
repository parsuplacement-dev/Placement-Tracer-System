import { useLocation } from "react-router-dom";

import LoadingState from "./LoadingState";

function DashboardNavigationSkeleton() {
  return (
    <>
      <aside
        aria-hidden="true"
        className="fixed z-10 hidden h-svh w-66 max-w-5/6 flex-col overflow-hidden border-r border-border bg-card px-2.5 py-4 shadow-xl md:flex"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 px-3">
          <div className="size-7 shrink-0 rounded-lg bg-muted" />
          <div className="h-5 w-28 rounded bg-muted" />
        </div>
        <div className="my-3 shrink-0 border-t border-border" />
        <nav className="flex min-h-0 flex-1 animate-pulse flex-col gap-5 overflow-hidden px-3 pt-1">
          {[2, 2, 2].map((rows, group) => (
            <div key={group} className="space-y-2">
              <div className="h-3 w-24 rounded bg-muted" />
              {Array.from({ length: rows }, (_, row) => (
                <div key={row} className="h-10 rounded-xl bg-muted/70" />
              ))}
            </div>
          ))}
        </nav>
        <div className="mt-3 shrink-0 animate-pulse space-y-2 border-t border-border pt-3">
          <div className="h-10 rounded-xl bg-muted/70" />
          <div className="h-10 rounded-xl bg-muted/70" />
        </div>
      </aside>
      <div aria-hidden="true" className="hidden w-66 shrink-0 md:block" />
      <nav
        aria-hidden="true"
        className="fixed right-0 bottom-0 left-0 z-50 rounded-t-4xl border border-b-0 border-border bg-background p-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-xl md:hidden"
      >
        <div className="flex animate-pulse justify-around">
          {Array.from({ length: 4 }, (_, item) => (
            <div
              key={item}
              className="flex h-12 min-w-0 flex-1 flex-col items-center justify-center gap-1.5"
            >
              <div className="size-6 rounded-full bg-muted" />
              <div className="h-2.5 w-10 rounded bg-muted" />
            </div>
          ))}
        </div>
      </nav>
    </>
  );
}

function getPageTitle(pathname: string) {
  const path = pathname.replace(/\/+$/, "") || "/";

  if (path === "/admin" || path === "/alumni") return "Dashboard";
  if (path === "/admin/settings" || path === "/alumni/settings") {
    return "Settings";
  }
  if (path === "/admin/responses/manual") return "Add Manual Response";
  if (path.startsWith("/admin/responses/")) return "Response details";
  if (path === "/admin/responses" || path === "/alumni/responses") {
    return "Responses";
  }
  if (path === "/admin/studies") return "Tracer Studies";
  if (path === "/admin/accounts") return "Accounts";
  if (path === "/admin/files") return "Files";
  if (path === "/signin") return "Sign in";
  if (path === "/signup") return "Account setup";

  return "Placement Tracer System";
}

export default function RouteLoadingState({
  message = "Loading page…",
}: {
  message?: string;
}) {
  const { pathname } = useLocation();
  const title = getPageTitle(pathname);
  const isProtectedRoute = /^\/(admin|alumni)(?:\/|$)/.test(pathname);

  if (isProtectedRoute) {
    return (
      <div className="flex min-h-svh w-full min-w-0">
        <DashboardNavigationSkeleton />
        <main className="min-w-0 flex-1 px-4 sm:px-6">
          <div className="mx-auto min-h-full w-full max-w-6xl py-6 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:p-8">
            <LoadingState title={title} message={message} />
          </div>
        </main>
      </div>
    );
  }

  return <LoadingState fullPage title={title} message={message} />;
}
