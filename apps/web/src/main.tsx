import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiRequestError } from "@qr/shared";
import "./index.css";
import { SessionProvider } from "./lib/session";
import { DialogProvider, Loading, ToastProvider } from "./components/ui";
import { AppLayout, RequireAuth, RequireAdmin, GuestOnly } from "./components/Layout";
import { Login, Register, ForgotPassword, ResetPassword, VerifyEmail, AcceptInvite } from "./pages/Auth";
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Codes = lazy(() => import("./pages/Codes"));
const CreateCode = lazy(() => import("./pages/CreateCode"));
const CodeDetail = lazy(() => import("./pages/CodeDetail"));

const Bulk = lazy(() => import("./pages/Bulk"));
const Analytics = lazy(() => import("./pages/Analytics"));
const Scanner = lazy(() => import("./pages/Scanner"));
const Team = lazy(() => import("./pages/Team"));
const ApiKeys = lazy(() => import("./pages/ApiKeys"));
const Billing = lazy(() => import("./pages/Billing"));
const Settings = lazy(() => import("./pages/Settings"));
const Templates = lazy(() => import("./pages/Templates"));
const Admin = lazy(() => import("./pages/admin/Admin"));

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
                <Route element={<GuestOnly />}>
                  <Route path="/login" element={<Login />} />
                  <Route path="/register" element={<Register />} />
                  <Route path="/forgot-password" element={<ForgotPassword />} />
                </Route>
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/verify-email" element={<VerifyEmail />} />
                <Route path="/accept-invite" element={<AcceptInvite />} />
                <Route element={<RequireAuth />}>
                  <Route element={<AppLayout />}>
                    <Route path="/" element={<Dashboard />} />
                    <Route path="/codes" element={<Codes />} />
                    <Route path="/codes/new" element={<CreateCode />} />
                    <Route path="/codes/:id" element={<CodeDetail />} />
                    <Route path="/templates" element={<Templates />} />
                    <Route path="/bulk" element={<Bulk />} />
                    <Route path="/analytics" element={<Analytics />} />
                    <Route path="/scanner" element={<Scanner />} />
                    <Route path="/team" element={<Team />} />
                    <Route path="/api-keys" element={<ApiKeys />} />
                    <Route path="/billing" element={<Billing />} />
                    <Route path="/settings" element={<Settings />} />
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
