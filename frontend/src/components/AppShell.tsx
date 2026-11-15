import { useState } from "react";
import { NavLink, Navigate, Outlet, useLocation } from "react-router-dom";
import {
  BookOpen, Boxes, Building2, Calculator, ClipboardCheck, FileSpreadsheet,
  HardHat, LayoutDashboard, ListChecks, LogOut, Menu, Receipt, Settings, ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { useLogout, useMe } from "@/lib/session";
import { cn } from "@/lib/utils";
import type { UserOut } from "@/lib/types";

const NAV = [
  {
    section: "Operate",
    items: [
      { to: "/", label: "Dashboard", icon: LayoutDashboard, perm: "dashboard:read" },
      { to: "/projects", label: "Projects", icon: Building2, perm: "project:read" },
      { to: "/approvals", label: "Approvals", icon: ClipboardCheck, perm: "dashboard:read" },
      { to: "/tasks", label: "Tasks & Follow-ups", icon: ListChecks, perm: "project:read" },
    ],
  },
  {
    section: "Engineering",
    items: [
      { to: "/references", label: "SOR / DSR Library", icon: BookOpen, perm: "reference:read" },
      { to: "/documents", label: "Documents & AI Match", icon: FileSpreadsheet, perm: "document:read" },
    ],
  },
  {
    section: "Finance",
    items: [
      { to: "/accounting", label: "Accounting", icon: Calculator, perm: "accounting:read" },
      { to: "/gst", label: "GST & Inventory", icon: Boxes, perm: "gst:read" },
      { to: "/registers", label: "Site Registers", icon: HardHat, perm: "register:read" },
      { to: "/reports", label: "Reports", icon: Receipt, perm: "report:export" },
    ],
  },
  {
    section: "Administration",
    items: [
      { to: "/master", label: "Master Data", icon: BookOpen, perm: "project:read" },
      { to: "/admin", label: "Users, Tax & Audit", icon: Settings, perm: "user:manage" },
    ],
  },
];

const TITLES: Record<string, string> = {
  "/": "Executive Dashboard",
  "/projects": "Projects",
  "/references": "Reference Library",
  "/documents": "Documents & AI Match Verification",
  "/approvals": "Approval Queue",
  "/accounting": "Accounting & Finance",
  "/registers": "Construction Registers",
  "/reports": "Reports & Exports",
  "/admin": "Administration",
  "/master": "Master Data",
  "/tasks": "Tasks & Follow-ups",
  "/gst": "GST & Inventory",
};

function NavList({ me, onNavigate }: { me: UserOut; onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-5 py-5">
        <div className="flex h-9 w-9 items-center justify-center rounded-md bg-[#0284C7]">
          <HardHat className="h-5 w-5 text-white" />
        </div>
        <div>
          <p className="font-heading text-sm font-bold leading-tight">ConstrucERP</p>
          <p className="text-[11px] text-slate-400">Estimation · BOQ · Billing</p>
        </div>
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 pb-4">
        {NAV.map((group) => {
          const items = group.items.filter((i) => me.permissions.includes(i.perm));
          if (!items.length) return null;
          return (
            <div key={group.section}>
              <p className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{group.section}</p>
              <div className="space-y-0.5">
                {items.map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={to === "/"}
                    onClick={onNavigate}
                    data-testid={`nav-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`}
                    className={({ isActive }) =>
                      cn(
                        "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] transition-colors duration-150",
                        isActive
                          ? "bg-[#1E293B] font-semibold text-white"
                          : "text-slate-300 hover:bg-[#1E293B]/70 hover:text-white",
                      )
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {label}
                  </NavLink>
                ))}
              </div>
            </div>
          );
        })}
      </nav>
      <div className="border-t border-[#1E293B] px-4 py-3">
        <p className="truncate text-[13px] font-semibold">{me.name}</p>
        <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
          <ShieldCheck className="h-3 w-3 text-[#38BDF8]" /> {me.role_label}
        </p>
      </div>
    </div>
  );
}

export default function AppShell() {
  const { data: me, isLoading, isError } = useMe();
  const logout = useLogout();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="flex min-h-svh items-center justify-center bg-[#F8FAFC]" data-testid="shell-loading">
        <p className="text-sm text-muted-foreground">Loading ConstrucERP…</p>
      </div>
    );
  }
  if (isError || !me) return <Navigate to="/login" replace />;

  const title = TITLES[location.pathname] ?? "Project Workspace";

  return (
    <div className="min-h-svh bg-[#F8FAFC]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 bg-[#0B132B] text-[#F8FAFC] lg:block" data-testid="sidebar">
        <NavList me={me} />
      </aside>

      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur lg:pl-72">
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetTrigger render={<Button variant="ghost" size="icon" className="lg:hidden" data-testid="sidebar-toggle-button" />}>
            <Menu className="h-5 w-5" />
          </SheetTrigger>
          <SheetContent side="left" className="w-72 bg-[#0B132B] p-0 text-[#F8FAFC]">
            <SheetTitle className="sr-only">Navigation</SheetTitle>
            <NavList me={me} onNavigate={() => setMobileOpen(false)} />
          </SheetContent>
        </Sheet>
        <h2 className="font-heading text-[15px] font-bold" data-testid="topbar-title">{title}</h2>
        <div className="ml-auto flex items-center gap-2">
          <Badge variant="outline" className="hidden border-sky-200 bg-[#F0F9FF] text-[#0C4A6E] sm:inline-flex" data-testid="role-badge">
            {me.role_label}
          </Badge>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 text-muted-foreground"
            data-testid="logout-button"
            onClick={async () => {
              await logout();
              window.location.href = "/login";
            }}
          >
            <LogOut className="h-4 w-4" /> <span className="hidden sm:inline">Sign out</span>
          </Button>
        </div>
      </header>

      <main className="p-4 pt-6 lg:pl-[17.5rem] md:p-6 lg:pr-8">
        <div className="mx-auto max-w-[1400px] space-y-6" data-testid="page-content">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
