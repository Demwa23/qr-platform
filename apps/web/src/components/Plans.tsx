import type { ReactNode } from "react";
import type { BillingInterval, Plan, PlanLimits } from "@qr/shared";
import { fmtNum, limitText } from "../lib/util";

export const kes = (n: number) => `KSh ${fmtNum(n)}`;

export function planPrice(p: Plan, interval: BillingInterval) {
  if (p.priceKes <= 0) return { main: "Free", sub: "forever" };
  if (interval === "year" && p.priceKesAnnual > 0) {
    const monthly = Math.round(p.priceKesAnnual / 12);
    const saving = p.priceKes * 12 - p.priceKesAnnual;
    return { main: kes(p.priceKesAnnual), sub: `/year · ${kes(monthly)}/mo${saving > 0 ? ` · save ${kes(saving)}` : ""}` };
  }
  return { main: `${kes(p.priceKes)}${p.contactSales ? "+" : ""}`, sub: "/month" };
}

/** Short headline features for a plan card. */
export function planHighlights(p: Plan): string[] {
  if (p.highlights?.length) return p.highlights;
  const l = p.limits;
  return [
    `${limitText(l.maxDynamicQr)} dynamic codes`,
    `${limitText(l.monthlyScans)} tracked scans / month`,
    l.advancedAnalytics ? "Advanced analytics" : "Basic scan statistics",
    `${l.exportFormats.map((f) => f.toUpperCase()).join(", ")} downloads`,
    l.bulkMaxRows > 0 ? `Bulk generation (${fmtNum(l.bulkMaxRows)} rows)` : "Single code creation",
  ];
}

type Row = { label: string; get: (l: PlanLimits) => ReactNode; group: string };
const yes = (b: boolean) => (b ? <span className="text-green-600">✓</span> : <span className="text-slate-300">—</span>);
const ROWS: Row[] = [
  { group: "Codes", label: "Dynamic QR codes", get: (l) => limitText(l.maxDynamicQr) },
  { group: "Codes", label: "Static QR codes", get: (l) => limitText(l.maxStaticQr) },
  { group: "Codes", label: "Edit destinations after printing", get: (l) => yes(l.editableDestinations) },
  { group: "Codes", label: "Logo in QR codes", get: (l) => yes(l.customLogo) },
  { group: "Codes", label: "Download formats", get: (l) => l.exportFormats.map((f) => f.toUpperCase()).join(", ") },
  { group: "Codes", label: "Folders", get: (l) => yes(l.folders) },
  { group: "Codes", label: "Product pages", get: (l) => limitText(l.maxProducts) },
  { group: "Codes", label: "Bulk generation (rows per job)", get: (l) => (l.bulkMaxRows > 0 ? fmtNum(l.bulkMaxRows) : yes(false)) },
  { group: "Codes", label: "Excel import & export", get: (l) => yes(l.excelImport) },
  { group: "Polls", label: "Questions per poll", get: (l) => limitText(l.pollQuestions) },
  { group: "Polls", label: "Poll responses per month", get: (l) => limitText(l.pollResponsesPerMonth) },
  { group: "Polls", label: "Live results screen", get: () => yes(true) },
  { group: "Polls", label: "Export responses to CSV", get: (l) => yes(l.pollExport) },
  { group: "Analytics", label: "Tracked scans per month", get: (l) => limitText(l.monthlyScans) },
  { group: "Analytics", label: "Analytics history", get: (l) => (l.analyticsRetentionDays < 0 ? "Unlimited" : `${fmtNum(l.analyticsRetentionDays)} days`) },
  { group: "Analytics", label: "Location, device, browser & hourly analytics", get: (l) => yes(l.advancedAnalytics) },
  { group: "Analytics", label: "Downloadable PDF/CSV reports", get: (l) => yes(l.reports) },
  { group: "Business", label: "Campaigns", get: (l) => yes(l.campaigns) },
  { group: "Business", label: "Team members", get: (l) => limitText(l.teamMembers) },
  { group: "Business", label: "Branches", get: (l) => (l.maxBranches === 0 ? yes(false) : limitText(l.maxBranches)) },
  { group: "Business", label: "Your own branding on landing pages", get: (l) => yes(l.customBranding) },
  { group: "Business", label: "Remove QR Nexus branding", get: (l) => yes(l.removeBranding) },
  { group: "Payments", label: "Pay with M-Pesa QR codes (your own Till or Paybill)", get: (l) => (l.maxPaymentAccounts === 0 ? yes(false) : `${limitText(l.maxPaymentAccounts)} account${l.maxPaymentAccounts === 1 ? "" : "s"}`) },
  { group: "Payments", label: "Customer payments per month", get: (l) => (l.maxPaymentAccounts === 0 ? yes(false) : limitText(l.paymentRequestsPerMonth)) },
  { group: "Payments", label: "Payments CSV export", get: (l) => yes(l.paymentsExport) },
  { group: "Business tools", label: "Dishes per restaurant menu", get: (l) => limitText(l.menuItems) },
  { group: "Business tools", label: "Menu orders per month", get: (l) => limitText(l.menuOrdersPerMonth) },
  { group: "Business tools", label: "Reviews and complaints per month", get: (l) => limitText(l.feedbackPerMonth) },
  { group: "Business tools", label: "Loyalty members", get: (l) => limitText(l.loyaltyMembers) },
  { group: "Business tools", label: "Product verification labels", get: (l) => limitText(l.verifySerials) },
  { group: "Business tools", label: "Staff on attendance", get: (l) => limitText(l.attendanceStaff) },
  { group: "Business tools", label: "Event tickets per month", get: (l) => limitText(l.ticketsPerMonth) },
  { group: "Business tools", label: "Tracked stock items and assets", get: (l) => limitText(l.inventoryItems) },
  { group: "Business tools", label: "Saved barcodes (Code 128, EAN-13, UPC, Code 39, ITF-14)", get: (l) => limitText(l.barcodes) },
  { group: "Business tools", label: "Bulk barcodes from Excel or CSV", get: (l) => (l.barcodeBulkRows === 0 ? yes(false) : `${limitText(l.barcodeBulkRows)} per import`) },
  { group: "Business tools", label: "Queue tickets per month", get: (l) => limitText(l.queueTicketsPerMonth) },
  { group: "Business tools", label: "SMS alerts per month", get: (l) => (l.smsPerMonth === 0 ? "—" : limitText(l.smsPerMonth)) },
  { group: "Business tools", label: "CSV export (orders, reviews, attendance and more)", get: (l) => yes(l.solutionsExport) },
  { group: "Agency", label: "Client accounts", get: (l) => (l.maxClients === 0 ? yes(false) : limitText(l.maxClients)) },
  { group: "Agency", label: "White-label client branding", get: (l) => yes(l.whiteLabel) },
  { group: "Agency", label: "REST API", get: (l) => (l.apiAccess ? `${limitText(l.apiRequestsPerMonth)} req/mo` : yes(false)) },
  { group: "Agency", label: "Priority support", get: (l) => yes(l.prioritySupport) },
];

export function IntervalToggle({ value, onChange }: { value: BillingInterval; onChange: (v: BillingInterval) => void }) {
  const btn = (v: BillingInterval, label: ReactNode) => (
    <button type="button" onClick={() => onChange(v)} aria-pressed={value === v}
      className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${value === v ? "bg-white text-slate-900 shadow" : "text-slate-600 hover:text-slate-900"}`}>{label}</button>
  );
  return (
    <div className="inline-flex rounded-full bg-slate-100 p-1">
      {btn("month", "Monthly")}
      {btn("year", <>Annual <span className="ml-1 rounded-full bg-green-100 px-1.5 text-xs text-green-700">2 months free</span></>)}
    </div>
  );
}

export function PlanCards({ plans, interval, currentId, action }: { plans: Plan[]; interval: BillingInterval; currentId?: string; action: (p: Plan) => ReactNode }) {
  const popular = "business";
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {plans.map((p) => {
        const price = planPrice(p, interval);
        const current = p.id === currentId;
        return (
          <div key={p.id} className={`relative flex flex-col rounded-2xl border bg-white p-5 shadow-sm ${current ? "border-blue-600 ring-1 ring-blue-600" : p.id === popular ? "border-violet-400" : "border-slate-200"}`}>
            {p.id === popular && !current && <span className="absolute -top-3 left-5 rounded-full bg-violet-600 px-2.5 py-0.5 text-xs font-semibold text-white">Most popular</span>}
            {current && <span className="absolute -top-3 left-5 rounded-full bg-blue-600 px-2.5 py-0.5 text-xs font-semibold text-white">Current plan</span>}
            <h3 className="text-lg font-bold">{p.name}</h3>
            <p className="mt-1 min-h-10 text-sm text-slate-500">{p.tagline || p.description}</p>
            <div className="mt-4"><span className="text-3xl font-bold">{price.main}</span> <span className="text-sm text-slate-500">{price.sub}</span></div>
            <ul className="mt-4 flex-1 space-y-1.5 text-sm">{planHighlights(p).map((f) => <li key={f} className="flex gap-2"><span className="text-green-600">✓</span>{f}</li>)}</ul>
            <div className="mt-5">{action(p)}</div>
          </div>
        );
      })}
    </div>
  );
}

export function PlanComparison({ plans }: { plans: Plan[] }) {
  let group = "";
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
      <table className="w-full min-w-[640px] text-sm">
        <thead className="sticky top-0 bg-white"><tr className="border-b"><th className="p-3 text-left font-medium text-slate-500">Compare plans</th>{plans.map((p) => <th key={p.id} className="p-3 text-center font-semibold">{p.name}</th>)}</tr></thead>
        <tbody>
          {ROWS.flatMap((r) => {
            const out = [];
            if (r.group !== group) { group = r.group; out.push(<tr key={`g-${group}`} className="bg-slate-50"><td colSpan={plans.length + 1} className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{group}</td></tr>); }
            out.push(<tr key={r.label} className="border-b border-slate-100"><td className="p-3 text-slate-700">{r.label}</td>{plans.map((p) => <td key={p.id} className="p-3 text-center">{r.get(p.limits)}</td>)}</tr>);
            return out;
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Inline upgrade prompt shown when a feature is locked by the current plan. */
export function UpgradePrompt({ title, children, compact }: { title: string; children?: ReactNode; compact?: boolean }) {
  return (
    <div className={`rounded-xl border border-violet-200 bg-gradient-to-r from-violet-50 to-blue-50 ${compact ? "p-3" : "p-5"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="font-semibold text-violet-900">{title}</p>{children && <div className="mt-0.5 text-sm text-violet-800">{children}</div>}</div>
        <a href="/billing" className="rounded-lg bg-violet-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-violet-700">Upgrade your plan</a>
      </div>
    </div>
  );
}
