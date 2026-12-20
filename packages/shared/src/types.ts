import type { QrType } from "./content.js";
import type { QrStyle } from "./style.js";

export const ROLES = ["owner", "admin", "editor", "viewer"] as const;
export type Role = (typeof ROLES)[number];

/** What each role may do inside an organization. */
export const PERMISSIONS = {
  "qr:read": ["owner", "admin", "editor", "viewer"],
  "qr:write": ["owner", "admin", "editor"],
  "qr:delete": ["owner", "admin"],
  "bulk:run": ["owner", "admin", "editor"],
  "analytics:read": ["owner", "admin", "editor", "viewer"],
  "team:manage": ["owner", "admin"],
  "billing:manage": ["owner"],
  "apikeys:manage": ["owner", "admin"],
  "org:update": ["owner", "admin"],
  "org:delete": ["owner"],
  "products:write": ["owner", "admin", "editor"],
  "campaigns:write": ["owner", "admin", "editor"],
  "branches:manage": ["owner", "admin"],
  "clients:manage": ["owner", "admin"],
  "reports:read": ["owner", "admin", "editor", "viewer"],
  "audit:read": ["owner", "admin"],
  "payments:read": ["owner", "admin", "editor"],
  "payments:manage": ["owner", "admin"],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | null | undefined, perm: Permission): boolean {
  return !!role && (PERMISSIONS[perm] as readonly Role[]).includes(role);
}

export type QrKind = "static" | "dynamic";
export type QrStatus = "active" | "paused" | "archived";

export type ExportFormat = "png" | "pdf" | "svg";
export type BillingInterval = "month" | "year";

/** Every limit and feature flag a plan carries. Edited by platform admins; enforced by the API. -1 = unlimited. */
export interface PlanLimits {
  maxDynamicQr: number;
  maxStaticQr: number;
  monthlyScans: number;
  bulkMaxRows: number; // 0 = bulk disabled
  apiAccess: boolean;
  teamMembers: number;
  analyticsRetentionDays: number;
  customLogo: boolean;
  editableDestinations: boolean;
  exportFormats: ExportFormat[];
  advancedAnalytics: boolean;
  campaigns: boolean;
  folders: boolean;
  maxProducts: number;
  maxBranches: number;
  maxClients: number;
  whiteLabel: boolean;
  removeBranding: boolean;
  customBranding: boolean;
  excelImport: boolean;
  apiRequestsPerMonth: number;
  prioritySupport: boolean;
  reports: boolean;
  /** Poll / feedback codes: questions per poll, responses per month across the workspace, CSV export of answers. */
  pollQuestions: number;
  pollResponsesPerMonth: number;
  pollExport: boolean;
  /** M-Pesa Till/Paybill accounts a workspace can connect for Pay codes. */
  maxPaymentAccounts: number;
  /** Customer payment requests (STK pushes) per calendar month. */
  paymentRequestsPerMonth: number;
  paymentsExport: boolean;
  /** CSV exports for the business tools (orders, reviews, loyalty, serials, attendance, tickets, stock, queues). */
  solutionsExport: boolean;
  /** Restaurant menus: dishes per menu, guest orders per month across the workspace. */
  menuItems: number;
  menuOrdersPerMonth: number;
  /** Reviews and complaints received per month across the workspace. */
  feedbackPerMonth: number;
  /** Loyalty card holders across the workspace. */
  loyaltyMembers: number;
  /** Anti-counterfeit serials (labels) per workspace. */
  verifySerials: number;
  /** Staff on attendance codes per workspace. */
  attendanceStaff: number;
  /** Event tickets issued per month (paid, free and complimentary). */
  ticketsPerMonth: number;
  /** Tracked items (stock lines and assets) per workspace. */
  inventoryItems: number;
  /** Saved barcodes per workspace. */
  barcodes: number;
  /** Rows per barcode import or numbered sequence (0 = one barcode at a time). */
  barcodeBulkRows: number;
  /** Queue tickets taken per month. */
  queueTicketsPerMonth: number;
  /** SMS messages the platform sends for the workspace per month (queue notifications). */
  smsPerMonth: number;
}

/** Safe defaults for any key missing from a stored plan (keeps older plan rows valid). */
export const DEFAULT_LIMITS: PlanLimits = {
  maxDynamicQr: 3, maxStaticQr: 50, monthlyScans: 1000, bulkMaxRows: 0, apiAccess: false, teamMembers: 1, analyticsRetentionDays: 30,
  customLogo: false, editableDestinations: false, exportFormats: ["png"], advancedAnalytics: false, campaigns: false, folders: false,
  maxProducts: 1, maxBranches: 0, maxClients: 0, whiteLabel: false, removeBranding: false, customBranding: false, excelImport: false,
  apiRequestsPerMonth: 0, prioritySupport: false, reports: false,
  pollQuestions: 5, pollResponsesPerMonth: 100, pollExport: false,
  maxPaymentAccounts: 1, paymentRequestsPerMonth: 50, paymentsExport: false,
  solutionsExport: false,
  menuItems: 30, menuOrdersPerMonth: 100,
  queueTicketsPerMonth: 200, smsPerMonth: 0,
  inventoryItems: 50,
  barcodes: 100, barcodeBulkRows: 0,
  ticketsPerMonth: 100,
  attendanceStaff: 5,
  verifySerials: 100,
  loyaltyMembers: 50,
  feedbackPerMonth: 50,
};

/** Labels for the plan editor and comparison table. */
export const LIMIT_LABELS: Record<keyof PlanLimits, string> = {
  maxDynamicQr: "Dynamic QR codes", maxStaticQr: "Static QR codes", monthlyScans: "Scans per month", bulkMaxRows: "Bulk rows per job",
  apiAccess: "API access", teamMembers: "Team members", analyticsRetentionDays: "Analytics history (days)", customLogo: "Logo on QR codes",
  editableDestinations: "Editable destinations", exportFormats: "Download formats", advancedAnalytics: "Advanced analytics", campaigns: "Campaigns",
  folders: "Folders", maxProducts: "Product pages", maxBranches: "Branches", maxClients: "Agency client accounts", whiteLabel: "White-label",
  removeBranding: "Remove QR Nexus branding", customBranding: "Custom branding on hosted pages", excelImport: "Excel and CSV import",
  apiRequestsPerMonth: "API requests per month", prioritySupport: "Priority support", reports: "Downloadable reports",
  pollQuestions: "Questions per poll", pollResponsesPerMonth: "Poll responses per month", pollExport: "Poll results CSV export",
  maxPaymentAccounts: "M-Pesa payment accounts", paymentRequestsPerMonth: "Customer payments per month", paymentsExport: "Payments CSV export",
  solutionsExport: "Business tools CSV export",
  menuItems: "Dishes per menu", menuOrdersPerMonth: "Menu orders per month",
  queueTicketsPerMonth: "Queue tickets per month", smsPerMonth: "SMS per month",
  inventoryItems: "Tracked stock items and assets",
  barcodes: "Saved barcodes", barcodeBulkRows: "Barcodes per import or sequence",
  ticketsPerMonth: "Event tickets per month",
  attendanceStaff: "Staff on attendance",
  verifySerials: "Product verification labels",
  loyaltyMembers: "Loyalty card members",
  feedbackPerMonth: "Reviews and complaints per month",
};

export interface Plan {
  id: string;
  name: string;
  description: string;
  tagline: string;
  highlights: string[];
  priceUsdCents: number;
  priceKes: number;
  priceUsdCentsAnnual: number;
  priceKesAnnual: number;
  /** @deprecated kept for older clients; every paid plan is offered monthly and annually. */
  interval: "month";
  limits: PlanLimits;
  isActive: boolean;
  isPublic: boolean;
  contactSales: boolean;
  sortOrder: number;
}

export interface User {
  id: string;
  email: string;
  name: string;
  isPlatformAdmin: boolean;
  emailVerified: boolean;
  createdAt: string;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  role: Role;
  planId: string;
  createdAt: string;
  /** Set for branch managers / client users: they only see these branches or clients. */
  scopeBranchIds?: string[] | null;
  scopeClientIds?: string[] | null;
  suspended?: boolean;
}

export interface QrCode {
  id: string;
  orgId: string;
  folderId: string | null;
  name: string;
  type: QrType;
  kind: QrKind;
  shortCode: string | null;
  shortUrl: string | null;
  payload: Record<string, unknown>;
  encodedContent: string;
  style: QrStyle;
  status: QrStatus;
  scanCount: number;
  tags: string[];
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  uniqueScanCount?: number;
  campaignId?: string | null;
  branchId?: string | null;
  clientId?: string | null;
  productId?: string | null;
  category?: string | null;
  /** Design of the page this code opens; null uses the workspace default. */
  pageTemplate?: import("./pageTemplates.js").PageTemplate | null;
  createdBy?: string | null;
  blocked?: boolean;
  blockedReason?: string | null;
}

export interface Folder { id: string; name: string; qrCount: number; createdAt: string }

export interface ScanSummary {
  total: number;
  unique: number;
  series: { date: string; scans: number; unique: number }[];
  byCountry: { key: string; count: number }[];
  byDevice: { key: string; count: number }[];
  byOs: { key: string; count: number }[];
  byBrowser: { key: string; count: number }[];
  byCity: { key: string; count: number }[];
  topCodes?: { id: string; name: string; scans: number }[];
  byRegion?: { key: string; count: number }[];
  byHour?: { hour: number; scans: number }[];
  byReferrer?: { key: string; count: number }[];
  byWeekday?: { day: number; scans: number }[];
  botHits?: number;
  /** True when the plan only includes basic analytics; advanced breakdowns are empty. */
  locked?: boolean;
}

export interface BulkJob {
  id: string;
  status: "queued" | "processing" | "completed" | "failed";
  total: number;
  processed: number;
  failed: number;
  format: "png" | "svg" | "pdf";
  kind: QrKind;
  resultFileId: string | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface Subscription {
  planId: string;
  status: "active" | "past_due" | "canceled" | "trialing" | "expired" | "none";
  provider: "stripe" | "mpesa" | "manual" | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  interval?: BillingInterval;
  pendingPlanId?: string | null;
  pendingInterval?: BillingInterval | null;
  autoRenew?: boolean;
  renewalPhone?: string | null;
  graceEndsAt?: string | null;
}

export interface Payment {
  id: string;
  reference: string;
  provider: "stripe" | "mpesa" | "manual";
  providerRef: string;
  amount: number;
  currency: string;
  status: "pending" | "succeeded" | "failed" | "refunded" | "partially_refunded" | "canceled";
  planId: string;
  interval?: BillingInterval;
  kind?: "new" | "renewal" | "upgrade" | "manual";
  listAmount?: number | null;
  discountAmount?: number;
  creditAmount?: number;
  refundedAmount?: number;
  invoiceId?: string | null;
  failureReason?: string;
  createdAt: string;
}

export interface Invoice {
  id: string;
  number: string;
  paymentId: string | null;
  planId: string;
  interval: BillingInterval;
  periodStart: string | null;
  periodEnd: string | null;
  currency: string;
  subtotal: number;
  discount: number;
  credit: number;
  total: number;
  refunded: number;
  status: "paid" | "refunded" | "partially_refunded" | "void";
  provider: string;
  providerReceipt: string | null;
  issuedAt: string;
}

/** Price for a checkout after promotions and upgrade credit, computed by the API. */
export interface Quote {
  planId: string;
  interval: BillingInterval;
  currency: "KES" | "usd";
  listAmount: number;
  discountAmount: number;
  creditAmount: number;
  amount: number;
  promotion?: { code: string; description: string } | null;
  kind: "new" | "renewal" | "upgrade";
  /** A downgrade is scheduled for the end of the period instead of charged now. */
  scheduledChange?: boolean;
  periodEnd: string;
}

export interface Usage {
  dynamicQr: number;
  staticQr: number;
  scansThisMonth: number;
  members: number;
  products?: number;
  branches?: number;
  clients?: number;
  apiRequestsThisMonth?: number;
  pollResponsesThisMonth?: number;
  paymentRequestsThisMonth?: number;
  paymentAccounts?: number;
  menuOrdersThisMonth?: number;
  queueTicketsThisMonth?: number;
  smsThisMonth?: number;
  inventoryItems?: number;
  barcodes?: number;
  ticketsThisMonth?: number;
  attendanceStaff?: number;
  verifySerials?: number;
  feedbackThisMonth?: number;
  loyaltyMembers?: number;
}

export interface Branch { id: string; name: string; code: string | null; address: string | null; city: string | null; country: string | null; phone: string | null; email: string | null; isActive: boolean; qrCount?: number; createdAt: string }
export interface Client { id: string; name: string; contactName: string | null; contactEmail: string | null; notes: string | null; branding: Branding; isActive: boolean; qrCount?: number; createdAt: string }
export interface Branding { brandName?: string; logoFileId?: string | null; logoUrl?: string | null; primaryColor?: string; accentColor?: string; hidePoweredBy?: boolean }

export interface Campaign {
  id: string; name: string; description: string; status: "draft" | "active" | "paused" | "completed" | "archived";
  startsAt: string | null; endsAt: string | null; stopScansAfterEnd: boolean; branchId: string | null; clientId: string | null;
  budgetKes: number | null; goalScans: number | null; qrCount?: number; scans?: number; uniqueScans?: number; createdAt: string;
}

export interface ProductSpec { label: string; value: string }
export interface ProductMedia { id: string; fileId: string; kind: "image" | "document"; label: string | null; url: string; filename: string; mime: string; sizeBytes: number }
export interface Product {
  id: string; name: string; description: string; productCode: string | null; sku: string | null; barcode: string | null;
  brand: string | null; category: string | null; manufacturer: string | null; specs: ProductSpec[];
  price: number | null; currency: string; websiteUrl: string | null; purchaseUrl: string | null; warranty: string | null;
  contact: { phone?: string; email?: string; whatsapp?: string; address?: string; website?: string };
  theme: { primaryColor?: string; showLogo?: boolean };
  status: "draft" | "published" | "archived"; branchId: string | null; clientId: string | null; campaignId: string | null;
  qrId: string | null; shortUrl: string | null; scans?: number; viewCount: number; images: ProductMedia[]; documents: ProductMedia[];
  createdAt: string; updatedAt: string;
}

export interface AppNotification { id: number; type: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string }

export interface SupportTicket {
  id: string; number: number; subject: string; category: string; priority: string; status: "open" | "pending" | "resolved" | "closed";
  createdAt: string; updatedAt: string; messages?: { id: number; isStaff: boolean; body: string; authorName: string | null; createdAt: string }[];
}

export const API_SCOPES = ["qr:read", "qr:write", "analytics:read", "products:read", "products:write", "campaigns:read", "campaigns:write", "bulk:write", "payments:read"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export interface ApiError {
  error: string;
  message: string;
  details?: unknown;
}

export interface Paginated<T> { items: T[]; total: number; page: number; pageSize: number }
