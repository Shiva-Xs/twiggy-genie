import { type FormEvent, useState } from "react";
import { Link, useLocation } from "react-router";
import { api } from "./api.ts";
import { VegMark } from "./marks.tsx";
import { emptyProfile, Field, ProfileFields } from "./profile.tsx";

export function Welcome({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const { pathname } = useLocation();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
      await onSignedIn();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const problem = error && (
    <p className="note" role="alert">
      {error}
    </p>
  );
  return (
    <main className="welcome">
      <div className="words">
        {pathname === "/signup" ? (
          <SignUp busy={busy} problem={problem} run={run} />
        ) : pathname === "/login" ? (
          <LogIn busy={busy} problem={problem} run={run} />
        ) : (
          <>
            <h1>Say what you feel like eating.</h1>
            <p className="lead">Genie finds it nearby, minds your allergies, and orders when you say yes.</p>
            <div className="actions">
              <button type="button" className="primary big" disabled={busy} onClick={() => void run(api.guest)}>
                Try it as a guest
              </button>
              <Link className="secondary big" to="/signup">
                Create an account
              </Link>
            </div>
            {problem}
          </>
        )}
      </div>
      <div className="leaf show" aria-hidden="true">
        <p className="you">Something spicy under ₹300 in 30 minutes, no peanuts</p>
        <div className="bill">
          <span className="stamp stamp-ordered">Ordered</span>
          <h2>Sweet Corner 85</h2>
          <ul className="lines">
            <li>
              <VegMark type="veg" />
              <span className="dish">1 × Mysore Masala Dosa</span>
              <span className="amount">₹272</span>
            </li>
          </ul>
          <p className="total">
            <span>Total</span>
            <span>₹272</span>
          </p>
          <p className="fine">About 20 minutes to Bengaluru city centre. Checked for veg, no peanut.</p>
        </div>
      </div>
    </main>
  );
}

type FormProps = { busy: boolean; problem: React.ReactNode; run: (work: () => Promise<unknown>) => Promise<void> };

function SignUp({ busy, problem, run }: FormProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profile, setProfile] = useState(emptyProfile);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => api.signup({ email, password, profile }));
  };
  return (
    <form className="stack" onSubmit={submit}>
      <h1>Create an account</h1>
      <div className="pair">
        <Field label="Email">
          <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password, 8 characters or more">
          <input
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
      </div>
      <ProfileFields value={profile} onChange={setProfile} />
      {problem}
      <button className="primary big" disabled={busy}>
        Create account
      </button>
      <p className="fine">
        Have one already? <Link to="/login">Log in</Link>
      </p>
    </form>
  );
}

function LogIn({ busy, problem, run }: FormProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => api.login({ email, password }));
  };
  return (
    <form className="stack narrow" onSubmit={submit}>
      <h1>Log in</h1>
      <Field label="Email">
        <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label="Password">
        <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      {problem}
      <button className="primary big" disabled={busy}>
        Log in
      </button>
      <p className="fine">
        New here? <Link to="/signup">Create an account</Link>
      </p>
    </form>
  );
}
