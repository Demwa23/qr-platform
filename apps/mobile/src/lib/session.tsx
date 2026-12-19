import Constants from "expo-constants";
import { storage } from "./storage";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { QrApi, type AuthResult, type Organization, type User } from "@qr/shared";

/** API origin: EXPO_PUBLIC_API_URL at build time, else app.json `extra.apiUrl`. */
export const API_BASE: string = (
  process.env.EXPO_PUBLIC_API_URL ||
  (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ||
  "http://localhost:4000"
).replace(/\/$/, "");

const REFRESH_KEY = "qr.refreshToken";
const ORG_KEY = "qr.currentOrg";

// Access token lives only in memory; the refresh token is kept in the OS keychain / keystore.
let accessToken: string | null = null;
let currentOrgId: string | null = null;
let onSessionLost: (() => void) | null = null;
let refreshing: Promise<string | null> | null = null;

async function refreshAccess(): Promise<string | null> {
  refreshing ??= (async () => {
    const rt = await storage.get(REFRESH_KEY);
    if (!rt) return null;
    const res = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: rt }),
    });
    if (!res.ok) {
      // 401 means the token was revoked/expired/reused; anything else (network, 5xx) keeps it for a retry.
      if (res.status === 401) await storage.remove(REFRESH_KEY);
      return null;
    }
    const j = (await res.json()) as AuthResult;
    await storage.set(REFRESH_KEY, j.refreshToken);
    accessToken = j.accessToken;
    return accessToken;
  })()
    .catch(() => null)
    .finally(() => { refreshing = null; });
  return refreshing;
}

export const api = new QrApi({
  baseUrl: API_BASE,
  getAccessToken: () => accessToken,
  getOrgId: () => currentOrgId,
  refresh: refreshAccess,
  onUnauthorized: () => onSessionLost?.(),
});

/** Adopt a new token pair issued outside sign-in (password change revokes every other session). */
export async function adoptTokens(r: { accessToken: string; refreshToken: string }) {
  accessToken = r.accessToken;
  await storage.set(REFRESH_KEY, r.refreshToken);
}

/** Headers for native downloads (expo-file-system) that bypass the fetch client. */
export async function authHeaders(): Promise<Record<string, string>> {
  if (!accessToken) await refreshAccess();
  const h: Record<string, string> = {};
  if (accessToken) h.Authorization = `Bearer ${accessToken}`;
  if (currentOrgId) h["X-Org-Id"] = currentOrgId;
  return h;
}

interface SessionState {
  status: "loading" | "signedOut" | "signedIn";
  user: User | null;
  orgs: Organization[];
  org: Organization | null;
  login: (email: string, password: string) => Promise<void>;
  register: (b: { email: string; password: string; name: string; orgName?: string }) => Promise<void>;
  logout: () => Promise<void>;
  switchOrg: (id: string) => Promise<void>;
  reload: () => Promise<void>;
}

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children, onOrgChange }: { children: ReactNode; onOrgChange?: () => void }) {
  const [status, setStatus] = useState<SessionState["status"]>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [orgId, setOrgId] = useState<string | null>(null);

  const clear = useCallback(async () => {
    accessToken = null;
    currentOrgId = null;
    await storage.remove(REFRESH_KEY);
    setUser(null);
    setOrgs([]);
    setOrgId(null);
    setStatus("signedOut");
  }, []);

  const loadMe = useCallback(async (preferredOrg?: string | null) => {
    const me = await api.me();
    const saved = preferredOrg ?? (await storage.get(ORG_KEY));
    const pick = me.organizations.find((o) => o.id === saved) ?? me.organizations[0] ?? null;
    currentOrgId = pick?.id ?? null;
    if (pick) await storage.set(ORG_KEY, pick.id);
    setUser(me.user);
    setOrgs(me.organizations);
    setOrgId(pick?.id ?? null);
    setStatus("signedIn");
  }, []);

  useEffect(() => {
    onSessionLost = () => { void clear(); };
    (async () => {
      const t = await refreshAccess();
      if (!t) return setStatus("signedOut");
      try { await loadMe(); } catch { setStatus("signedOut"); }
    })();
    return () => { onSessionLost = null; };
  }, [clear, loadMe]);

  const accept = useCallback(async (r: AuthResult) => {
    accessToken = r.accessToken;
    await storage.set(REFRESH_KEY, r.refreshToken);
    await loadMe(r.orgId ?? null);
  }, [loadMe]);

  const value = useMemo<SessionState>(() => ({
    status,
    user,
    orgs,
    org: orgs.find((o) => o.id === orgId) ?? null,
    login: async (email, password) => accept(await api.login(email, password)),
    register: async (b) => accept(await api.register(b)),
    logout: async () => {
      const rt = await storage.get(REFRESH_KEY);
      try { await api.logout(rt ?? undefined); } catch { /* already signed out server-side */ }
      await clear();
      onOrgChange?.();
    },
    switchOrg: async (id) => {
      currentOrgId = id;
      setOrgId(id);
      await storage.set(ORG_KEY, id);
      onOrgChange?.();
    },
    reload: () => loadMe(currentOrgId),
  }), [status, user, orgs, orgId, accept, clear, loadMe, onOrgChange]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : "Something went wrong";
}
