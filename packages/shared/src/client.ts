import type { QrType } from "./content.js";
import type { PollResults } from "./poll.js";
import type { QrStyleInput } from "./style.js";
import type { PageTemplate } from "./pageTemplates.js";
import type { FeedbackEntry, FeedbackKind, FeedbackStatus, FeedbackSummary } from "./feedback.js";
import type { MenuOrder, MenuOrderSummary, OrderStatus } from "./menu.js";
import type { LoyaltyEvent, LoyaltyMember, LoyaltySummary } from "./loyalty.js";
import type { QueueTicket, QueueToday, SmsLog } from "./queue.js";
import type { AssetStatus, InventoryItem, InventoryItemInput, InventoryMovement, InventorySummary, ItemKind, MovementInput } from "./inventory.js";
import type { CustomLayoutInput, LabelLayout, SavedLabelLayout, Barcode, BarcodeCheck, BarcodeImportResult, BarcodeLookup, BarcodeSequenceInput, BarcodeSummary, BarcodeInput, LabelPrintInput, LinkableItem, Symbology } from "./barcode.js";
import type { CheckInResult, Ticket, TicketOrder, TicketOrderStatus, TicketSummary } from "./tickets.js";
import type { AttendanceEvent, AttendanceStaff, AttendanceStaffInput, AttendanceToday, ClockKind, TimesheetRow } from "./attendance.js";
import type { ReportStatus, VerifyBatch, VerifyBatchInput, VerifyCheck, VerifyReport, VerifyResult, VerifySerial, VerifySummary } from "./verify.js";
import type { PaymentAccount, PaymentAccountInput, ShopPayment, ShopPaymentQuery, ShopPaymentSummary } from "./pay.js";
import type { AppNotification, Branch, Branding, BulkJob, Campaign, Client, Folder, Invoice, Organization, Paginated, Payment, Plan, Product, QrCode, QrKind, QrStatus, Quote, Role, ScanSummary, Subscription, SupportTicket, Usage, User, BillingInterval, ApiScope, PlanLimits } from "./types.js";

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
export interface Member { userId: string; email: string; name: string; role: Role; joinedAt: string; title?: string | null; scopeBranchIds?: string[] | null; scopeClientIds?: string[] | null }
export interface Invitation { id: string; email: string; role: Role; expiresAt: string; createdAt?: string; devToken?: string; scopeBranchIds?: string[] | null; scopeClientIds?: string[] | null }
export interface ApiKey { id: string; name: string; prefix: string; role: Role; scopes: ApiScope[]; rateLimitPerMinute: number; expiresAt: string | null; requestCount: number; lastUsedAt: string | null; createdAt: string; key?: string }
export interface OrgProfile { legalName: string | null; email: string | null; phone: string | null; website: string | null; address: string | null; country: string; taxPin: string | null; industry: string | null }
export interface Upload { id: string; filename: string; mime: string; sizeBytes: number; url: string; width: number | null; height: number | null }
export interface BulkParse { uploadId: string; format: "csv" | "xlsx"; rowCount: number; headers: string[]; sample: Record<string, string>[]; suggestedMapping: Record<string, string>; fields: string[] }
export interface BulkPreview { total: number; valid: number; invalid: { row: number; error: string }[]; invalidCount: number; duplicates: { row: number; duplicateOf: number }[]; duplicateCount: number; preview: { row: number; name: string; type: QrType; payload: Record<string, unknown> }[]; existingDestinations: string[] }
export interface CheckoutResult { paymentId?: string | null; reference?: string; amount?: number; url?: string; status: "pending" | "succeeded" | "scheduled"; message?: string; scheduled?: boolean; effectiveAt?: string }
export interface Performance { id: string; name: string; codes: number; scans: number; unique: number }
export interface CampaignReport {
  campaign: Campaign; range: { from: string; to: string };
  totals: { scans: number; unique_scans: number; qrCount: number; goalProgress: number | null; costPerScanKes: number | null };
  series: { date: string; scans: number; unique: number }[]; topCodes: { id: string; name: string; scans: number; unique: number }[];
  byDevice: { key: string; count: number }[]; byCountry: { key: string; count: number }[];
}
export interface SiteInfo { brand: { name: string; supportEmail: string; salesEmail: string; supportPhone?: string }; announcement: { enabled: boolean; text: string; tone: "info" | "warning" | "success" }; signup: { enabled: boolean } }
export interface StyleTemplate { id: string; name: string; style: QrStyleInput; createdAt: string }
export interface OrgDetails {
  id: string; name: string; slug: string; role: Role; createdAt: string; plan: Plan; subscription: Subscription; usage: Usage;
  profile: OrgProfile; branding: Branding; pageTemplate: PageTemplate; onboarding: Record<string, boolean>; suspended: boolean; suspendedReason: string | null;
  scopeBranchIds: string[] | null; scopeClientIds: string[] | null;
}
export interface HistoryEntry { id: number; oldPayload: any; newPayload: any; changedAt: string; changedBy: string | null }
export interface AuditLog { id: number; action: string; targetType: string | null; targetId: string | null; meta: any; createdAt: string; actorEmail: string | null; orgName?: string; ip?: string }
interface QrRefs { campaignId?: string | null; branchId?: string | null; clientId?: string | null; category?: string | null }
export interface CreateQrBody extends QrRefs {
  name: string; type: QrType; kind: QrKind; payload: Record<string, unknown>; style?: QrStyleInput;
  folderId?: string | null; tags?: string[]; expiresAt?: string | null; pageTemplate?: PageTemplate | null;
}
export interface UpdateQrBody extends QrRefs { name?: string; payload?: Record<string, unknown>; style?: QrStyleInput; status?: QrStatus; folderId?: string | null; tags?: string[]; expiresAt?: string | null; pageTemplate?: PageTemplate | null }
export interface ListQrQuery { search?: string; type?: QrType; kind?: QrKind; status?: QrStatus; folderId?: string; tag?: string; sort?: string; page?: number; pageSize?: number; campaignId?: string; branchId?: string; clientId?: string; productId?: string; category?: string; expiry?: "expired" | "expiring" | "none" }
export interface BulkOptions extends QrRefs { kind: QrKind; format: "png" | "svg" | "pdf"; defaultType?: QrType; style?: QrStyleInput; folderId?: string | null; size?: number }
export type BatchAction = "archive" | "activate" | "pause" | "delete" | "move" | "tag" | "untag" | "campaign" | "branch" | "client" | "category" | "expiry" | "owner";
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

  /** Generic helpers for endpoints without a dedicated method. */
  get<T = any>(path: string, query?: Query) { return this.req<T>("GET", path, { query }); }
  post<T = any>(path: string, body: unknown = {}) { return this.req<T>("POST", path, { body }); }
  patch<T = any>(path: string, body: unknown) { return this.req<T>("PATCH", path, { body }); }
  put<T = any>(path: string, body: unknown) { return this.req<T>("PUT", path, { body }); }
  del<T = any>(path: string) { return this.req<T>("DELETE", path); }
  async blob(path: string, query?: Query): Promise<Blob> { return (await this.raw("GET", path, { query })).blob(); }
  upload<T = any>(path: string, file: Blob, filename: string, fields: Record<string, string> = {}) {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    form.append("file", file, filename);
    return this.req<T>("POST", path, { form });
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
  updateOrg(b: { name?: string; profile?: Partial<OrgProfile>; branding?: Partial<Branding>; pageTemplate?: PageTemplate; onboarding?: Record<string, boolean> }) { return this.req<{ ok: true }>("PATCH", "/org", { body: b }); }
  deleteOrg(confirm: string) { return this.req<{ ok: true }>("DELETE", "/org", { body: { confirm } }); }
  members() { return this.req<{ items: Member[] }>("GET", "/members"); }
  setMemberRole(userId: string, role: Role) { return this.req<{ ok: true }>("PATCH", `/members/${userId}`, { body: { role } }); }
  setMemberAccess(userId: string, b: { scopeBranchIds?: string[] | null; scopeClientIds?: string[] | null; title?: string | null }) { return this.req<{ ok: true }>("PATCH", `/members/${userId}`, { body: b }); }
  removeMember(userId: string) { return this.req<{ ok: true }>("DELETE", `/members/${userId}`); }
  invitations() { return this.req<{ items: Invitation[] }>("GET", "/invitations"); }
  invite(email: string, role: Exclude<Role, "owner">, scope: { scopeBranchIds?: string[] | null; scopeClientIds?: string[] | null } = {}) { return this.req<Invitation>("POST", "/invitations", { body: { email, role, ...scope } }); }
  revokeInvitation(id: string) { return this.req<{ ok: true }>("DELETE", `/invitations/${id}`); }
  lookupInvitation(token: string) { return this.req<{ email: string; role: Role; orgName: string }>("GET", "/invitations/lookup", { query: { token } }); }
  acceptInvitation(token: string) { return this.req<{ orgId: string }>("POST", "/invitations/accept", { body: { token } }); }
  apiKeys() { return this.req<{ items: ApiKey[] }>("GET", "/api-keys"); }
  createApiKey(name: string, role: "editor" | "viewer" = "editor", opts: { scopes?: ApiScope[]; rateLimitPerMinute?: number; expiresAt?: string | null } = {}) { return this.req<ApiKey & { key: string }>("POST", "/api-keys", { body: { name, role, ...opts } }); }
  updateApiKey(id: string, b: { name?: string; scopes?: ApiScope[]; rateLimitPerMinute?: number }) { return this.req<ApiKey>("PATCH", `/api-keys/${id}`, { body: b }); }
  apiUsage() { return this.req<{ monthRequests: number; monthlyQuota: number; days: { date: string; requests: number }[]; byKey: { id: string; name: string; prefix: string; requests: number }[] }>("GET", "/api-keys/usage"); }
  revokeApiKey(id: string) { return this.req<{ ok: true }>("DELETE", `/api-keys/${id}`); }
  auditLogs(page = 1) { return this.req<{ items: AuditLog[] }>("GET", "/audit-logs", { query: { page } }); }

  // ---------- QR ----------
  listQr(q: ListQrQuery = {}) { return this.req<Paginated<QrCode>>("GET", "/qr", { query: q as Query }); }
  getQr(id: string) { return this.req<QrCode>("GET", `/qr/${id}`); }
  createQr(b: CreateQrBody) { return this.req<QrCode>("POST", "/qr", { body: b }); }
  updateQr(id: string, b: UpdateQrBody) { return this.req<QrCode>("PATCH", `/qr/${id}`, { body: b }); }
  deleteQr(id: string) { return this.req<{ ok: true }>("DELETE", `/qr/${id}`); }
  duplicateQr(id: string) { return this.req<QrCode>("POST", `/qr/${id}/duplicate`, { body: {} }); }
  batchQr(ids: string[], action: BatchAction, extra: { folderId?: string | null; tag?: string; campaignId?: string | null; branchId?: string | null; clientId?: string | null; category?: string | null; expiresAt?: string | null; userId?: string } = {}) {
    return this.req<{ affected: number }>("POST", "/qr/batch", { body: { ids, action, ...extra } });
  }
  qrHistory(id: string) { return this.req<{ items: HistoryEntry[] }>("GET", `/qr/${id}/history`); }
  qrAnalytics(id: string, q: { days?: number; from?: string; to?: string; tz?: string } = {}) { return this.req<ScanSummary>("GET", `/qr/${id}/analytics`, { query: q }); }
  async downloadQr(id: string, format: "png" | "svg" | "pdf", size = 1024): Promise<Blob> {
    return (await this.raw("GET", `/qr/${id}/download`, { query: { format, size } })).blob();
  }
  /** HTML of a hosted business page for the editor's live preview (unsaved content; images inlined). */
  async previewBusinessPage(payload: Record<string, unknown>, welcome = false): Promise<string> {
    return (await this.raw("POST", "/qr/page-preview", { body: { type: "business", payload, welcome } })).text();
  }
  async previewQr(b: { type: QrType; payload: Record<string, unknown>; style?: QrStyleInput; kind?: QrKind; format?: "png" | "svg"; size?: number }): Promise<Blob> {
    return (await this.raw("POST", "/qr/preview", { body: b })).blob();
  }
  pollResults(id: string) { return this.req<PollResults>("GET", `/qr/${id}/poll/results`); }
  async pollResponsesCsv(id: string): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/poll/responses.csv`)).blob(); }
  clearPollResponses(id: string) { return this.req<{ ok: true; deleted: number }>("DELETE", `/qr/${id}/poll/responses`); }

  // ---------- restaurant menus ----------
  menuOrders(id: string, q: { status?: OrderStatus; open?: boolean; from?: string; to?: string; page?: number; pageSize?: number } = {}) { return this.req<Paginated<MenuOrder>>("GET", `/qr/${id}/orders`, { query: q as Query }); }
  menuOrderSummary(id: string) { return this.req<MenuOrderSummary>("GET", `/qr/${id}/orders/summary`); }
  updateMenuOrder(id: string, orderId: string, b: { status?: OrderStatus; paidCash?: true }) { return this.req<MenuOrder>("PATCH", `/qr/${id}/orders/${orderId}`, { body: b }); }
  async menuOrdersCsv(id: string, q: { from?: string; to?: string } = {}): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/orders.csv`, { query: q })).blob(); }
  // ---------- reviews and complaints ----------
  feedback(id: string, q: { kind?: FeedbackKind; status?: FeedbackStatus; rating?: number; search?: string; page?: number; pageSize?: number } = {}) { return this.req<Paginated<FeedbackEntry>>("GET", `/qr/${id}/feedback`, { query: q as Query }); }
  feedbackSummary(id: string, q: { days?: number } = {}) { return this.req<FeedbackSummary>("GET", `/qr/${id}/feedback/summary`, { query: q }); }
  updateFeedback(id: string, entryId: string, b: { status?: FeedbackStatus; response?: string | null; internalNote?: string | null }) { return this.req<FeedbackEntry>("PATCH", `/qr/${id}/feedback/${entryId}`, { body: b }); }
  async feedbackCsv(id: string): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/feedback.csv`)).blob(); }
  async menuTableCards(id: string): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/menu/table-cards.pdf`)).blob(); }
  // ---------- staff PIN (loyalty, tickets, stock) ----------
  staffPin(id: string) { return this.req<{ set: boolean; updatedAt: string | null }>("GET", `/qr/${id}/staff-pin`); }
  setStaffPin(id: string, pin: string | null) { return this.req<{ set: boolean; updatedAt: string | null }>("PUT", `/qr/${id}/staff-pin`, { body: { pin } }); }
  // ---------- loyalty cards ----------
  loyaltyMembers(id: string, q: { search?: string; ready?: boolean; page?: number; pageSize?: number } = {}) { return this.req<Paginated<LoyaltyMember>>("GET", `/qr/${id}/loyalty/members`, { query: q as Query }); }
  loyaltySummary(id: string) { return this.req<LoyaltySummary>("GET", `/qr/${id}/loyalty/summary`); }
  loyaltyMemberEvents(id: string, cardId: string) { return this.req<{ items: LoyaltyEvent[] }>("GET", `/qr/${id}/loyalty/members/${cardId}/events`); }
  loyaltyAction(id: string, cardId: string, action: "stamp" | "redeem", count = 1) { return this.req<LoyaltyMember>("POST", `/qr/${id}/loyalty/members/${cardId}/${action}`, { body: { count } }); }
  async loyaltyMembersCsv(id: string): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/loyalty/members.csv`)).blob(); }
  // ---------- product verification ----------
  verifySummary(id: string) { return this.req<VerifySummary>("GET", `/qr/${id}/verify/summary`); }
  verifyBatches(id: string) { return this.req<{ items: VerifyBatch[] }>("GET", `/qr/${id}/verify/batches`); }
  createVerifyBatch(id: string, b: VerifyBatchInput) { return this.req<VerifyBatch>("POST", `/qr/${id}/verify/batches`, { body: b }); }
  setVerifyBatchVoided(id: string, batchId: string, voided: boolean) { return this.req<VerifyBatch>("PATCH", `/qr/${id}/verify/batches/${batchId}`, { body: { voided } }); }
  async verifyLabelsPdf(id: string, batchId: string, o: { part?: number; pins?: boolean } = {}): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/verify/batches/${batchId}/labels.pdf`, { query: { part: o.part ?? 1, pins: o.pins ? "1" : "0" } })).blob(); }
  async verifySerialsCsv(id: string, batchId: string, pins = false): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/verify/batches/${batchId}/serials.csv`, { query: { pins: pins ? "1" : "0" } })).blob(); }
  verifySerial(id: string, serial: string) { return this.req<{ serial: VerifySerial; checks: VerifyCheck[] }>("GET", `/qr/${id}/verify/serials/${encodeURIComponent(serial)}`); }
  setVerifySerialVoided(id: string, serial: string, voided: boolean) { return this.req<{ serial: VerifySerial; checks: VerifyCheck[] }>("PATCH", `/qr/${id}/verify/serials/${encodeURIComponent(serial)}`, { body: { voided } }); }
  verifyChecks(id: string, q: { result?: VerifyResult | "flagged"; page?: number; pageSize?: number } = {}) { return this.req<Paginated<VerifyCheck>>("GET", `/qr/${id}/verify/checks`, { query: q as Query }); }
  async verifyChecksCsv(id: string): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/verify/checks.csv`)).blob(); }
  verifyReports(id: string, q: { status?: ReportStatus; page?: number; pageSize?: number } = {}) { return this.req<Paginated<VerifyReport>>("GET", `/qr/${id}/verify/reports`, { query: q as Query }); }
  setVerifyReportStatus(id: string, reportId: string, status: ReportStatus) { return this.req<VerifyReport>("PATCH", `/qr/${id}/verify/reports/${reportId}`, { body: { status } }); }
  // ---------- staff attendance ----------
  attendanceStaff(id: string) { return this.req<{ items: AttendanceStaff[] }>("GET", `/qr/${id}/attendance/staff`); }
  addAttendanceStaff(id: string, b: AttendanceStaffInput) { return this.req<{ staff: AttendanceStaff; pin: string }>("POST", `/qr/${id}/attendance/staff`, { body: b }); }
  updateAttendanceStaff(id: string, staffId: string, b: { name?: string; staffNo?: string; phone?: string; role?: string; active?: boolean; newPin?: boolean; unlinkPhone?: boolean }) { return this.req<{ staff: AttendanceStaff; pin?: string }>("PATCH", `/qr/${id}/attendance/staff/${staffId}`, { body: b }); }
  attendanceToday(id: string) { return this.req<AttendanceToday>("GET", `/qr/${id}/attendance/today`); }
  attendanceTimesheet(id: string, q: { from?: string; to?: string; staffId?: string } = {}) { return this.req<{ from: string; to: string; items: TimesheetRow[] }>("GET", `/qr/${id}/attendance/timesheet`, { query: q as Query }); }
  async attendanceTimesheetCsv(id: string, q: { from?: string; to?: string; detail?: boolean } = {}): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/attendance/timesheet.csv`, { query: { from: q.from, to: q.to, detail: q.detail ? "1" : "0" } as Query })).blob(); }
  attendanceEvents(id: string, q: { staffId?: string; from?: string; to?: string; page?: number; pageSize?: number } = {}) { return this.req<Paginated<AttendanceEvent>>("GET", `/qr/${id}/attendance/events`, { query: q as Query }); }
  addAttendanceEvent(id: string, b: { staffId: string; kind: ClockKind; at: string; note: string }) { return this.req<{ id: string }>("POST", `/qr/${id}/attendance/events`, { body: b }); }
  // ---------- event tickets ----------
  ticketSummary(id: string) { return this.req<TicketSummary>("GET", `/qr/${id}/tickets/summary`); }
  ticketOrders(id: string, q: { status?: TicketOrderStatus; search?: string; page?: number; pageSize?: number } = {}) { return this.req<Paginated<TicketOrder>>("GET", `/qr/${id}/tickets/orders`, { query: q as Query }); }
  eventTickets(id: string, q: { search?: string; typeId?: string; checkedIn?: boolean; page?: number; pageSize?: number } = {}) { return this.req<Paginated<Ticket>>("GET", `/qr/${id}/tickets`, { query: q as Query }); }
  checkInTicket(id: string, code: string) { return this.req<CheckInResult>("POST", `/qr/${id}/tickets/checkin`, { body: { code } }); }
  setTicketVoided(id: string, ticketId: string, voided: boolean) { return this.req<Ticket>("PATCH", `/qr/${id}/tickets/${ticketId}`, { body: { voided } }); }
  compTickets(id: string, b: { typeId: string; qty: number; name: string; phone: string }) { return this.req<{ order: TicketOrder; link: string }>("POST", `/qr/${id}/tickets/comp`, { body: b }); }
  async attendeesCsv(id: string): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/tickets/attendees.csv`)).blob(); }
  // ---------- stock & assets ----------
  inventorySummary(id: string) { return this.req<InventorySummary>("GET", `/qr/${id}/inventory/summary`); }
  inventoryItems(id: string, q: { search?: string; kind?: ItemKind; status?: AssetStatus; low?: boolean; active?: boolean; page?: number; pageSize?: number } = {}) { return this.req<Paginated<InventoryItem>>("GET", `/qr/${id}/inventory/items`, { query: q as Query }); }
  createInventoryItem(id: string, b: InventoryItemInput) { return this.req<InventoryItem>("POST", `/qr/${id}/inventory/items`, { body: b }); }
  updateInventoryItem(id: string, itemId: string, b: { name?: string; sku?: string; unit?: string; reorderLevel?: number; serialNo?: string; notes?: string; active?: boolean }) { return this.req<InventoryItem>("PATCH", `/qr/${id}/inventory/items/${itemId}`, { body: b }); }
  inventoryMove(id: string, itemId: string, m: MovementInput) { return this.req<{ item: InventoryItem; message: string }>("POST", `/qr/${id}/inventory/items/${itemId}/movements`, { body: m }); }
  inventoryMovements(id: string, q: { itemId?: string; page?: number; pageSize?: number } = {}) { return this.req<Paginated<InventoryMovement>>("GET", `/qr/${id}/inventory/movements`, { query: q as Query }); }
  async inventoryLabelsPdf(id: string, ids?: string[]): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/inventory/labels.pdf`, { query: ids?.length ? { ids: ids.join(",") } : {} })).blob(); }
  async inventoryItemsCsv(id: string): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/inventory/items.csv`)).blob(); }
  async inventoryMovementsCsv(id: string): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/inventory/movements.csv`)).blob(); }
  // ---------- barcodes ----------
  barcodes(q: { search?: string; symbology?: Symbology; batch?: string; linked?: boolean; itemId?: string; page?: number; pageSize?: number } = {}) { return this.req<Paginated<Barcode>>("GET", "/barcodes", { query: q as Query }); }
  barcodeSummary() { return this.req<BarcodeSummary>("GET", "/barcodes/summary"); }
  checkBarcodeValue(symbology: Symbology, value: string) { return this.req<BarcodeCheck>("POST", "/barcodes/check", { body: { symbology, value } }); }
  createBarcode(b: BarcodeInput) { return this.req<Barcode>("POST", "/barcodes", { body: b }); }
  updateBarcode(id: string, b: { name?: string; extra?: string; batch?: string; itemId?: string | null }) { return this.req<Barcode>("PATCH", `/barcodes/${id}`, { body: b }); }
  deleteBarcode(id: string) { return this.req<{ ok: true }>("DELETE", `/barcodes/${id}`); }
  deleteBarcodes(ids: string[]) { return this.req<{ deleted: number }>("POST", "/barcodes/delete", { body: { ids } }); }
  importBarcodes(file: Blob, filename: string, options: { symbology?: Symbology | "auto"; dryRun?: boolean; batch?: string }) { return this.upload<BarcodeImportResult>("/barcodes/import", file, filename, { options: JSON.stringify(options) }); }
  importBarcodeRows(rows: Record<string, string>[], options: { symbology?: Symbology | "auto"; dryRun?: boolean; batch?: string }) { return this.req<BarcodeImportResult>("POST", "/barcodes/import", { body: { rows, options } }); }
  barcodeSequence(b: BarcodeSequenceInput) { return this.req<BarcodeImportResult>("POST", "/barcodes/sequence", { body: b }); }
  barcodesFromInventory(b: { qrId?: string; itemIds?: string[] } = {}) { return this.req<{ created: number; skipped: number }>("POST", "/barcodes/from-inventory", { body: b }); }
  barcodeLinkableItems(search?: string) { return this.req<{ items: LinkableItem[] }>("GET", "/barcodes/items", { query: { search } }); }
  lookupBarcode(code: string) { return this.req<BarcodeLookup>("GET", "/barcodes/lookup", { query: { code } }); }
  barcodeStock(itemId: string, movement: MovementInput) { return this.req<{ item: InventoryItem; message: string }>("POST", "/barcodes/stock", { body: { itemId, movement } }); }
  async barcodeImage(id: string, format: "png" | "svg", q: { scale?: number; text?: boolean } = {}): Promise<Blob> { return (await this.raw("GET", `/barcodes/${id}/image.${format}`, { query: q as Query })).blob(); }
  async renderBarcode(symbology: Symbology, value: string, format: "png" | "svg", q: { scale?: number; text?: boolean } = {}): Promise<Blob> { return (await this.raw("GET", `/barcodes/render.${format}`, { query: { symbology, value, ...q } as Query })).blob(); }
  labelLayouts() { return this.req<{ layouts: LabelLayout[]; saved: SavedLabelLayout[] }>("GET", "/barcodes/layouts"); }
  checkLabelLayout(b: CustomLayoutInput) { return this.req<{ ok: true; layout: LabelLayout } | { ok: false; error: string }>("POST", "/barcodes/layouts/check", { body: b }); }
  saveLabelLayout(b: CustomLayoutInput) { return this.req<SavedLabelLayout>("POST", "/barcodes/layouts", { body: b }); }
  updateLabelLayout(id: string, b: CustomLayoutInput) { return this.req<SavedLabelLayout>("PUT", `/barcodes/layouts/${id}`, { body: b }); }
  deleteLabelLayout(id: string) { return this.req<{ ok: true }>("DELETE", `/barcodes/layouts/${id}`); }
  async barcodeLabelsPdf(b: Omit<LabelPrintInput, "ids"> & { ids?: string[]; filter?: { search?: string; symbology?: Symbology; batch?: string; linked?: boolean; itemId?: string } }): Promise<Blob> { return (await this.raw("POST", "/barcodes/labels.pdf", { body: b })).blob(); }
  async barcodesZip(b: { ids?: string[]; filter?: { search?: string; symbology?: Symbology; batch?: string }; format: "png" | "svg" }): Promise<Blob> { return (await this.raw("POST", "/barcodes/download.zip", { body: b })).blob(); }
  async barcodesCsv(q: { search?: string; symbology?: Symbology; batch?: string } = {}): Promise<Blob> { return (await this.raw("GET", "/barcodes/export.csv", { query: q as Query })).blob(); }
  queueToday(id: string) { return this.req<QueueToday>("GET", `/qr/${id}/queue/today`); }
  queueNext(id: string, counter?: string | null) { return this.req<{ ticket: QueueTicket | null }>("POST", `/qr/${id}/queue/next`, { body: { counter: counter ?? null } }); }
  queueAction(id: string, ticketId: string, action: "call" | "recall" | "served" | "no_show" | "cancel" | "requeue", counter?: string | null) { return this.req<{ ticket: QueueTicket }>("PATCH", `/qr/${id}/queue/tickets/${ticketId}`, { body: { action, counter: counter ?? null } }); }
  queueWalkIn(id: string, b: { name?: string; phone?: string } = {}) { return this.req<{ ticket: QueueTicket }>("POST", `/qr/${id}/queue/tickets`, { body: b }); }
  queueHistory(id: string, q: { from?: string; to?: string; page?: number; pageSize?: number } = {}) { return this.req<Paginated<QueueTicket & { day: string }>>("GET", `/qr/${id}/queue/history`, { query: q as Query }); }
  async queueHistoryCsv(id: string, q: { from?: string; to?: string } = {}): Promise<Blob> { return (await this.raw("GET", `/qr/${id}/queue/history.csv`, { query: q as Query })).blob(); }
  queueSms(id: string) { return this.req<{ items: SmsLog[] }>("GET", `/qr/${id}/queue/sms`); }
  attendanceKiosk(id: string) { return this.req<{ url: string; refreshSeconds: number; dayStart: string }>("GET", `/qr/${id}/attendance/kiosk`); }
  async scansCsv(id?: string, q: { days?: number } = {}): Promise<Blob> {
    return (await this.raw("GET", id ? `/qr/${id}/scans.csv` : "/analytics/export.csv", { query: q })).blob();
  }
  facets() { return this.req<{ tags: { name: string; count: number }[]; categories: { name: string; count: number }[] }>("GET", "/qr-facets"); }
  async exportQr(format: "csv" | "xlsx", q: ListQrQuery = {}): Promise<Blob> { return (await this.raw("GET", "/qr-export", { query: { ...(q as Query), format } })).blob(); }
  performance(by: "branch" | "campaign" | "product" | "client", q: { days?: number } = {}) { return this.req<{ by: string; items: Performance[] }>("GET", "/analytics/performance", { query: { by, ...q } }); }
  async report(format: "pdf" | "csv", q: { days?: number; qrId?: string; campaignId?: string; branchId?: string; productId?: string; clientId?: string; tz?: string } = {}): Promise<Blob> {
    return (await this.raw("GET", "/analytics/report", { query: { format, ...q } })).blob();
  }
  overview(q: { days?: number; tz?: string; campaignId?: string; branchId?: string; productId?: string; clientId?: string } = {}) { return this.req<ScanSummary & { codes: { dynamic: number; static: number; active: number }; retentionDays: number }>("GET", "/analytics/overview", { query: q }); }

  // ---------- products, campaigns, branches, clients ----------
  products(q: { search?: string; status?: string; page?: number; pageSize?: number; category?: string } = {}) { return this.req<Paginated<Product>>("GET", "/products", { query: q }); }
  product(id: string) { return this.req<Product>("GET", `/products/${id}`); }
  createProduct(b: Partial<Product>) { return this.req<Product>("POST", "/products", { body: b }); }
  updateProduct(id: string, b: Partial<Product>) { return this.req<Product>("PATCH", `/products/${id}`, { body: b }); }
  deleteProduct(id: string) { return this.req<{ ok: true }>("DELETE", `/products/${id}`); }
  addProductMedia(id: string, file: Blob, filename: string, kind: "image" | "document", label?: string) { return this.upload(`/products/${id}/media`, file, filename, { kind, ...(label ? { label } : {}) }); }
  removeProductMedia(id: string, mediaId: string) { return this.req<{ ok: true }>("DELETE", `/products/${id}/media/${mediaId}`); }
  orderProductMedia(id: string, ids: string[]) { return this.req<Product>("POST", `/products/${id}/media/order`, { body: { ids } }); }
  createProductQr(id: string, b: { name?: string; style?: QrStyleInput } = {}) { return this.req<QrCode>("POST", `/products/${id}/qr`, { body: b }); }
  uploadFile(file: Blob, filename: string, purpose: "document" | "logo" | "image") { return this.upload<Upload>("/uploads", file, filename, { purpose }); }

  campaigns(q: { status?: string; days?: number } = {}) { return this.req<{ items: Campaign[] }>("GET", "/campaigns", { query: q }); }
  createCampaign(b: Partial<Campaign>) { return this.req<Campaign>("POST", "/campaigns", { body: b }); }
  updateCampaign(id: string, b: Partial<Campaign>) { return this.req<Campaign>("PATCH", `/campaigns/${id}`, { body: b }); }
  deleteCampaign(id: string) { return this.req<{ ok: true }>("DELETE", `/campaigns/${id}`); }
  campaignReport(id: string, q: { days?: number } = {}) { return this.req<CampaignReport>("GET", `/campaigns/${id}/report`, { query: q }); }
  compareCampaigns(ids: string[], q: { days?: number } = {}) { return this.req<{ items: (Campaign & { scansPerCode: number; series: { date: string; scans: number }[] })[] }>("GET", "/campaigns-compare", { query: { ids: ids.join(","), ...q } }); }

  branches() { return this.req<{ items: Branch[] }>("GET", "/branches"); }
  createBranch(b: Partial<Branch>) { return this.req<Branch>("POST", "/branches", { body: b }); }
  updateBranch(id: string, b: Partial<Branch>) { return this.req<Branch>("PATCH", `/branches/${id}`, { body: b }); }
  deleteBranch(id: string) { return this.req<{ ok: true }>("DELETE", `/branches/${id}`); }
  clients() { return this.req<{ items: Client[] }>("GET", "/clients"); }
  createClient(b: Partial<Client>) { return this.req<Client>("POST", "/clients", { body: b }); }
  updateClient(id: string, b: Partial<Client>) { return this.req<Client>("PATCH", `/clients/${id}`, { body: b }); }
  deleteClient(id: string) { return this.req<{ ok: true }>("DELETE", `/clients/${id}`); }

  // ---------- notifications & support ----------
  notifications(q: { unread?: boolean } = {}) { return this.req<{ items: AppNotification[]; unread: number }>("GET", "/notifications", { query: { unread: q.unread ? "1" : undefined } }); }
  unreadCount() { return this.req<{ unread: number }>("GET", "/notifications/unread-count"); }
  markRead(b: { ids?: number[]; all?: boolean }) { return this.req<{ unread: number }>("POST", "/notifications/read", { body: b }); }
  tickets() { return this.req<{ items: SupportTicket[] }>("GET", "/support/tickets"); }
  ticket(id: string) { return this.req<SupportTicket>("GET", `/support/tickets/${id}`); }
  openTicket(b: { subject: string; category: string; body: string }) { return this.req<SupportTicket>("POST", "/support/tickets", { body: b }); }
  replyTicket(id: string, body: string) { return this.req<{ ok: true }>("POST", `/support/tickets/${id}/messages`, { body: { body } }); }

  // ---------- public site ----------
  site() { return this.req<SiteInfo>("GET", "/public/site"); }
  contactSales(b: { name: string; email: string; company?: string; phone?: string; message: string; planInterest?: string }) { return this.req<{ ok: true }>("POST", "/public/sales-leads", { body: b }); }
  contact(b: { name: string; email: string; subject: string; category?: string; body: string }) { return this.req<{ ok: true; number: number }>("POST", "/public/contact", { body: b }); }
  reportAbuse(b: { code: string; category: string; details?: string; email?: string }) { return this.req<{ ok: true }>("POST", "/public/abuse-reports", { body: b }); }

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
  bulkParse(file: Blob, filename: string) { return this.upload<BulkParse>("/bulk/parse", file, filename); }
  bulkPreview(uploadId: string, mapping: Record<string, string>, defaultType: QrType = "url") { return this.req<BulkPreview>("POST", "/bulk/preview", { body: { uploadId, mapping, defaultType } }); }
  bulkFromUpload(uploadId: string, mapping: Record<string, string>, options: BulkOptions, skipRows: number[] = []) { return this.req<BulkJob>("POST", "/bulk", { body: { uploadId, mapping, options, skipRows } }); }
  async bulkErrorsCsv(id: string): Promise<Blob> { return (await this.raw("GET", `/bulk/${id}/errors.csv`)).blob(); }

  // ---------- billing ----------
  plans() { return this.req<{ items: Plan[]; providers: Providers }>("GET", "/billing/plans"); }
  subscription() { return this.req<{ plan: Plan; subscription: Subscription & { pendingPlanName?: string | null }; usage: Usage; providers: Providers }>("GET", "/billing/subscription"); }
  quote(planId: string, interval: BillingInterval = "month", promoCode?: string, currency: "KES" | "usd" = "KES") { return this.req<Quote>("POST", "/billing/quote", { body: { planId, interval, promoCode, currency } }); }
  checkoutStripe(planId: string, interval: BillingInterval = "month", promoCode?: string) { return this.req<CheckoutResult>("POST", "/billing/checkout", { body: { planId, provider: "stripe", interval, promoCode } }); }
  checkoutMpesa(planId: string, phone: string, interval: BillingInterval = "month", promoCode?: string, autoRenew?: boolean) { return this.req<CheckoutResult>("POST", "/billing/checkout", { body: { planId, provider: "mpesa", phone, interval, promoCode, autoRenew } }); }
  scheduleChange(planId: string, interval: BillingInterval = "month") { return this.req<{ scheduled: true; effectiveAt: string }>("POST", "/billing/change", { body: { planId, interval } }); }
  resumeSubscription() { return this.req<{ ok: true }>("POST", "/billing/resume", { body: {} }); }
  setAutoRenew(enabled: boolean, phone?: string) { return this.req<{ ok: true }>("POST", "/billing/auto-renew", { body: { enabled, phone } }); }
  billingPortal() { return this.req<{ url: string }>("POST", "/billing/portal", { body: {} }); }
  cancelSubscription() { return this.req<{ ok: true }>("POST", "/billing/cancel", { body: {} }); }
  payments() { return this.req<{ items: Payment[] }>("GET", "/billing/payments"); }
  payment(id: string) { return this.req<Payment & { failureReason?: string }>("GET", `/billing/payments/${id}`); }
  invoices() { return this.req<{ items: Invoice[] }>("GET", "/billing/invoices"); }
  async invoicePdf(id: string): Promise<Blob> { return (await this.raw("GET", `/billing/invoices/${id}/pdf`)).blob(); }

  // ---------- shop payments (Pay codes) ----------
  paymentAccounts() { return this.req<{ items: PaymentAccount[] }>("GET", "/payment-accounts"); }
  createPaymentAccount(b: PaymentAccountInput) { return this.req<PaymentAccount>("POST", "/payment-accounts", { body: b }); }
  updatePaymentAccount(id: string, b: Partial<PaymentAccountInput>) { return this.req<PaymentAccount>("PATCH", `/payment-accounts/${id}`, { body: b }); }
  deletePaymentAccount(id: string) { return this.req<{ ok: true }>("DELETE", `/payment-accounts/${id}`); }
  verifyPaymentAccount(id: string) { return this.req<PaymentAccount>("POST", `/payment-accounts/${id}/verify`, { body: {} }); }
  shopPayments(q: ShopPaymentQuery = {}) { return this.req<Paginated<ShopPayment> & { paidAmount: number }>("GET", "/shop-payments", { query: q as Query }); }
  shopPayment(id: string) { return this.req<ShopPayment>("GET", `/shop-payments/${id}`); }
  shopPaymentSummary(q: { qrId?: string; tz?: string } = {}) { return this.req<ShopPaymentSummary>("GET", "/shop-payments/summary", { query: q }); }
  async shopPaymentsCsv(q: ShopPaymentQuery = {}): Promise<Blob> { return (await this.raw("GET", "/shop-payments/export.csv", { query: q as Query })).blob(); }

  // ---------- platform admin ----------
  admin = {
    stats: () => this.req<any>("GET", "/admin/stats"),
    users: (q: { search?: string; page?: number } = {}) => this.req<Paginated<any>>("GET", "/admin/users", { query: q }),
    updateUser: (id: string, b: { disabled?: boolean; isPlatformAdmin?: boolean }) => this.req<{ ok: true }>("PATCH", `/admin/users/${id}`, { body: b }),
    orgs: (q: { search?: string; page?: number } = {}) => this.req<Paginated<any>>("GET", "/admin/orgs", { query: q }),
    org: (id: string) => this.req<any>("GET", `/admin/orgs/${id}`),
    setSubscription: (id: string, planId: string, days: number, note?: string, extra: { interval?: BillingInterval; amountKes?: number } = {}) => this.req<{ ok: true }>("POST", `/admin/orgs/${id}/subscription`, { body: { planId, days, note, ...extra } }),
    suspendOrg: (id: string, suspended: boolean, reason?: string) => this.req<{ ok: true }>("PATCH", `/admin/orgs/${id}`, { body: { suspended, reason } }),
    revenue: () => this.req<any>("GET", "/admin/revenue"),
    volume: () => this.req<any>("GET", "/admin/volume"),
    subscriptions: (q: { status?: string; planId?: string; page?: number } = {}) => this.req<Paginated<any>>("GET", "/admin/subscriptions", { query: q }),
    createPlan: (b: Partial<Plan> & { id: string }) => this.req<Plan>("POST", "/admin/plans", { body: b }),
    refund: (paymentId: string, b: { amount: number; reason: string; recordOnly?: boolean; providerRef?: string }) => this.req<{ ok: true }>("POST", `/admin/payments/${paymentId}/refund`, { body: b }),
    refunds: () => this.req<{ items: any[] }>("GET", "/admin/refunds"),
    promotions: () => this.req<{ items: any[] }>("GET", "/admin/promotions"),
    createPromotion: (b: any) => this.req<any>("POST", "/admin/promotions", { body: b }),
    updatePromotion: (id: string, b: any) => this.req<any>("PATCH", `/admin/promotions/${id}`, { body: b }),
    abuseReports: (status?: string) => this.req<{ items: any[] }>("GET", "/admin/abuse-reports", { query: { status } }),
    handleAbuse: (id: string, b: { status: "reviewing" | "actioned" | "dismissed"; resolution?: string; blockQr?: boolean; unblockQr?: boolean }) => this.req<{ ok: true }>("PATCH", `/admin/abuse-reports/${id}`, { body: b }),
    tickets: (status?: string) => this.req<{ items: (SupportTicket & { email: string; name: string | null; orgName: string | null })[] }>("GET", "/admin/support/tickets", { query: { status } }),
    replyTicket: (id: string, body: string, status: string) => this.req<{ ok: true }>("POST", `/admin/support/tickets/${id}/reply`, { body: { body, status } }),
    leads: () => this.req<{ items: any[] }>("GET", "/admin/sales-leads"),
    updateLead: (id: string, status: string) => this.req<{ ok: true }>("PATCH", `/admin/sales-leads/${id}`, { body: { status } }),
    settings: () => this.req<Record<string, any>>("GET", "/admin/settings"),
    saveSetting: (key: string, value: unknown) => this.req<{ ok: true }>("PUT", `/admin/settings/${key}`, { body: value }),
    health: () => this.req<any>("GET", "/admin/health"),
    plans: () => this.req<{ items: Plan[] }>("GET", "/admin/plans"),
    updatePlan: (id: string, b: Partial<Omit<Plan, "limits">> & { limits?: Partial<PlanLimits> }) => this.req<Plan>("PATCH", `/admin/plans/${id}`, { body: b }),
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
