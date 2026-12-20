import { useState, type ReactNode } from "react";
import { NotificationBell } from "./Notifications";
import { AnnouncementBar } from "../pages/Public";
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useSession, api } from "../lib/session";
import { Button, Loading, Modal, Field, Input, useToast } from "./ui";
import { errorMessage } from "../lib/util";

export function RequireAuth() {
  const s = useSession();
  const loc = useLocation();
  if (s.status === "loading") return <Loading label="Signing you in…" />;
  if (s.status === "anonymous") return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <Outlet />;
}

export function GuestOnly() {
  const s = useSession();
  const loc = useLocation();
  if (s.status === "loading") return <Loading />;
  if (s.status === "authenticated") {
    const next = new URLSearchParams(loc.search).get("next");
    return <Navigate to={next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard"} replace />;
  }
  return <Outlet />;
}

/** "/" shows the marketing home page to visitors and sends signed-in users to their dashboard. */
export function HomeGate({ children }: { children: ReactNode }) {
  const s = useSession();
  if (s.status === "loading") return <Loading />;
  if (s.status === "authenticated") return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

export function RequireAdmin() {
  const s = useSession();
  if (!s.user?.isPlatformAdmin) return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

const nav = [
  { to: "/dashboard", label: "Dashboard", icon: "▦", end: true },
  { to: "/codes", label: "QR codes", icon: "▣" },
  { to: "/codes/new", label: "Create", icon: "+" },
  { to: "/products", label: "Products", icon: "◫" },
  { to: "/payments", label: "Payments", icon: "₭" },
  { to: "/campaigns", label: "Campaigns", icon: "⚑" },
  { to: "/templates", label: "Studio templates", icon: "◐" },
  { to: "/bulk", label: "Bulk generate", icon: "☰" },
  { to: "/barcodes", label: "Barcodes", icon: "▥" },
  { to: "/analytics", label: "Analytics", icon: "◔" },
  { to: "/scanner", label: "Scanner", icon: "⌖" },
];
const manage = [
  { to: "/branches", label: "Branches", icon: "⌂", perm: "qr:read" as const },
  { to: "/clients", label: "Clients", icon: "◎", perm: "qr:read" as const },
  { to: "/team", label: "Team", icon: "☺", perm: "qr:read" as const },
  { to: "/api-keys", label: "API keys", icon: "⚿", perm: "apikeys:manage" as const },
  { to: "/billing", label: "Billing", icon: "$", perm: "qr:read" as const },
  { to: "/settings", label: "Settings", icon: "⚙", perm: "qr:read" as const },
  { to: "/support", label: "Help & support", icon: "?", perm: "qr:read" as const },
];

function NewOrgModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useSession();
  const toast = useToast();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title="New workspace" footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button loading={busy} disabled={!name.trim()} onClick={async () => {
        setBusy(true);
        try {
          const r = await api.createOrg(name.trim());
          await s.reload();
          s.setOrg(r.id);
          toast("Workspace created");
          onClose();
          setName("");
        } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
      }}>Create</Button>
    </>}>
      <Field label="Workspace name"><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={100} /></Field>
    </Modal>
  );
}

export function AppLayout() {
  const s = useSession();
  const loc = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [newOrg, setNewOrg] = useState(false);
  const link = (n: { to: string; label: string; icon: string; end?: boolean }) => (
    <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setOpen(false)}
      className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-100"}`}>
      <span className="w-4 text-center" aria-hidden>{n.icon}</span>{n.label}
    </NavLink>
  );
  const sidebar = (
    <nav className="flex h-full flex-col gap-1 p-3">
      <Link to="/dashboard" className="mb-3 flex items-center gap-2 px-3 py-2 text-lg font-bold"><img src="/favicon.svg" alt="" className="h-7 w-7" /> QR Nexus</Link>
      <label className="mb-3 px-1">
        <span className="sr-only">Workspace</span>
        <select aria-label="Workspace" value={s.org?.id ?? ""} onChange={(e) => (e.target.value === "__new" ? setNewOrg(true) : (s.setOrg(e.target.value), navigate("/dashboard")))}
          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm">
          {s.orgs.map((o) => <option key={o.id} value={o.id}>{o.name} · {o.planId}</option>)}
          <option value="__new">+ New workspace…</option>
        </select>
      </label>
      {nav.map(link)}
      <div className="mt-4 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">Manage</div>
      {manage.filter((m) => s.can(m.perm)).map(link)}
      {s.user?.isPlatformAdmin && (<>
        <div className="mt-4 px-3 text-xs font-semibold uppercase tracking-wide text-slate-400">Platform</div>
        {link({ to: "/admin", label: "Administration", icon: "★" })}
      </>)}
      <div className="mt-auto border-t border-slate-200 pt-3">
        <div className="truncate px-3 text-sm font-medium">{s.user?.name}</div>
        <div className="truncate px-3 text-xs text-slate-500">{s.user?.email}</div>
        <Button variant="ghost" className="mt-2 w-full justify-start" onClick={async () => { await s.signOut(); navigate("/login"); }}>Sign out</Button>
      </div>
    </nav>
  );
  return (
    <div className="min-h-screen lg:pl-64">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-slate-200 bg-white lg:block">{sidebar}</aside>
      {open && <div className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden" onClick={() => setOpen(false)} />}
      <aside className={`fixed inset-y-0 left-0 z-50 w-72 transform border-r border-slate-200 bg-white transition-transform lg:hidden ${open ? "translate-x-0" : "-translate-x-full"}`}>{sidebar}</aside>
      <AnnouncementBar />
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-slate-200 bg-white/90 px-4 py-2 backdrop-blur">
        <button onClick={() => setOpen(true)} className="rounded-lg p-2 hover:bg-slate-100 lg:hidden" aria-label="Open menu">☰</button>
        <span className="font-semibold">{s.org?.name}</span>
        {s.org && <Link to="/billing" className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium capitalize text-slate-600 hover:bg-blue-50 hover:text-blue-700">{s.org.planId}</Link>}
        <div className="ml-auto flex items-center gap-1">
          {s.org && s.can("qr:write") && loc.pathname !== "/codes/new" && <Link to="/codes/new" className="hidden sm:block"><Button>+ Create QR code</Button></Link>}
          <NotificationBell />
        </div>
      </header>
      {s.org?.suspended && <div className="bg-red-600 px-4 py-2 text-center text-sm text-white">This workspace is suspended. Codes don't redirect and changes are blocked. <Link to="/support" className="underline">Contact support</Link>.</div>}
      {s.user && !s.user.emailVerified && <VerifyBanner />}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        {s.org ? <Outlet /> : <NoOrg onCreate={() => setNewOrg(true)} />}
      </main>
      <NewOrgModal open={newOrg} onClose={() => setNewOrg(false)} />
    </div>
  );
}

function NoOrg({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="py-20 text-center">
      <h1 className="text-xl font-semibold">You're not in a workspace yet</h1>
      <p className="mt-2 text-slate-500">Create one, or ask a teammate to invite you.</p>
      <Button className="mt-4" onClick={onCreate}>Create workspace</Button>
    </div>
  );
}

function VerifyBanner() {
  const toast = useToast();
  const [sent, setSent] = useState(false);
  return (
    <div className="bg-amber-50 px-4 py-2 text-center text-sm text-amber-900">
      Please verify your email address.{" "}
      <button className="font-medium underline disabled:no-underline" disabled={sent} onClick={async () => {
        try { await api.resendVerification(); setSent(true); toast("Verification email sent"); } catch (e) { toast(errorMessage(e), "error"); }
      }}>{sent ? "Email sent" : "Resend email"}</button>
    </div>
  );
}
