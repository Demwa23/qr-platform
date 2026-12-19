import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, useSession } from "../lib/session";
import { Button, Field, Input, Loading } from "../components/ui";
import { errorMessage } from "../lib/util";

function Shell({ title, subtitle, children, footer }: { title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-blue-50 to-slate-100 px-4 py-10">
      <div className="w-full max-w-md">
        <Link to="/" className="mb-6 flex items-center justify-center gap-2 text-xl font-bold"><img src="/favicon.svg" alt="" className="h-8 w-8" /> QR Platform</Link>
        <div className="rounded-2xl bg-white p-6 shadow-lg sm:p-8">
          <h1 className="text-xl font-bold">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
        {footer && <div className="mt-4 text-center text-sm text-slate-600">{footer}</div>}
      </div>
    </div>
  );
}

function FormError({ error }: { error: string | null }) {
  return error ? <div role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div> : null;
}

export function Login() {
  const s = useSession();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await s.signIn(email, password);
      const next = params.get("next");
      nav(next && next.startsWith("/") && !next.startsWith("//") ? next : "/", { replace: true });
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Shell title="Sign in" footer={<>New here? <Link className="font-medium text-blue-600" to={`/register${params.get("next") ? `?next=${encodeURIComponent(params.get("next")!)}` : ""}`}>Create an account</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        <FormError error={error} />
        <Field label="Email"><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Button type="submit" className="w-full" loading={busy}>Sign in</Button>
        <div className="text-center text-sm"><Link className="text-blue-600" to="/forgot-password">Forgot password?</Link></div>
      </form>
    </Shell>
  );
}

export function Register() {
  const s = useSession();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [f, setF] = useState({ name: "", email: "", password: "", orgName: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await s.signUp({ ...f, orgName: f.orgName || undefined });
      const next = params.get("next");
      nav(next && next.startsWith("/") && !next.startsWith("//") ? next : "/", { replace: true });
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Shell title="Create your account" subtitle="Free plan: unlimited scans on static codes and 3 dynamic codes." footer={<>Already have an account? <Link className="font-medium text-blue-600" to="/login">Sign in</Link></>}>
      <form onSubmit={submit} className="space-y-4">
        <FormError error={error} />
        <Field label="Your name"><Input required autoComplete="name" value={f.name} onChange={set("name")} maxLength={100} /></Field>
        <Field label="Email"><Input type="email" required autoComplete="email" value={f.email} onChange={set("email")} /></Field>
        <Field label="Password" hint="At least 10 characters, with letters and numbers."><Input type="password" required autoComplete="new-password" minLength={10} value={f.password} onChange={set("password")} /></Field>
        <Field label="Business or workspace name (optional)"><Input value={f.orgName} onChange={set("orgName")} maxLength={100} /></Field>
        <Button type="submit" className="w-full" loading={busy}>Create account</Button>
      </form>
    </Shell>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Shell title="Reset your password" footer={<Link className="text-blue-600" to="/login">Back to sign in</Link>}>
      {done ? <p className="text-sm text-slate-700">If an account exists for <b>{email}</b>, we've emailed a link to reset the password. It expires in one hour.</p> : (
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try { await api.forgotPassword(email); setDone(true); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
        }}>
          <FormError error={error} />
          <Field label="Email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Button type="submit" className="w-full" loading={busy}>Send reset link</Button>
        </form>
      )}
    </Shell>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const token = params.get("token") ?? "";
  return (
    <Shell title="Choose a new password">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try { await api.resetPassword(token, password); nav("/login?reset=1", { replace: true }); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
      }}>
        <FormError error={error} />
        <Field label="New password" hint="At least 10 characters, with letters and numbers."><Input type="password" minLength={10} required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Button type="submit" className="w-full" loading={busy} disabled={!token}>Update password</Button>
      </form>
    </Shell>
  );
}

export function VerifyEmail() {
  const [params] = useSearchParams();
  const s = useSession();
  const [state, setState] = useState<"working" | "ok" | "error">("working");
  const [error, setError] = useState("");
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    api.verifyEmail(params.get("token") ?? "")
      .then(async () => { setState("ok"); if (s.status === "authenticated") await s.reload(); })
      .catch((e) => { setState("error"); setError(errorMessage(e)); });
  }, [params, s]);
  return (
    <Shell title="Email verification">
      {state === "working" && <Loading label="Verifying…" />}
      {state === "ok" && <p className="text-sm">Your email is verified. <Link className="text-blue-600" to="/">Continue to your dashboard</Link></p>}
      {state === "error" && <p className="text-sm text-red-700">{error}</p>}
    </Shell>
  );
}

export function AcceptInvite() {
  const [params] = useSearchParams();
  const s = useSession();
  const nav = useNavigate();
  const token = params.get("token") ?? "";
  const [info, setInfo] = useState<{ email: string; role: string; orgName: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.lookupInvitation(token).then(setInfo).catch((e) => setError(errorMessage(e))); }, [token]);
  const next = `/accept-invite?token=${encodeURIComponent(token)}`;
  return (
    <Shell title="Join a workspace">
      {error && <FormError error={error} />}
      {!info && !error && <Loading />}
      {info && (
        <div className="space-y-4 text-sm">
          <p>You've been invited to join <b>{info.orgName}</b> as <b>{info.role}</b>.</p>
          {s.status === "authenticated" ? (
            s.user?.email.toLowerCase() === info.email.toLowerCase() ? (
              <Button className="w-full" loading={busy} onClick={async () => {
                setBusy(true);
                try { const r = await api.acceptInvitation(token); await s.reload(); s.setOrg(r.orgId); nav("/"); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
              }}>Accept invitation</Button>
            ) : (
              <p className="rounded-lg bg-amber-50 p-3 text-amber-900">This invitation is for {info.email}, but you're signed in as {s.user?.email}. <button className="underline" onClick={() => s.signOut()}>Sign out</button> and sign in with the invited email.</p>
            )
          ) : (
            <div className="flex gap-2">
              <Link to={`/login?next=${encodeURIComponent(next)}`} className="flex-1"><Button className="w-full" variant="secondary">Sign in</Button></Link>
              <Link to={`/register?next=${encodeURIComponent(next)}`} className="flex-1"><Button className="w-full">Create account</Button></Link>
            </div>
          )}
        </div>
      )}
    </Shell>
  );
}
