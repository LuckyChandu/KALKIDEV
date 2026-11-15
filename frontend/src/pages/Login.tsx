import { useState } from "react";
import { Navigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { HardHat, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMe, loginRequest } from "@/lib/session";

const ROLE_ACCOUNTS: { role: string; label: string; email: string }[] = [
  { role: "super_admin", label: "Super Administrator", email: "admin@buildcorp.in" },
  { role: "org_admin", label: "Organization Administrator", email: "orgadmin@buildcorp.in" },
  { role: "project_manager", label: "Project Manager", email: "pm@buildcorp.in" },
  { role: "executive_engineer", label: "Executive Engineer", email: "ee@buildcorp.in" },
  { role: "assistant_engineer", label: "Assistant Engineer", email: "ae@buildcorp.in" },
  { role: "junior_engineer", label: "Junior Engineer", email: "je@buildcorp.in" },
  { role: "quantity_surveyor", label: "Quantity Surveyor", email: "qs@buildcorp.in" },
  { role: "estimation_engineer", label: "Estimation Engineer", email: "estimation@buildcorp.in" },
  { role: "billing_engineer", label: "Billing Engineer", email: "billing@buildcorp.in" },
  { role: "accountant", label: "Accountant", email: "accounts@buildcorp.in" },
  { role: "contractor", label: "Contractor", email: "contractor@buildcorp.in" },
  { role: "client_representative", label: "Client Representative", email: "client@buildcorp.in" },
  { role: "auditor", label: "Auditor", email: "auditor@buildcorp.in" },
  { role: "viewer", label: "Management Viewer", email: "viewer@buildcorp.in" },
];

const DEMO_ACCOUNTS: { label: string; email: string }[] = [
  { label: "Super Admin", email: "admin@buildcorp.in" },
  { label: "Executive Engineer", email: "ee@buildcorp.in" },
  { label: "Assistant Engineer", email: "ae@buildcorp.in" },
  { label: "Junior Engineer", email: "je@buildcorp.in" },
  { label: "Quantity Surveyor", email: "qs@buildcorp.in" },
  { label: "Billing Engineer", email: "billing@buildcorp.in" },
  { label: "Accountant", email: "accounts@buildcorp.in" },
  { label: "Contractor", email: "contractor@buildcorp.in" },
  { label: "Client Rep", email: "client@buildcorp.in" },
  { label: "Auditor", email: "auditor@buildcorp.in" },
];

export default function Login() {
  const qc = useQueryClient();
  const [role, setRole] = useState("super_admin");
  const [email, setEmail] = useState("admin@buildcorp.in");
  const [password, setPassword] = useState("Build@2026");
  const [error, setError] = useState("");
  const me = useMe();

  const login = useMutation({
    mutationFn: () => loginRequest(email.trim(), password),
    onSuccess: (user) => {
      qc.setQueryData(["me"], user);
      toast.success(`Signed in as ${user.name} — ${user.role_label}`);
      window.location.href = "/";
    },
    onError: (e: Error) => setError(e.message),
  });

  if (!me.isLoading && me.data) return <Navigate to="/" replace />;

  return (
    <div className="flex min-h-svh" data-testid="login-page">
      <div
        className="relative hidden flex-1 flex-col justify-between p-10 lg:flex"
        style={{
          backgroundImage:
            "linear-gradient(135deg, rgba(11,19,43,0.92) 0%, rgba(15,23,42,0.88) 100%), url('https://images.unsplash.com/photo-1503387837-b154d5074bd2?crop=entropy&cs=srgb&fm=jpg&q=85')",
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      >
        <div className="flex items-center gap-2.5 text-white">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-[#0284C7]">
            <HardHat className="h-6 w-6" />
          </div>
          <div>
            <p className="font-heading text-lg font-bold">ConstrucERP</p>
            <p className="text-xs text-slate-300">Estimation · BOQ · Billing · Accounting</p>
          </div>
        </div>
        <div className="max-w-md text-white">
          <h1 className="font-heading text-3xl font-bold leading-tight">
            One platform for the complete construction lifecycle
          </h1>
          <p className="mt-3 text-sm text-slate-300">
            Estimates and BOQ with rate analysis, digital measurement books, contractor & client RA bills
            with statutory deductions, project accounting and site registers — all reconciled through one
            project database.
          </p>
          <div className="mt-6 grid grid-cols-3 gap-4 text-center" data-testid="login-stats">
            {[["₹212 Cr+", "Projects in portfolio"], ["14", "Role-based views"], ["18", "Report formats"]].map(([v, l]) => (
              <div key={l} className="rounded-lg border border-white/15 bg-white/5 p-3">
                <p className="font-mono text-lg font-bold">{v}</p>
                <p className="text-[11px] text-slate-300">{l}</p>
              </div>
            ))}
          </div>
        </div>
        <p className="text-[11px] text-slate-400">CPWD / DSR / MoRTH aligned · IS 1200 measurement standard</p>
      </div>

      <div className="flex flex-1 items-center justify-center bg-[#F8FAFC] p-6">
        <div className="w-full max-w-sm space-y-5" data-testid="login-card">
          <div>
            <h2 className="font-heading text-2xl font-bold">Sign in</h2>
            <p className="mt-1 text-sm text-muted-foreground">Use your organisational account</p>
          </div>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setError("");
              login.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label>Sign in as (role)</Label>
              <Select value={role} onValueChange={(v) => {
                const acc = ROLE_ACCOUNTS.find((r) => r.role === v);
                setRole(v);
                if (acc) { setEmail(acc.email); setPassword("Build@2026"); setError(""); }
              }}>
                <SelectTrigger className="w-full" data-testid="login-role-select">
                  <SelectValue>{ROLE_ACCOUNTS.find((r) => r.role === role)?.label ?? "Select your role"}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {ROLE_ACCOUNTS.map((r) => (
                    <SelectItem key={r.role} value={r.role} data-testid={`login-role-option-${r.role}`}>{r.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground" data-testid="login-role-hint">
                Login ID for this role: <span className="font-mono">{email}</span> — permissions and visible projects follow the selected role.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="email">Email (login ID)</Label>
              <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required data-testid="login-email" autoComplete="username" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required data-testid="login-password" autoComplete="current-password" />
            </div>
            {error ? <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700" data-testid="login-error">{error}</p> : null}
            <Button type="submit" className="w-full" disabled={login.isPending} data-testid="login-submit">
              {login.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null} Sign in
            </Button>
          </form>
          <div>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Demo accounts — one-click role testing</p>
            <div className="flex flex-wrap gap-1.5">
              {DEMO_ACCOUNTS.map((a) => (
                <button
                  key={a.email}
                  type="button"
                  data-testid={`demo-chip-${a.label.toLowerCase().replace(/[^a-z]+/g, "-")}`}
                  className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:border-[#0284C7] hover:text-[#0284C7]"
                  onClick={() => {
                    setEmail(a.email);
                    setPassword("Build@2026");
                    setError("");
                    login.mutate();
                  }}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
