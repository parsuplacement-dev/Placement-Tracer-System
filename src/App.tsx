import { lazy, Suspense, type ReactNode } from "react";
import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
} from "react-router-dom";
import { MotionPreferenceProvider } from "@/components/settings/MotionPreferenceProvider";
import { PwaProvider } from "@/components/pwa/PwaProvider";
import ThemeToggle from "@/components/ui/ThemeToggle";
import { ToastProvider } from "@/components/ui/Toast";
import AppErrorBoundary from "@/src/components/AppErrorBoundary";
import { AuthProvider, RequireUser, useAuth } from "@/src/auth/AuthProvider";
import NotFoundPage from "@/src/screens/NotFoundPage";
import SurveyRedirect from "@/src/screens/SurveyRedirect";
import UnauthorizedPage from "@/src/screens/UnauthorizedPage";
import { needsSignupName } from "@/lib/auth/signup-name";
import { ROLES, type Role } from "@/types";

const DriveFileBrowser = lazy(
  () => import("@/components/admin/files/DriveFileBrowser"),
);
const DashboardShell = lazy(() => import("@/src/layout/DashboardShell"));
const AccountsWorkspace = lazy(
  () => import("@/components/admin/accounts/AccountsWorkspace"),
);
const AlumniResponsesClient = lazy(
  () => import("@/components/responses/AlumniResponsesClient"),
);
const AdminDashboardPage = lazy(
  () => import("@/src/screens/AdminDashboardPage"),
);
const AdminResponsesPage = lazy(
  () => import("@/src/screens/AdminResponsesPage"),
);
const AdminManualResponsePage = lazy(
  () => import("@/src/screens/AdminManualResponsePage"),
);
const AdminResponseDetailsPage = lazy(
  () => import("@/src/screens/AdminResponseDetailsPage"),
);
const AdminStudiesPage = lazy(() => import("@/src/screens/AdminStudiesPage"));
const AlumniDashboardPage = lazy(
  () => import("@/src/screens/AlumniDashboardPage"),
);
const SettingsPageLazy = lazy(
  () => import("@/components/settings/SettingsPage"),
);
const SignInPage = lazy(() => import("@/src/screens/SignInPage"));
const SignUpPage = lazy(() => import("@/src/screens/SignUpPage"));

function HomeRoute() {
  const { status, user } = useAuth();

  if (status === "loading") return <p role="status">Checking your session…</p>;
  if (status === "error") {
    return (
      <p role="alert">The session service is unavailable. Try again later.</p>
    );
  }
  if (!user) return <Navigate to="/signin" replace />;
  if (needsSignupName(user)) return <Navigate to="/signup" replace />;
  return (
    <Navigate to={user.role === ROLES.ALUMNI ? "/alumni" : "/admin"} replace />
  );
}

function AuthPageLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh w-full min-w-0">
      <div className="fixed right-4 top-4 z-10 w-fit">
        <ThemeToggle placement="floating" />
      </div>
      <main className="flex-1 px-4">
        <div className="mx-auto min-h-full w-full max-w-6xl place-content-center place-items-center px-0 py-8 md:px-4">
          {children}
        </div>
      </main>
    </div>
  );
}

function ProtectedShell({ roles }: { roles: Role[] }) {
  return (
    <RequireUser roles={roles}>
      <DashboardShell>
        <Outlet />
      </DashboardShell>
    </RequireUser>
  );
}

function SettingsRoute() {
  const { user } = useAuth();
  if (!user) return null;

  return (
    <SettingsPageLazy
      name={user.name}
      email={user.email}
      role={user.role}
      pictureUrl={user.pictureUrl}
    />
  );
}

function AdminAccountsRoute() {
  const { user } = useAuth();
  if (!user) return null;
  return <AccountsWorkspace currentUserId={user.id} />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <PwaProvider>
          <ToastProvider>
            <MotionPreferenceProvider>
              <AppErrorBoundary>
                <Suspense fallback={<p role="status">Loading page…</p>}>
                  <Routes>
                    <Route path="/" element={<HomeRoute />} />
                    <Route
                      path="/signin"
                      element={
                        <AuthPageLayout>
                          <SignInPage />
                        </AuthPageLayout>
                      }
                    />
                    <Route
                      path="/signup"
                      element={
                        <AuthPageLayout>
                          <SignUpPage />
                        </AuthPageLayout>
                      }
                    />
                    <Route
                      path="/unauthorized"
                      element={<UnauthorizedPage />}
                    />

                    <Route
                      element={
                        <ProtectedShell
                          roles={[ROLES.ADMIN, ROLES.COORDINATOR]}
                        />
                      }
                    >
                      <Route path="/admin" element={<AdminDashboardPage />} />
                      <Route
                        path="/admin/responses"
                        element={<AdminResponsesPage />}
                      />
                      <Route
                        path="/admin/responses/manual"
                        element={<AdminManualResponsePage />}
                      />
                      <Route
                        path="/admin/responses/:id"
                        element={<AdminResponseDetailsPage />}
                      />
                      <Route
                        path="/admin/settings"
                        element={<SettingsRoute />}
                      />
                    </Route>

                    <Route element={<ProtectedShell roles={[ROLES.ADMIN]} />}>
                      <Route
                        path="/admin/studies"
                        element={<AdminStudiesPage />}
                      />
                      <Route
                        path="/admin/accounts"
                        element={<AdminAccountsRoute />}
                      />
                      <Route
                        path="/admin/files"
                        element={<DriveFileBrowser />}
                      />
                    </Route>

                    <Route element={<ProtectedShell roles={[ROLES.ALUMNI]} />}>
                      <Route path="/alumni" element={<AlumniDashboardPage />} />
                      <Route
                        path="/alumni/responses"
                        element={<AlumniResponsesClient />}
                      />
                      <Route
                        path="/alumni/settings"
                        element={<SettingsRoute />}
                      />
                      <Route
                        path="/alumni/survey"
                        element={<SurveyRedirect />}
                      />
                    </Route>
                    <Route path="*" element={<NotFoundPage />} />
                  </Routes>
                </Suspense>
              </AppErrorBoundary>
            </MotionPreferenceProvider>
          </ToastProvider>
        </PwaProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
