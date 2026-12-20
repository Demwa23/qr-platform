import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiRequestError } from "@qr/shared";
import "./index.css";
import { SessionProvider } from "./lib/session";
import { DialogProvider, Loading, ToastProvider } from "./components/ui";
import { AppLayout, RequireAuth, RequireAdmin, GuestOnly, HomeGate } from "./components/Layout";
import { PublicLayout, Landing, Pricing, Features, UseCases, Contact, Help, ReportAbuse, Privacy, Terms } from "./pages/Public";
import { Login, Register, ForgotPassword, ResetPassword, VerifyEmail, AcceptInvite } from "./pages/Auth";
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Codes = lazy(() => import("./pages/Codes"));
const CreateCode = lazy(() => import("./pages/CreateCode"));
const CodeDetail = lazy(() => import("./pages/CodeDetail"));
const PollPresent = lazy(() => import("./pages/PollPresent"));
const Payments = lazy(() => import("./pages/Payments"));
const KitchenScreen = lazy(() => import("./features/menu"));
const KioskScreen = lazy(() => import("./features/attendance"));
const QueueDisplay = lazy(() => import("./features/queue"));
const GateScreen = lazy(() => import("./features/tickets"));

const Bulk = lazy(() => import("./pages/Bulk"));
const Analytics = lazy(() => import("./pages/Analytics"));
const Scanner = lazy(() => import("./pages/Scanner"));
const Barcodes = lazy(() => import("./pages/Barcodes"));
const Team = lazy(() => import("./pages/Team"));
const ApiKeys = lazy(() => import("./pages/ApiKeys"));
const Billing = lazy(() => import("./pages/Billing"));
const Settings = lazy(() => import("./pages/Settings"));
const Templates = lazy(() => import("./pages/Templates"));
const Admin = lazy(() => import("./pages/admin/Admin"));
const ProductList = lazy(() => import("./pages/Products").then((m) => ({ default: m.ProductList })));
const ProductEditor = lazy(() => import("./pages/Products").then((m) => ({ default: m.ProductEditor })));
const CampaignList = lazy(() => import("./pages/Campaigns").then((m) => ({ default: m.CampaignList })));
const CampaignDetail = lazy(() => import("./pages/Campaigns").then((m) => ({ default: m.CampaignDetail })));
const Branches = lazy(() => import("./pages/Structure").then((m) => ({ default: m.Branches })));
const Clients = lazy(() => import("./pages/Structure").then((m) => ({ default: m.Clients })));
const SupportList = lazy(() => import("./pages/Support").then((m) => ({ default: m.SupportList })));
const SupportDetail = lazy(() => import("./pages/Support").then((m) => ({ default: m.SupportDetail })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, err) => !(err instanceof ApiRequestError && err.status < 500) && count < 2,
      refetchOnWindowFocus: false,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider><DialogProvider>
        <SessionProvider>
          <BrowserRouter>
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route element={<PublicLayout />}>
                  <Route path="/" element={<HomeGate><Landing /></HomeGate>} />
                  <Route path="/pricing" element={<Pricing />} />
                  <Route path="/features" element={<Features />} />
                  <Route path="/use-cases" element={<UseCases />} />
                  <Route path="/contact" element={<Contact />} />
                  <Route path="/help" element={<Help />} />
                  <Route path="/report" element={<ReportAbuse />} />
                  <Route path="/privacy" element={<Privacy />} />
                  <Route path="/terms" element={<Terms />} />
                </Route>
                <Route element={<GuestOnly />}>
                  <Route path="/login" element={<Login />} />
                  <Route path="/register" element={<Register />} />
                  <Route path="/forgot-password" element={<ForgotPassword />} />
                </Route>
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/verify-email" element={<VerifyEmail />} />
                <Route path="/accept-invite" element={<AcceptInvite />} />
                <Route element={<RequireAuth />}>
                  <Route path="/codes/:id/present" element={<PollPresent />} />
                  <Route path="/codes/:id/kitchen" element={<KitchenScreen />} />
                  <Route path="/codes/:id/kiosk" element={<KioskScreen />} />
                  <Route path="/codes/:id/display" element={<QueueDisplay />} />
                  <Route path="/codes/:id/gate" element={<GateScreen />} />
                  <Route element={<AppLayout />}>
                    <Route path="/dashboard" element={<Dashboard />} />
                    <Route path="/codes" element={<Codes />} />
                    <Route path="/codes/new" element={<CreateCode />} />
                    <Route path="/codes/:id" element={<CodeDetail />} />
                    <Route path="/payments" element={<Payments />} />
                    <Route path="/templates" element={<Templates />} />
                    <Route path="/bulk" element={<Bulk />} />
                    <Route path="/analytics" element={<Analytics />} />
                    <Route path="/scanner" element={<Scanner />} />
                    <Route path="/barcodes" element={<Barcodes />} />
                    <Route path="/team" element={<Team />} />
                    <Route path="/api-keys" element={<ApiKeys />} />
                    <Route path="/billing" element={<Billing />} />
                    <Route path="/settings" element={<Settings />} />
                    <Route path="/products" element={<ProductList />} />
                    <Route path="/products/:id" element={<ProductEditor />} />
                    <Route path="/campaigns" element={<CampaignList />} />
                    <Route path="/campaigns/:id" element={<CampaignDetail />} />
                    <Route path="/branches" element={<Branches />} />
                    <Route path="/clients" element={<Clients />} />
                    <Route path="/support" element={<SupportList />} />
                    <Route path="/support/:id" element={<SupportDetail />} />
                    <Route element={<RequireAdmin />}>
                      <Route path="/admin/*" element={<Admin />} />
                    </Route>
                  </Route>
                </Route>
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </SessionProvider>
      </DialogProvider></ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
