import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { QrApi, type Organization, type User, can, type Permission } from "@qr/shared";
import { useQueryClient } from "@tanstack/react-query";

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? window.location.origin;
const ORG_KEY = "qr.currentOrg";

let accessToken: string | null = null;
let currentOrgId: string | null = localStorage.getItem(ORG_KEY);
let refreshing: Promise<string | null> | null = null;
let onLoggedOut: () => void = () => {};

async function refreshAccess(): Promise<string | null> {
  refreshing ??= fetch(`${API_BASE}/api/v1/auth/refresh`, { method: "POST", credentials: "include", headers: { "X-Requested-With": "qr-web" } })
    .then(async (r) => {
      if (!r.ok) return null;
      const j = await r.json();
      accessToken = j.accessToken;
      return accessToken;
    })
    .catch(() => null)
    .finally(() => { refreshing = null; });
  return refreshing;
}

/** Adopt tokens returned by the API outside sign-in (e.g. after a password change; the cookie is already set). */
export function adoptAccessToken(token: string) { accessToken = token; }

export const api = new QrApi({
  baseUrl: API_BASE,
  getAccessToken: () => accessToken,
  getOrgId: () => currentOrgId,
  refresh: refreshAccess,
  onUnauthorized: () => onLoggedOut(),
  credentials: "include",
});

interface SessionState {
  status: "loading" | "anonymous" | "authenticated";
  user: User | null;
  orgs: Organization[];
  org: Organization | null;
  setOrg: (id: string) => void;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (b: { email: string; password: string; name: string; orgName?: string }) => Promise<void>;
  signOut: () => Promise<void>;
  reload: () => Promise<void>;
  can: (p: Permission) => boolean;
  /** Set for branch managers / client users: what part of the workspace they see. */
  scope: { branchIds: string[] | null; clientIds: string[] | null } | null;
}

const ORG_WIDE: Permission[] = ["team:manage", "billing:manage", "apikeys:manage", "org:update", "org:delete", "branches:manage", "clients:manage", "audit:read"];

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<SessionState["status"]>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [orgId, setOrgId] = useState<string | null>(currentOrgId);
  const loaded = useRef(false);

  const applyOrg = useCallback((id: string | null) => {
    currentOrgId = id;
    if (id) localStorage.setItem(ORG_KEY, id);
    else localStorage.removeItem(ORG_KEY);
    setOrgId(id);
  }, []);

  const reload = useCallback(async () => {
    const me = await api.me();
    setUser(me.user);
    setOrgs(me.organizations);
    const keep = me.organizations.find((o) => o.id === currentOrgId) ?? me.organizations[0] ?? null;
    applyOrg(keep?.id ?? null);
    setStatus("authenticated");
  }, [applyOrg]);

  const clear = useCallback(() => {
    accessToken = null;
    setUser(null);
    setOrgs([]);
    setStatus("anonymous");
    qc.clear();
  }, [qc]);

  useEffect(() => {
    onLoggedOut = clear;
    if (loaded.current) return;
    loaded.current = true;
    (async () => {
      const t = await refreshAccess();
      if (!t) return setStatus("anonymous");
      try { await reload(); } catch { clear(); }
    })();
  }, [clear, reload]);

  const value = useMemo<SessionState>(() => {
    const org = orgs.find((o) => o.id === orgId) ?? null;
    return {
      status, user, orgs, org,
      setOrg: (id) => { applyOrg(id); qc.clear(); },
      signIn: async (email, password) => {
        const r = await api.login(email, password);
        accessToken = r.accessToken;
        await reload();
      },
      signUp: async (b) => {
        const r = await api.register(b);
        accessToken = r.accessToken;
        if (r.orgId) applyOrg(r.orgId);
        await reload();
      },
      signOut: async () => {
        await api.logout().catch(() => {});
        clear();
      },
      reload,
      can: (p) => can(org?.role, p) && !((org?.scopeBranchIds || org?.scopeClientIds) && ORG_WIDE.includes(p)),
      scope: org && (org.scopeBranchIds || org.scopeClientIds) ? { branchIds: org.scopeBranchIds ?? null, clientIds: org.scopeClientIds ?? null } : null,
    };
  }, [status, user, orgs, orgId, applyOrg, reload, clear, qc]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside provider");
  return v;
}
