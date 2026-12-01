import { useLocation, useNavigate } from "react-router-dom";
import RoleChangeNotice from "@/components/auth/RoleChangeNotice";
import SessionKeepAlive from "@/components/auth/SessionKeepAlive";
import DashboardNavigation from "@/components/layout/DashboardNavigation";
import { ROLES } from "@/types";
import { useAuth } from "@/src/auth/AuthProvider";
import type { ReactNode } from "react";

export default function DashboardShell({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  return (
    <div className="flex min-h-svh w-full min-w-0">
      <RoleChangeNotice hasNotice={Boolean(user?.roleChangeNotice)} />
      <SessionKeepAlive />
      <DashboardNavigation
        role={user?.role ?? ROLES.ALUMNI}
        pathname={pathname}
        onNavigate={(href) => {
          if (href === pathname) {
            window.location.reload();
          } else {
            navigate(href);
          }
        }}
      />
      <main className="min-w-0 flex-1 px-4 sm:px-6">
        <div className="mx-auto min-h-full w-full max-w-6xl py-6 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:p-8">
          {children}
        </div>
      </main>
    </div>
  );
}
