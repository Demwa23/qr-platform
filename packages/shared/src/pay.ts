import { z } from "zod";

/**
 * Pay codes: a shop or supermarket prints one, a customer scans it, sees the shop name and amount,
 * enters their phone number and approves an M-Pesa STK push to the shop's own Till or Paybill.
 */

/** Safaricom's per-transaction ceiling for M-Pesa customer payments (KSh). */
export const MPESA_MAX_AMOUNT = 250_000;

export const PAY_AMOUNT_MODES = ["fixed", "open"] as const;
export type PayAmountMode = (typeof PAY_AMOUNT_MODES)[number];

const kes = (label: string) => z.number({ error: `Enter the ${label}` }).int(`The ${label} must be whole shillings`).min(1, `The ${label} must be at least KSh 1`).max(MPESA_MAX_AMOUNT, `M-Pesa allows at most KSh ${MPESA_MAX_AMOUNT.toLocaleString("en-KE")} per payment`);

export const payPayload = z
  .object({
    /** The workspace's M-Pesa account (Till or Paybill) that receives the money. */
    accountId: z.uuid("Choose the M-Pesa account that receives payments"),
    /** Shown in large type on the payment page: usually the shop or till name. */
    title: z.string().trim().min(1, "Enter the shop or payment name").max(100),
    description: z.string().trim().max(300).optional().default(""),
    amountMode: z.enum(PAY_AMOUNT_MODES).default("open"),
    /** Required for fixed amounts. */
    amount: kes("amount").nullable().optional().default(null),
    minAmount: kes("minimum amount").optional().default(1),
    maxAmount: kes("maximum amount").optional().default(MPESA_MAX_AMOUNT),
    /** Ask the customer for an order, table or invoice number (sent as the Paybill account reference). */
    askReference: z.boolean().optional().default(false),
    referenceLabel: z.string().trim().max(40).optional().default("Order number"),
    referenceRequired: z.boolean().optional().default(false),
    /** Pause taking payments without deleting or reprinting the code. */
    acceptingPayments: z.boolean().optional().default(true),
    thankYouMessage: z.string().trim().max(300).optional().default(""),
  })
  .superRefine((v, ctx) => {
    if (v.amountMode === "fixed" && v.amount == null) ctx.addIssue({ code: "custom", path: ["amount"], message: "Enter the amount customers pay" });
    if (v.amountMode === "open" && v.minAmount > v.maxAmount) ctx.addIssue({ code: "custom", path: ["maxAmount"], message: "The maximum must be at least the minimum" });
  });
export type PayPayload = z.infer<typeof payPayload>;

/** Validate what the customer typed on the payment page against the code's settings. */
export function checkPayInput(p: PayPayload, input: { amount?: string | number | null; phone?: string | null; reference?: string | null }): {
  ok: boolean; amount: number; reference: string; errors: Record<"amount" | "phone" | "reference", string | undefined>;
} {
  const errors: Record<"amount" | "phone" | "reference", string | undefined> = { amount: undefined, phone: undefined, reference: undefined };
  let amount = 0;
  if (p.amountMode === "fixed") amount = p.amount ?? 0;
  else {
    const raw = String(input.amount ?? "").replace(/[,\s]/g, "").replace(/^ksh?/i, "");
    amount = /^\d+(\.0+)?$/.test(raw) ? Number(raw.split(".")[0]) : NaN;
    if (!Number.isFinite(amount) || amount <= 0) errors.amount = "Enter the amount to pay in whole shillings";
    else if (amount < p.minAmount) errors.amount = `The minimum is ${formatKes(p.minAmount)}`;
    else if (amount > p.maxAmount) errors.amount = `The maximum is ${formatKes(p.maxAmount)}`;
  }
  if (!normalizeMpesaPhone(String(input.phone ?? ""))) errors.phone = "Enter a valid Safaricom number, e.g. 0712 345 678";
  const reference = p.askReference ? String(input.reference ?? "").trim().replace(/[^\w\- /#.]/g, "").slice(0, 20) : "";
  if (p.askReference && p.referenceRequired && !reference) errors.reference = `Enter your ${p.referenceLabel.toLowerCase() || "reference"}`;
  return { ok: !errors.amount && !errors.phone && !errors.reference, amount: Number.isFinite(amount) ? amount : 0, reference, errors };
}

/** 07xx / 01xx / 2547xx / +254 1xx → 2547xxxxxxxx, or null if it isn't a Kenyan mobile number. */
export function normalizeMpesaPhone(input: string): string | null {
  let p = input.replace(/\D/g, "");
  if (p.startsWith("0") && p.length === 10) p = `254${p.slice(1)}`;
  else if ((p.startsWith("7") || p.startsWith("1")) && p.length === 9) p = `254${p}`;
  return /^254(7|1)\d{8}$/.test(p) ? p : null;
}

/** 254712345678 → 0712 ••• 678, for lists where the full number isn't needed. */
export function maskPhone(p: string | null | undefined): string {
  if (!p) return "";
  const local = p.startsWith("254") ? `0${p.slice(3)}` : p;
  return local.length >= 7 ? `${local.slice(0, 4)} ••• ${local.slice(-3)}` : local;
}

export function formatKes(n: number | null | undefined): string {
  return `KSh ${Number(n ?? 0).toLocaleString("en-KE", { maximumFractionDigits: 0 })}`;
}

export const SHOP_PAYMENT_STATUSES = ["pending", "succeeded", "failed", "cancelled"] as const;
export type ShopPaymentStatus = (typeof SHOP_PAYMENT_STATUSES)[number];

export const SHOP_PAYMENT_STATUS_LABELS: Record<ShopPaymentStatus, string> = {
  pending: "Waiting for PIN",
  succeeded: "Paid",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** Till = Buy Goods (CustomerBuyGoodsOnline); Paybill = CustomerPayBillOnline. */
export const MPESA_ACCOUNT_TYPES = ["till", "paybill"] as const;
export type MpesaAccountType = (typeof MPESA_ACCOUNT_TYPES)[number];

export interface PaymentAccount {
  id: string;
  name: string;
  provider: "mpesa";
  environment: "sandbox" | "production";
  accountType: MpesaAccountType;
  /** The shortcode that owns the Daraja app and passkey (Paybill number, or the store/head-office number for a Till). */
  businessShortCode: string;
  /** Till number customers pay into (Till accounts only). */
  tillNumber: string | null;
  /** Default Paybill account reference when the customer doesn't enter one. */
  defaultReference: string;
  hasCredentials: boolean;
  /** Last four characters of the consumer key, so the owner can tell which keys are saved. */
  consumerKeyHint: string | null;
  isActive: boolean;
  lastVerifiedAt: string | null;
  lastError: string | null;
  codeCount?: number;
  createdAt: string;
}

export interface PaymentAccountInput {
  name: string;
  environment: "sandbox" | "production";
  accountType: MpesaAccountType;
  businessShortCode: string;
  tillNumber?: string | null;
  defaultReference?: string;
  /** Omit to keep the saved credentials. */
  consumerKey?: string;
  consumerSecret?: string;
  passkey?: string;
  isActive?: boolean;
}

export interface ShopPayment {
  id: string;
  qrId: string | null;
  qrName: string | null;
  accountId: string | null;
  accountName: string | null;
  amount: number;
  currency: "KES";
  phone: string;
  reference: string | null;
  status: ShopPaymentStatus;
  receipt: string | null;
  resultDesc: string | null;
  branchId: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface ShopPaymentSummary {
  today: { amount: number; count: number };
  month: { amount: number; count: number };
  pending: number;
  failedToday: number;
  requestsThisMonth: number;
  /** -1 = unlimited */
  requestsLimit: number;
}

export interface ShopPaymentQuery {
  qrId?: string;
  accountId?: string;
  status?: ShopPaymentStatus;
  from?: string;
  to?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}
