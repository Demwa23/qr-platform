import type { QrType } from "./content.js";
import type { QrStyleInput } from "./style.js";
import type { BulkJob, Folder, Organization, Paginated, Payment, Plan, QrCode, QrKind, QrStatus, Role, ScanSummary, Subscription, Usage, User } from "./types.js";

export class ApiRequestError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
    this.name = "ApiRequestError";
  }
}

export interface ClientOptions {
  baseUrl: string;
  getAccessToken: () => string | null;
  getOrgId: () => string | null;
  /** Obtain a fresh access token (cookie or stored refresh token). Return null if the session is gone. */
  refresh: () => Promise<string | null>;
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
  /** Web clients send cookies for the refresh endpoint. */
  credentials?: RequestCredentials;
}

type Query = Record<string, string | number | boolean | null | undefined>;

export interface AuthResult { user: User; accessToken: string; refreshToken: string; expiresIn: number; orgId?: string }
export interface Member { userId: string; email: string; name: string; role: Role; joinedAt: string }
export interface Invitation { id: string; email: string; role: Role; expiresAt: string; createdAt?: string; devToken?: string }
export interface ApiKey { id: string; name: string; prefix: string; role: Role; lastUsedAt: string | null; createdAt: string; key?: string }
export interface StyleTemplate { id: string; name: string; style: QrStyleInput; createdAt: string }
export interface OrgDetails { id: string; name: string; slug: string; role: Role; createdAt: string; plan: Plan; subscription: Subscription; usage: Usage }
export interface HistoryEntry { id: number; oldPayload: any; newPayload: any; changedAt: string; changedBy: string | null }
export interface AuditLog { id: number; action: string; targetType: string | null; targetId: string | null; meta: any; createdAt: string; actorEmail: string | null; orgName?: string; ip?: string }
export interface CreateQrBody {
  name: string; type: QrType; kind: QrKind; payload: Record<string, unknown>; style?: QrStyleInput;
  folderId?: string | null; tags?: string[]; expiresAt?: string | null;
}
export interface UpdateQrBody { name?: string; payload?: Record<string, unknown>; style?: QrStyleInput; status?: QrStatus; folderId?: string | null; tags?: string[]; expiresAt?: string | null }
export interface ListQrQuery { search?: string; type?: QrType; kind?: QrKind; status?: QrStatus; folderId?: string; tag?: string; sort?: string; page?: number; pageSize?: number }
export interface BulkOptions { kind: QrKind; format: "png" | "svg" | "pdf"; defaultType?: QrType; style?: QrStyleInput; folderId?: string | null; size?: number }
export interface Providers { stripe: boolean; mpesa: boolean }

export class QrApi {
  constructor(private o: ClientOptions) {}

  private url(path: string, query?: Query) {
    const u = `${this.o.baseUrl.replace(/\/$/, "")}/api/v1${path}`;
    if (!query) return u;
    const qs = Object.entries(query)
      .filter(([, v]) => v !== undefined && v !== null && v !== "")
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join("&");
    return qs ? `${u}?${qs}` : u;
  }

  private headers(json: boolean): Record<string, string> {
    const h: Record<string, string> = {};
    const t = this.o.getAccessToken();
    if (t) h.Authorization = `Bearer ${t}`;
    const org = this.o.getOrgId();
    if (org) h["X-Org-Id"] = org;
    if (json) h["Content-Type"] = "application/json";
    return h;
  }

  async raw(method: string, path: string, opts: { body?: unknown; query?: Query; form?: FormData; retry?: boolean } = {}): Promise<Response> {
    const f = this.o.fetchImpl ?? fetch;
    const res = await f(this.url(path, opts.query), {
      method,
      headers: this.headers(opts.body !== undefined && !opts.form),
      body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
      credentials: this.o.credentials,
    });
    if (res.status === 401 && opts.retry !== false && this.o.getAccessToken()) {
      const fresh = await this.o.refresh().catch(() => null);
      if (fresh) return this.raw(method, path, { ...opts, retry: false });
      this.o.onUnauthorized?.();
    }
    if (!res.ok) {
      let j: any = {};
      try { j = await res.json(); } catch { /* not json */ }
      throw new ApiRequestError(res.status, j.error ?? "error", j.message ?? `Request failed (${res.status})`, j.details);
    }
    return res;
  }

  async req<T>(method: string, path: string, opts: { body?: unknown; query?: Query; form?: FormData } = {}): Promise<T> {
    const res = await this.raw(method, path, opts);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  // ---------- auth ----------
  register(b: { email: string; password: string; name: string; orgName?: string }) { return this.req<AuthResult>("POST", "/auth/register", { body: b }); }
  login(email: string, password: string) { return this.req<AuthResult>("POST", "/auth/login", { body: { email, password } }); }
  logout(refreshToken?: string) { return this.req<{ ok: true }>("POST", "/auth/logout", { body: refreshToken ? { refreshToken } : {} }); }
  verifyEmail(token: string) { return this.req<{ ok: true }>("POST", "/auth/verify-email", { body: { token } }); }
  resendVerification() { return this.req<{ ok: true }>("POST", "/auth/resend-verification", { body: {} }); }
  forgotPassword(email: string) { return this.req<{ ok: true; message: string }>("POST", "/auth/forgot-password", { body: { email } }); }
  resetPassword(token: string, password: string) { return this.req<{ ok: true }>("POST", "/auth/reset-password", { body: { token, password } }); }
  me() { return this.req<{ user: User; organizations: Organization[] }>("GET", "/me"); }
  updateMe(name: string) { return this.req<{ user: User }>("PATCH", "/me", { body: { name } }); }
  changePassword(currentPassword: string, newPassword: string) { return this.req<{ ok: true; accessToken: string; refreshToken: string; expiresIn: number }>("POST", "/me/password", { body: { currentPassword, newPassword } }); }

  // ---------- org & team ----------
  createOrg(name: string) { return this.req<{ id: string }>("POST", "/orgs", { body: { name } }); }
  org() { return this.req<OrgDetails>("GET", "/org"); }
  renameOrg(name: string) { return this.req<{ ok: true }>("PATCH", "/org", { body: { name } }); }
  deleteOrg(confirm: string) { return this.req<{ ok: true }>("DELETE", "/org", { body: { confirm } }); }
  members() { return this.req<{ items: Member[] }>("GET", "/members"); }
  setMemberRole(userId: string, role: Role) { return this.req<{ ok: true }>("PATCH", `/members/${userId}`, { body: { role } }); }
  removeMember(userId: string) { return this.req<{ ok: true }>("DELETE", `/members/${userId}`); }
  invitations() { return this.req<{ items: Invitation[] }>("GET", "/invitations"); }
  invite(email: string, role: Exclude<Role, "owner">) { return this.req<Invitation>("POST", "/invitations", { body: { email, role } }); }
  revokeInvitation(id: string) { return this.req<{ ok: true }>("DELETE", `/invitations/${id}`); }
  lookupInvitation(token: string) { return this.req<{ email: string; role: Role; orgName: string }>("GET", "/invitations/lookup", { query: { token } }); }
  acceptInvitation(token: string) { return this.req<{ orgId: string }>("POST", "/invitations/accept", { body: { token } }); }
  apiKeys() { return this.req<{ items: ApiKey[] }>("GET", "/api-keys"); }
  createApiKey(name: string, role: "editor" | "viewer" = "editor") { return this.req<ApiKey & { key: string }>("POST", "/api-keys", { body: { name, role } }); }
  revokeApiKey(id: string) { return this.req<{ ok: true }>("DELETE", `/api-keys/${id}`); }
  auditLogs(page = 1) { return this.req<{ items: AuditLog[] }>("GET", "/audit-logs", { query: { page } }); }

  // ---------- QR ----------
  listQr(q: ListQrQuery = {}) { return this.req<Paginated<QrCode>>("GET", "/qr", { query: q as Query }); }
  getQr(id: string) { return this.req<QrCode>("GET", `/qr/${id}`); }
  createQr(b: CreateQrBody) { return this.req<QrCode>("POST", "/qr", { body: b }); }
  updateQr(id: string, b: UpdateQrBody) { return this.req<QrCode>("PATCH", `/qr/${id}`, { body: b }); }
  deleteQr(id: string) { return this.req<{ ok: true }>("DELETE", `/qr/${id}`); }
  duplicateQr(id: string) { return this.req<QrCode>("POST", `/qr/${id}/duplicate`, { body: {} }); }
  batchQr(ids: string[], action: "archive" | "activate" | "pause" | "delete" | "move" | "tag", extra: { folderId?: string | null; tag?: string } = {}) {
    return this.req<{ affected: number }>("POST", "/qr/batch", { body: { ids, action, ...extra } });
  }
  qrHistory(id: string) { return this.req<{ items: HistoryEntry[] }>("GET", `/qr/${id}/history`); }
  qrAnalytics(id: string, q: { days?: number; from?: string; to?: string; tz?: string } = {}) { return this.req<ScanSummary>("GET", `/qr/${id}/analytics`, { query: q }); }
  async downloadQr(id: string, format: "png" | "svg" | "pdf", size = 1024): Promise<Blob> {
    return (await this.raw("GET", `/qr/${id}/download`, { query: { format, size } })).blob();
  }
  async previewQr(b: { type: QrType; payload: Record<string, unknown>; style?: QrStyleInput; kind?: QrKind; format?: "png" | "svg"; size?: number }): Promise<Blob> {
    return (await this.raw("POST", "/qr/preview", { body: b })).blob();
  }
  async scansCsv(id?: string, q: { days?: number } = {}): Promise<Blob> {
    return (await this.raw("GET", id ? `/qr/${id}/scans.csv` : "/analytics/export.csv", { query: q })).blob();
  }
  overview(q: { days?: number; tz?: string } = {}) { return this.req<ScanSummary & { codes: { dynamic: number; static: number; active: number } }>("GET", "/analytics/overview", { query: q }); }

  folders() { return this.req<{ items: Folder[] }>("GET", "/folders"); }
  createFolder(name: string) { return this.req<Folder>("POST", "/folders", { body: { name } }); }
  renameFolder(id: string, name: string) { return this.req<Folder>("PATCH", `/folders/${id}`, { body: { name } }); }
  deleteFolder(id: string) { return this.req<{ ok: true }>("DELETE", `/folders/${id}`); }

  templates() { return this.req<{ items: StyleTemplate[] }>("GET", "/templates"); }
  saveTemplate(name: string, style: QrStyleInput) { return this.req<StyleTemplate>("POST", "/templates", { body: { name, style } }); }
  deleteTemplate(id: string) { return this.req<{ ok: true }>("DELETE", `/templates/${id}`); }

  // ---------- bulk ----------
  bulkUpload(file: Blob, filename: string, options: BulkOptions) {
    const form = new FormData();
    form.append("options", JSON.stringify(options));
    form.append("file", file, filename);
    return this.req<BulkJob>("POST", "/bulk", { form });
  }
  bulkRows(rows: Record<string, string>[], options: BulkOptions) { return this.req<BulkJob>("POST", "/bulk", { body: { rows, options } }); }
  bulkJobs() { return this.req<{ items: BulkJob[] }>("GET", "/bulk"); }
  bulkJob(id: string) { return this.req<BulkJob & { errors: { row: number; input: any; error: string }[] }>("GET", `/bulk/${id}`); }
  async downloadFile(id: string): Promise<Blob> { return (await this.raw("GET", `/files/${id}/download`)).blob(); }
  async bulkTemplate(): Promise<Blob> { return (await this.raw("GET", "/bulk/template.csv")).blob(); }

  // ---------- billing ----------
  plans() { return this.req<{ items: Plan[]; providers: Providers }>("GET", "/billing/plans"); }
  subscription() { return this.req<{ plan: Plan; subscription: Subscription; usage: Usage; providers: Providers }>("GET", "/billing/subscription"); }
  checkoutStripe(planId: string) { return this.req<{ paymentId: string; url: string }>("POST", "/billing/checkout", { body: { planId, provider: "stripe" } }); }
  checkoutMpesa(planId: string, phone: string) { return this.req<{ paymentId: string; status: "pending"; message: string }>("POST", "/billing/checkout", { body: { planId, provider: "mpesa", phone } }); }
  billingPortal() { return this.req<{ url: string }>("POST", "/billing/portal", { body: {} }); }
  cancelSubscription() { return this.req<{ ok: true }>("POST", "/billing/cancel", { body: {} }); }
  payments() { return this.req<{ items: Payment[] }>("GET", "/billing/payments"); }
  payment(id: string) { return this.req<Payment & { failureReason?: string }>("GET", `/billing/payments/${id}`); }

  // ---------- platform admin ----------
  admin = {
    stats: () => this.req<any>("GET", "/admin/stats"),
    users: (q: { search?: string; page?: number } = {}) => this.req<Paginated<any>>("GET", "/admin/users", { query: q }),
    updateUser: (id: string, b: { disabled?: boolean; isPlatformAdmin?: boolean }) => this.req<{ ok: true }>("PATCH", `/admin/users/${id}`, { body: b }),
    orgs: (q: { search?: string; page?: number } = {}) => this.req<Paginated<any>>("GET", "/admin/orgs", { query: q }),
    org: (id: string) => this.req<any>("GET", `/admin/orgs/${id}`),
    setSubscription: (id: string, planId: string, days: number, note?: string) => this.req<{ ok: true }>("POST", `/admin/orgs/${id}/subscription`, { body: { planId, days, note } }),
    plans: () => this.req<{ items: Plan[] }>("GET", "/admin/plans"),
    updatePlan: (id: string, b: Partial<Pick<Plan, "name" | "description" | "priceUsdCents" | "priceKes" | "isActive" | "limits">>) => this.req<Plan>("PATCH", `/admin/plans/${id}`, { body: b }),
    payments: (q: { status?: string; page?: number } = {}) => this.req<Paginated<any>>("GET", "/admin/payments", { query: q }),
    qr: (q: { search?: string; page?: number } = {}) => this.req<Paginated<any>>("GET", "/admin/qr", { query: q }),
    blockQr: (id: string, blocked: boolean, reason?: string) => this.req<{ ok: true }>("PATCH", `/admin/qr/${id}`, { body: { blocked, reason } }),
    blockedDomains: () => this.req<{ items: { domain: string; reason: string | null; createdAt: string }[] }>("GET", "/admin/blocked-domains"),
    blockDomain: (domain: string, reason?: string) => this.req<{ ok: true }>("POST", "/admin/blocked-domains", { body: { domain, reason } }),
    unblockDomain: (domain: string) => this.req<{ ok: true }>("DELETE", `/admin/blocked-domains/${encodeURIComponent(domain)}`),
    auditLogs: (q: { action?: string; page?: number } = {}) => this.req<{ items: AuditLog[] }>("GET", "/admin/audit-logs", { query: q }),
    jobs: () => this.req<{ items: any[] }>("GET", "/admin/jobs"),
    retryJob: (id: number) => this.req<{ ok: true }>("POST", `/admin/jobs/${id}/retry`, { body: {} }),
  };
}
