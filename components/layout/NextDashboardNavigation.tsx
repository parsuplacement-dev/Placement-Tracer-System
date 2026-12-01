"use client";

import { usePathname, useRouter } from "next/navigation";
import type { Role } from "@/types";
import DashboardNavigation from "@/components/layout/DashboardNavigation";

export default function NextDashboardNavigation({ role }: { role: Role }) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();

  function navigate(href: string) {
    if (href === pathname) {
      router.refresh();
      return;
    }
    router.push(href);
  }

  return (
    <DashboardNavigation
      role={role}
      pathname={pathname}
      onNavigate={navigate}
    />
  );
}
