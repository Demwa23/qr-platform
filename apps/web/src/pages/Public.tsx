import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { BillingInterval } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Button, Field, Input, Loading, Select, Textarea, useToast } from "../components/ui";
import { IntervalToggle, PlanCards, PlanComparison } from "../components/Plans";
import { errorMessage } from "../lib/util";
import { SEO, useSeo } from "../lib/seo";

export function useSite() {
  return useQuery({ queryKey: ["site"], queryFn: () => api.site(), staleTime: 5 * 60_000 });
}

export function AnnouncementBar() {
  const site = useSite();
  const a = site.data?.announcement;
  if (!a?.enabled || !a.text) return null;
  const tone = a.tone === "warning" ? "bg-amber-500 text-white" : a.tone === "success" ? "bg-green-600 text-white" : "bg-blue-700 text-white";
  return <div className={`px-4 py-2 text-center text-sm ${tone}`} role="status">{a.text}</div>;
}

const NAV = [["/features", "Features"], ["/use-cases", "Use cases"], ["/pricing", "Pricing"], ["/help", "Help"], ["/contact", "Contact"]];

export function PublicLayout() {
  const s = useSession();
  const site = useSite();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const authed = s.status === "authenticated";
  return (
    <div className="flex min-h-screen flex-col bg-white">
      <AnnouncementBar />
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-6 px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-2 text-lg font-bold"><img src="/favicon.svg" alt="" className="h-8 w-8" />QR Nexus</Link>
          <nav className="hidden flex-1 gap-5 text-sm font-medium text-slate-600 md:flex">{NAV.map(([to, l]) => <NavLink key={to} to={to} className={({ isActive }) => (isActive ? "text-blue-700" : "hover:text-slate-900")}>{l}</NavLink>)}</nav>
          <div className="ml-auto hidden items-center gap-2 md:flex">
            {authed ? <Link to="/dashboard"><Button>Open dashboard</Button></Link> : <><Link to="/login" className="px-3 text-sm font-medium text-slate-700">Sign in</Link><Link to="/register"><Button>Start for Free</Button></Link></>}
          </div>
          <button className="ml-auto rounded-lg p-2 md:hidden" onClick={() => setOpen((o) => !o)} aria-label="Menu" aria-expanded={open}>☰</button>
        </div>
        {open && (
          <nav className="border-t px-4 py-3 md:hidden">
            {NAV.map(([to, l]) => <Link key={to} to={to} className="block py-2 text-sm font-medium">{l}</Link>)}
            <div className="mt-2 flex gap-2">{authed ? <Link to="/dashboard" className="flex-1"><Button className="w-full">Open dashboard</Button></Link> : <><Link to="/login" className="flex-1"><Button variant="secondary" className="w-full">Sign in</Button></Link><Link to="/register" className="flex-1"><Button className="w-full">Start for Free</Button></Link></>}</div>
          </nav>
        )}
      </header>
      <main className="flex-1"><Outlet /></main>
      <footer className="border-t border-slate-200 bg-slate-50">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 text-sm sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
          <div><div className="flex items-center gap-2 font-bold"><img src="/favicon.svg" alt="" className="h-6 w-6" />QR Nexus</div><p className="mt-2 text-slate-500">Dynamic QR codes, product pages and scan analytics for Kenyan businesses. Pay with M-Pesa.</p></div>
          <div><div className="mb-2 font-semibold">Product</div>{[["/features", "Features"], ["/pricing", "Pricing"], ["/use-cases", "Use cases"], ["/register", "Create your first QR code"]].map(([to, l]) => <Link key={to} to={to} className="block py-1 text-slate-600 hover:text-slate-900">{l}</Link>)}</div>
          <div><div className="mb-2 font-semibold">Support</div>{[["/help", "Help centre & FAQ"], ["/contact", "Contact support"], ["/contact?topic=sales", "Contact sales"], ["/report", "Report a QR code"]].map(([to, l]) => <Link key={to} to={to} className="block py-1 text-slate-600 hover:text-slate-900">{l}</Link>)}</div>
          <div><div className="mb-2 font-semibold">Company</div><Link to="/privacy" className="block py-1 text-slate-600 hover:text-slate-900">Privacy & data protection</Link><Link to="/terms" className="block py-1 text-slate-600 hover:text-slate-900">Terms of service</Link>{site.data && <a href={`mailto:${site.data.brand.supportEmail}`} className="block py-1 text-slate-600 hover:text-slate-900">{site.data.brand.supportEmail}</a>}</div>
        </div>
        <div className="border-t py-4 text-center text-xs text-slate-500">© {new Date().getFullYear()} QR Nexus. All rights reserved.</div>
      </footer>
    </div>
  );
}

const Section = ({ children, className = "" }: { children: ReactNode; className?: string }) => <section className={`mx-auto max-w-7xl px-4 sm:px-6 ${className}`}>{children}</section>;
const H2 = ({ children, sub }: { children: ReactNode; sub?: ReactNode }) => <div className="mx-auto mb-10 max-w-2xl text-center"><h2 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">{children}</h2>{sub && <p className="mt-3 text-lg text-slate-600">{sub}</p>}</div>;

const FEATURES = [
  { icon: "✎", title: "Edit after printing", text: "Dynamic codes point to a short link you control. Change the destination any time without reprinting." },
  { icon: "◔", title: "Scan analytics", text: "See scans by day and hour, county and town, device, OS and browser. Bots and link previews are filtered out." },
  { icon: "▣", title: "Product pages", text: "Photos, specs, price, manuals, warranty and where to buy, on a fast mobile page for each product." },
  { icon: "◐", title: "Branded designs", text: "Colours, dot and eye shapes, frames with a call to action, and your logo in the middle. PNG, SVG and PDF." },
  { icon: "☰", title: "Bulk from Excel", text: "Upload a spreadsheet, match the columns, check for errors and duplicates, then download every code as a ZIP." },
  { icon: "⚑", title: "Campaigns", text: "Group codes by promotion, set start and end dates, track scan goals and cost per scan, compare campaigns." },
  { icon: "⌂", title: "Branches & teams", text: "Give each branch manager access to their branch only, while owners see everything. Every action is logged." },
  { icon: "★", title: "White-label for agencies", text: "Run codes for many clients, each with their own logo, colours and reports." },
  { icon: "⚿", title: "API", text: "Create and update codes from your systems with scoped, rate-limited keys." },
];
const TYPES = ["Website link", "Business page", "Product page", "Social media", "PDF / document", "Contact card (vCard)", "Wi-Fi", "Email", "Phone call", "SMS", "Location", "Event", "Text"];

export function Landing() {
  useSeo(SEO["/"]);
  const s = useSession();
  return (
    <>
      <section className="bg-gradient-to-b from-blue-50 via-white to-white">
        <Section className="grid items-center gap-12 py-16 lg:grid-cols-2 lg:py-24">
          <div>
            <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold text-blue-800">Made for Kenyan businesses · Pay with M-Pesa</span>
            <h1 className="mt-5 text-4xl font-extrabold tracking-tight text-slate-900 sm:text-5xl lg:text-6xl">QR codes that <span className="text-blue-600">work for your business</span></h1>
            <p className="mt-5 text-lg text-slate-600">Create branded, trackable QR codes for menus, packaging, posters and products. Change where they point after printing, and see exactly who scans them.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to={s.status === "authenticated" ? "/codes/new" : "/register"}><Button className="px-6 py-3 text-base">Create Your First QR Code</Button></Link>
              <Link to="/pricing"><Button variant="secondary" className="px-6 py-3 text-base">See pricing</Button></Link>
            </div>
            <p className="mt-3 text-sm text-slate-500">Free forever plan · No card needed</p>
          </div>
          <div className="relative mx-auto w-full max-w-md">
            <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl">
              <div className="flex items-center justify-between"><span className="font-semibold">Menu · Westlands</span><span className="rounded-full bg-green-100 px-2 py-0.5 text-xs text-green-700">Active</span></div>
              <img src="/hero-qr.svg" alt="Example QR code with a 'Scan for menu' frame" className="mx-auto my-6 h-48 w-48" />
              <div className="grid grid-cols-3 gap-3 text-center text-sm">
                <div className="rounded-lg bg-slate-50 p-2"><div className="text-xs text-slate-500">Type</div><div className="font-bold">Dynamic</div></div>
                <div className="rounded-lg bg-slate-50 p-2"><div className="text-xs text-slate-500">Editable</div><div className="font-bold">Yes</div></div>
                <div className="rounded-lg bg-slate-50 p-2"><div className="text-xs text-slate-500">Tracked</div><div className="font-bold">Yes</div></div>
              </div>
            </div>
          </div>
        </Section>
      </section>
      <Section className="py-16">
        <H2 sub="One platform for every code your business prints.">Everything you need to run QR codes at scale</H2>
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">{FEATURES.slice(0, 6).map((f) => (
          <div key={f.title} className="rounded-2xl border border-slate-200 p-6"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-100 text-lg text-blue-700">{f.icon}</div><h3 className="mt-4 font-semibold">{f.title}</h3><p className="mt-2 text-sm text-slate-600">{f.text}</p></div>))}
        </div>
        <div className="mt-8 text-center"><Link to="/features" className="font-medium text-blue-600">See all features →</Link></div>
      </Section>
      <section className="bg-slate-50 py-16">
        <Section>
          <H2 sub="Twelve content types, static or dynamic.">A code for everything</H2>
          <div className="flex flex-wrap justify-center gap-3">{TYPES.map((t) => <span key={t} className="rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-medium">{t}</span>)}</div>
        </Section>
      </section>
      <Section className="py-16">
        <H2>How it works</H2>
        <div className="grid gap-6 md:grid-cols-3">{[["1", "Create", "Pick a type, add your link or details, and style it with your colours and logo."], ["2", "Print", "Download PNG, SVG or PDF artwork, ready for menus, labels, banners and flyers."], ["3", "Track & update", "Watch scans come in, and change the destination whenever you need to."]].map(([n, t, d]) => (
          <div key={n} className="text-center"><div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-blue-600 text-lg font-bold text-white">{n}</div><h3 className="mt-4 font-semibold">{t}</h3><p className="mt-2 text-sm text-slate-600">{d}</p></div>))}
        </div>
      </Section>
      <PricingTeaser />
      <CTA />
    </>
  );
}

function CTA() {
  return (
    <section className="bg-blue-700 py-16 text-white">
      <Section className="text-center">
        <h2 className="text-3xl font-bold">Start for free today</h2>
        <p className="mx-auto mt-3 max-w-xl text-blue-100">Create your first QR code in under a minute. Upgrade when you need editable codes, analytics and your own branding.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link to="/register"><Button className="bg-white px-6 py-3 text-base text-blue-700 hover:bg-blue-50">Start for Free</Button></Link>
          <Link to="/contact?topic=sales"><Button variant="secondary" className="border-white/40 bg-transparent px-6 py-3 text-base text-white hover:bg-white/10">Contact Sales</Button></Link>
        </div>
      </Section>
    </section>
  );
}

function PricingTeaser() {
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api.plans() });
  if (!plans.data) return null;
  return (
    <section className="bg-slate-50 py-16">
      <Section>
        <H2 sub="Prices in Kenyan shillings. Pay monthly or yearly by M-Pesa or card.">Simple pricing</H2>
        <PlanCards plans={plans.data.items} interval="month" action={(p) => <PlanAction id={p.id} contactSales={p.contactSales} free={p.priceKes <= 0} />} />
      </Section>
    </section>
  );
}

function PlanAction({ id, contactSales, free }: { id: string; contactSales: boolean; free: boolean }) {
  const s = useSession();
  const authed = s.status === "authenticated";
  if (free) return <Link to={authed ? "/codes/new" : "/register"}><Button variant="secondary" className="w-full">Start for Free</Button></Link>;
  return (
    <div className="space-y-2">
      <Link to={authed ? "/billing" : `/register?next=${encodeURIComponent(`/billing?plan=${id}`)}`}><Button className="w-full">{authed ? "Upgrade Your Plan" : "Get started"}</Button></Link>
      {contactSales && <Link to="/contact?topic=sales" className="block text-center text-sm text-blue-600">Contact Sales</Link>}
    </div>
  );
}

export function Pricing() {
  useSeo(SEO["/pricing"]);
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api.plans() });
  const [interval, setInterval_] = useState<BillingInterval>("month");
  return (
    <Section className="py-16">
      <H2 sub="Start free. Upgrade when you need editable codes, analytics, bulk generation, branches or your own branding.">Plans for every business</H2>
      <div className="mb-8 flex justify-center"><IntervalToggle value={interval} onChange={setInterval_} /></div>
      {!plans.data ? <Loading /> : (
        <>
          <PlanCards plans={plans.data.items} interval={interval} action={(p) => <PlanAction id={p.id} contactSales={p.contactSales} free={p.priceKes <= 0} />} />
          <div className="mt-12"><PlanComparison plans={plans.data.items} /></div>
        </>
      )}
      <div className="mx-auto mt-16 max-w-3xl"><h2 className="mb-6 text-2xl font-bold">Billing questions</h2><Faq items={FAQ.filter((f) => f.cat === "Billing")} /></div>
    </Section>
  );
}

export function Features() {
  useSeo(SEO["/features"]);
  return (
    <>
      <Section className="py-16">
        <H2 sub="From a single menu code to thousands of product labels across branches.">Features</H2>
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">{FEATURES.map((f) => (
          <div key={f.title} className="rounded-2xl border border-slate-200 p-6"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-100 text-lg text-blue-700">{f.icon}</div><h3 className="mt-4 font-semibold">{f.title}</h3><p className="mt-2 text-sm text-slate-600">{f.text}</p></div>))}
        </div>
      </Section>
      <section className="bg-slate-50 py-16">
        <Section className="grid gap-10 lg:grid-cols-2">
          <div><h3 className="text-2xl font-bold">Secure by design</h3><ul className="mt-4 space-y-2 text-slate-600">{["Each organisation's codes, analytics, files and payments are isolated at the database level", "Role-based access for owners, admins, editors, viewers and branch managers", "Destination links checked against a blocklist; abuse reports reviewed", "Payments confirmed directly with Safaricom or Stripe before a plan activates", "Audit log of every important change"].map((x) => <li key={x}>✓ {x}</li>)}</ul></div>
          <div><h3 className="text-2xl font-bold">Respects your customers' privacy</h3><p className="mt-4 text-slate-600">We record approximate location, device and browser for each scan and count unique visitors with a one-way hash. We don't store full IP addresses or sell data. Read our <Link to="/privacy" className="text-blue-600">privacy notice</Link>, written for the Kenya Data Protection Act, 2019.</p></div>
        </Section>
      </section>
      <CTA />
    </>
  );
}

const USE_CASES = [
  { title: "Restaurants & cafés", text: "Menu codes on every table. Update prices and specials without reprinting, and see which branch gets the most scans at lunch.", types: "Website, PDF menu, Wi-Fi" },
  { title: "Retail & supermarkets", text: "Shelf talkers and product labels that open product pages with photos, specs and where to buy.", types: "Product page, Website" },
  { title: "Manufacturers & FMCG", text: "Put a code on every pack. Bulk-generate thousands from your product list in Excel, with manuals and warranty info.", types: "Product page, PDF, Bulk" },
  { title: "Real estate", text: "Signboard codes that open listings and call the agent. Track which locations bring the most interest.", types: "Website, Phone, Location" },
  { title: "Events & churches", text: "Programmes, registration links, M-Pesa paybill details and calendar invites on posters and banners.", types: "Event, Website, Text" },
  { title: "Schools & training", text: "Share timetables, fee structures and forms. Contact cards for staff.", types: "PDF, vCard, Website" },
  { title: "Marketing agencies", text: "Run campaigns for many clients under their own brand, compare campaign results and send reports.", types: "Campaigns, White-label, Reports" },
  { title: "Hotels & hospitality", text: "Wi-Fi codes in rooms, menus at the restaurant, reviews and social links at the front desk.", types: "Wi-Fi, Social, Website" },
];

export function UseCases() {
  useSeo(SEO["/use-cases"]);
  return (
    <>
      <Section className="py-16">
        <H2 sub="How Kenyan businesses use QR Nexus.">Use cases</H2>
        <div className="grid gap-6 md:grid-cols-2">{USE_CASES.map((u) => (
          <div key={u.title} className="rounded-2xl border border-slate-200 p-6"><h3 className="text-lg font-semibold">{u.title}</h3><p className="mt-2 text-slate-600">{u.text}</p><p className="mt-3 text-xs font-medium uppercase tracking-wide text-blue-700">{u.types}</p></div>))}
        </div>
      </Section>
      <CTA />
    </>
  );
}

export function Contact() {
  useSeo(SEO["/contact"]);
  const [params] = useSearchParams();
  const s = useSession();
  const site = useSite();
  const toast = useToast();
  const [topic, setTopic] = useState(params.get("topic") === "sales" ? "sales" : "support");
  const [f, setF] = useState({ name: s.user?.name ?? "", email: s.user?.email ?? "", company: "", phone: "", subject: "", message: "", planInterest: "enterprise" });
  const [sent, setSent] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: async () => {
      if (topic === "sales") { await api.contactSales({ name: f.name, email: f.email, company: f.company || undefined, phone: f.phone || undefined, message: f.message, planInterest: f.planInterest }); return "Thanks! Our sales team will contact you within one business day."; }
      const r = await api.contact({ name: f.name, email: f.email, subject: f.subject, category: "general", body: f.message });
      return `Thanks! Your request #${r.number} has been received. We'll reply by email.`;
    },
    onSuccess: setSent, onError: (e) => toast(errorMessage(e), "error"),
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Section className="grid gap-12 py-16 lg:grid-cols-2">
      <div>
        <h1 className="text-4xl font-bold">Contact us</h1>
        <p className="mt-4 text-lg text-slate-600">Questions about plans, a large rollout, or something not working? We're here to help.</p>
        {site.data && <dl className="mt-8 space-y-3 text-sm">
          <div><dt className="font-semibold">Support</dt><dd><a className="text-blue-600" href={`mailto:${site.data.brand.supportEmail}`}>{site.data.brand.supportEmail}</a></dd></div>
          <div><dt className="font-semibold">Sales</dt><dd><a className="text-blue-600" href={`mailto:${site.data.brand.salesEmail}`}>{site.data.brand.salesEmail}</a></dd></div>
          {site.data.brand.supportPhone && <div><dt className="font-semibold">Phone</dt><dd>{site.data.brand.supportPhone}</dd></div>}
        </dl>}
        {s.status === "authenticated" && <p className="mt-6 text-sm">Signed in? <Link to="/support" className="text-blue-600">Open a support request from your dashboard</Link> to track replies.</p>}
      </div>
      <div className="rounded-2xl border border-slate-200 p-6 shadow-sm">
        {sent ? <div className="py-10 text-center"><div className="text-4xl">✓</div><p className="mt-3 font-medium">{sent}</p></div> : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
            <div className="grid grid-cols-2 gap-2">{[["support", "Support"], ["sales", "Sales"]].map(([v, l]) => <button key={v} type="button" onClick={() => setTopic(v)} className={`rounded-lg border p-2 text-sm font-medium ${topic === v ? "border-blue-600 bg-blue-50 text-blue-800" : "border-slate-200"}`}>{l}</button>)}</div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Your name"><Input required maxLength={120} value={f.name} onChange={set("name")} /></Field>
              <Field label="Email"><Input type="email" required maxLength={200} value={f.email} onChange={set("email")} /></Field>
              {topic === "sales" && <><Field label="Company"><Input maxLength={160} value={f.company} onChange={set("company")} /></Field><Field label="Phone"><Input type="tel" maxLength={40} value={f.phone} onChange={set("phone")} /></Field></>}
            </div>
            {topic === "sales" ? <Field label="Interested in"><Select value={f.planInterest} onChange={set("planInterest")}><option value="business">Business</option><option value="enterprise">Enterprise</option><option value="agency">Agency / white-label</option><option value="api">API integration</option></Select></Field>
              : <Field label="Subject"><Input required minLength={3} maxLength={200} value={f.subject} onChange={set("subject")} /></Field>}
            <Field label="Message"><Textarea required minLength={10} maxLength={5000} rows={5} value={f.message} onChange={set("message")} /></Field>
            <Button type="submit" className="w-full" loading={m.isPending}>{topic === "sales" ? "Contact Sales" : "Send message"}</Button>
            <p className="text-xs text-slate-500">We use these details only to answer you. See our <Link to="/privacy" className="text-blue-600">privacy notice</Link>.</p>
          </form>
        )}
      </div>
    </Section>
  );
}

export const FAQ: { cat: string; q: string; a: string }[] = [
  { cat: "Getting started", q: "What is the difference between static and dynamic codes?", a: "A static code contains the content itself (for example the website address) and can never change. A dynamic code contains a short QR Nexus link that redirects to your content, so you can change the destination after printing and see scan statistics." },
  { cat: "Getting started", q: "How do I create my first code?", a: "Sign in, choose Create, pick a type such as Website or Product page, fill in the details, style it, and save. Then download it as PNG, SVG or PDF." },
  { cat: "Getting started", q: "What size should I print a QR code?", a: "At least 2 × 2 cm for close scanning (packaging, cards) and about one tenth of the scanning distance for posters: a code scanned from 3 m away should be around 30 cm wide. Keep strong contrast and a quiet border." },
  { cat: "Getting started", q: "Will my codes stop working if I cancel?", a: "Static codes keep working forever. Dynamic codes keep redirecting after you move to Free, but those above the Free limit become read-only until you upgrade again. Paused, expired or deleted codes show an unavailable page." },
  { cat: "Billing", q: "How do I pay with M-Pesa?", a: "On the Billing page choose a plan, select M-Pesa and enter your Safaricom number. You'll get a prompt on your phone; enter your PIN. Your plan activates as soon as Safaricom confirms the payment to us." },
  { cat: "Billing", q: "Can I pay yearly?", a: "Yes. Annual billing costs the same as ten months, so you get two months free." },
  { cat: "Billing", q: "What happens when I upgrade or downgrade?", a: "Upgrades apply immediately and you get credit for the unused part of your current plan. Downgrades take effect at the end of the period you've paid for." },
  { cat: "Billing", q: "Do I get a receipt?", a: "Yes. Every confirmed payment creates an invoice you can download as a PDF from the Billing page. Add your KRA PIN in Settings to have it printed on invoices." },
  { cat: "Billing", q: "What if a renewal payment fails?", a: "We send reminders before your renewal date. If payment doesn't come through you have a short grace period with full access, after which the workspace moves to Free. Nothing is deleted." },
  { cat: "Billing", q: "Can I get a refund?", a: "Contact support if something went wrong with a payment. Approved refunds go back to the original M-Pesa number or card, and the invoice shows the refunded amount." },
  { cat: "Analytics", q: "How are unique visitors counted?", a: "We combine the network address and browser into a one-way hash per code per day. The original address is not stored, so we can count repeat visitors without identifying anyone." },
  { cat: "Analytics", q: "Why are some visits missing?", a: "Link previews from WhatsApp, social networks and search crawlers are filtered out as bots so your numbers reflect real people." },
  { cat: "Teams", q: "Can a branch manager see only their branch?", a: "Yes. On the Team page, set a member's access to selected branches. They'll only see codes, products, campaigns and analytics of those branches." },
  { cat: "Security", q: "Is my data safe?", a: "Each organisation's data is isolated at the database level, passwords are hashed, and payments are verified directly with the provider. See our privacy notice for details." },
];

function Faq({ items }: { items: typeof FAQ }) {
  return <div className="divide-y rounded-xl border border-slate-200">{items.map((f) => (
    <details key={f.q} className="group p-4"><summary className="cursor-pointer list-none font-medium marker:hidden">{f.q}<span className="float-right text-slate-400 group-open:rotate-45">+</span></summary><p className="mt-2 text-sm text-slate-600">{f.a}</p></details>))}</div>;
}

const GUIDES = [
  { title: "Create a dynamic menu code", steps: ["Go to Create and choose Website (or PDF / document for a menu file).", "Paste the menu link or upload the PDF and keep Dynamic selected.", "Open Design to add your colours, logo and a 'Scan for menu' frame.", "Save, then download a PDF for printing."] },
  { title: "Set up a product page", steps: ["Open Products and add a product with photos, specs and price.", "Upload manuals or warranty PDFs.", "Click Create QR code on the product.", "Print the code on the packaging."] },
  { title: "Generate codes from Excel", steps: ["Open Bulk generate and upload your .xlsx or .csv file.", "Match your columns to fields like name and url.", "Review invalid and duplicate rows.", "Generate, then download the ZIP when the job finishes."] },
  { title: "Track a campaign", steps: ["Create a campaign with dates and a scan goal.", "File codes under it when creating them, or in bulk from the codes list.", "Open the campaign to see scans, top codes and cost per scan.", "Download a PDF report for your team."] },
];

export function Help() {
  useSeo(SEO["/help"]);
  const s = useSession();
  const [q, setQ] = useState("");
  const items = FAQ.filter((f) => !q || (f.q + f.a).toLowerCase().includes(q.toLowerCase()));
  const cats = [...new Set(items.map((f) => f.cat))];
  return (
    <Section className="py-16">
      <H2 sub="Guides and answers to common questions.">Help centre</H2>
      <div className="mx-auto mb-10 max-w-xl"><Input placeholder="Search help…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search help" /></div>
      {!q && (
        <div className="mb-12 grid gap-6 md:grid-cols-2">{GUIDES.map((g) => (
          <div key={g.title} className="rounded-2xl border border-slate-200 p-6"><h3 className="font-semibold">{g.title}</h3><ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-slate-600">{g.steps.map((x) => <li key={x}>{x}</li>)}</ol></div>))}
        </div>
      )}
      <div className="mx-auto max-w-3xl space-y-8">
        {cats.map((c) => <div key={c}><h3 className="mb-3 text-lg font-semibold">{c}</h3><Faq items={items.filter((f) => f.cat === c)} /></div>)}
        {!items.length && <p className="text-center text-slate-500">No answers match. Try other words, or contact us.</p>}
        <div className="rounded-2xl bg-slate-50 p-6 text-center"><p className="font-medium">Still need help?</p><Link to={s.status === "authenticated" ? "/support" : "/contact"}><Button className="mt-3">Contact support</Button></Link></div>
      </div>
    </Section>
  );
}

export function ReportAbuse() {
  useSeo(SEO["/report"]);
  const [params] = useSearchParams();
  const toast = useToast();
  const [f, setF] = useState({ code: params.get("code") ?? "", category: "phishing", details: "", email: "" });
  const [done, setDone] = useState(false);
  const m = useMutation({ mutationFn: () => api.reportAbuse({ code: f.code.trim(), category: f.category, details: f.details || undefined, email: f.email || undefined }), onSuccess: () => setDone(true), onError: (e) => toast(errorMessage(e), "error") });
  return (
    <Section className="max-w-xl py-16">
      <h1 className="text-3xl font-bold">Report a QR code</h1>
      <p className="mt-3 text-slate-600">If a code made with QR Nexus led you to a scam, phishing page, malware or illegal content, tell us. Our team reviews every report and can disable the code.</p>
      {done ? <div className="mt-8 rounded-xl bg-green-50 p-6 text-center text-green-800">Thank you. We've received your report and will review it.</div> : (
        <form className="mt-8 space-y-4" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
          <Field label="Code or short link" hint="The part after /r/ in the link, or the whole link"><Input required maxLength={300} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
          <Field label="What's wrong?"><Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{[["phishing", "Phishing or fake login page"], ["scam", "Scam or fraud"], ["malware", "Malware or unwanted download"], ["illegal", "Illegal content"], ["spam", "Spam"], ["other", "Something else"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label="Details (optional)"><Textarea rows={4} maxLength={2000} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} /></Field>
          <Field label="Your email (optional)" hint="Only if you'd like us to follow up"><Input type="email" maxLength={200} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Button type="submit" loading={m.isPending}>Send report</Button>
        </form>
      )}
    </Section>
  );
}

export function Privacy() {
  useSeo(SEO["/privacy"]);
  const site = useSite();
  const email = site.data?.brand.supportEmail ?? "support";
  return (
    <Section className="prose max-w-3xl py-16 text-slate-700 [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-slate-900 [&_li]:ml-5 [&_li]:list-disc [&_p]:mt-3">
      <h1 className="text-3xl font-bold text-slate-900">Privacy & data protection</h1>
      <p>This notice explains how QR Nexus handles personal data, in line with the Kenya Data Protection Act, 2019. The operator's registered details and Data Protection Commissioner registration number are to be published here before launch.</p>
      <h2>Account holders</h2>
      <p>We process your name, email, organisation details, billing records and activity logs to provide the service, bill you and keep accounts secure. Payment card details are handled by Stripe; M-Pesa payments by Safaricom. We store the M-Pesa phone number and receipt number for each payment.</p>
      <h2>People who scan codes</h2>
      <p>When someone scans a dynamic code we record the time, approximate country, region and town derived from the network address, device type, operating system, browser, language and referring site. To count unique visitors we store a salted one-way hash of the network address and browser per code per day. We do not store full IP addresses and we do not build profiles of people who scan.</p>
      <h2>Retention</h2>
      <p>Scan records are kept for the analytics period of the organisation's plan, and deleted when the organisation deletes the code or its workspace. Billing records are kept as required by Kenyan tax law.</p>
      <h2>Your rights</h2>
      <ul><li>Access the personal data we hold about you</li><li>Correct or delete it</li><li>Object to processing or ask us to restrict it</li><li>Complain to the Office of the Data Protection Commissioner</li></ul>
      <p>Contact us at {email} to exercise these rights.</p>
      <h2>Security</h2>
      <p>Each organisation's data is isolated at the database level, data is encrypted in transit, passwords are hashed, and access is logged.</p>
    </Section>
  );
}

export function Terms() {
  useSeo(SEO["/terms"]);
  return (
    <Section className="max-w-3xl py-16 text-slate-700 [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-slate-900 [&_p]:mt-3">
      <h1 className="text-3xl font-bold text-slate-900">Terms of service</h1>
      <p>These terms are a summary template and must be reviewed by the operator's legal adviser before launch.</p>
      <h2>Acceptable use</h2>
      <p>You may not use QR Nexus to link to phishing, malware, scams, illegal content or content that infringes others' rights. We may disable codes or suspend accounts that break these rules, and we act on abuse reports.</p>
      <h2>Plans and payments</h2>
      <p>Paid plans are billed monthly or annually in Kenyan shillings in advance. Upgrades take effect immediately with credit for unused time; downgrades and cancellations take effect at the end of the paid period. If a renewal payment fails, paid features continue for a short grace period and the workspace then moves to the Free plan.</p>
      <h2>Your content</h2>
      <p>You keep ownership of your content. You are responsible for the destinations your codes point to and for having the right to use any logos and images you upload.</p>
      <h2>Availability</h2>
      <p>We aim for high availability but the service is provided as is. Static codes work without our servers; dynamic codes depend on them.</p>
    </Section>
  );
}
