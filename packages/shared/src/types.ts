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
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | null | undefined, perm: Permission): boolean {
  return !!role && (PERMISSIONS[perm] as readonly Role[]).includes(role);
}

export type QrKind = "static" | "dynamic";
export type QrStatus = "active" | "paused" | "archived";

export interface PlanLimits {
  maxDynamicQr: number; // -1 = unlimited
  maxStaticQr: number;
  monthlyScans: number;
  bulkMaxRows: number; // 0 = bulk disabled
  apiAccess: boolean;
  teamMembers: number;
  analyticsRetentionDays: number;
  customLogo: boolean;
}

export interface Plan {
  id: string;
  name: string;
  description: string;
  priceUsdCents: number;
  priceKes: number;
  interval: "month";
  limits: PlanLimits;
  isActive: boolean;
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
  status: "active" | "past_due" | "canceled" | "trialing" | "none";
  provider: "stripe" | "mpesa" | "manual" | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface Payment {
  id: string;
  provider: "stripe" | "mpesa" | "manual";
  providerRef: string;
  amount: number;
  currency: string;
  status: "pending" | "succeeded" | "failed";
  planId: string;
  createdAt: string;
}

export interface Usage {
  dynamicQr: number;
  staticQr: number;
  scansThisMonth: number;
  members: number;
}

export interface ApiError {
  error: string;
  message: string;
  details?: unknown;
}

export interface Paginated<T> { items: T[]; total: number; page: number; pageSize: number }
