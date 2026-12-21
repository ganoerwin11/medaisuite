import { useEffect, useRef, useState } from "react";
import { Activity, ShieldCheck } from "lucide-react";
import { useAuth } from "./AuthContext.jsx";

const GOOGLE_SCRIPT_URL = "https://accounts.google.com/gsi/client";

function loadGoogleScript() {
  if (window.google?.accounts?.id) return Promise.resolve();
  const existing = document.querySelector(`script[src="${GOOGLE_SCRIPT_URL}"]`);
  return new Promise((resolve, reject) => {
    const script = existing || document.createElement("script");
    if (!existing) {
      script.src = GOOGLE_SCRIPT_URL;
      script.async = true;
      document.head.appendChild(script);
    }
    script.addEventListener("load", resolve);
    script.addEventListener("error", () => reject(new Error("Could not load Google sign-in.")));
  });
}

export function Login() {
  const { login, loginWithGoogle } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [googleClientId, setGoogleClientId] = useState(null);
  const googleButtonRef = useRef(null);

  useEffect(() => {
    fetch("/api/auth/google-config")
      .then((response) => response.json())
      .then((body) => setGoogleClientId(body.clientId || null))
      .catch(() => setGoogleClientId(null));
  }, []);

  useEffect(() => {
    if (!googleClientId) return undefined;
    let cancelled = false;
    loadGoogleScript()
      .then(() => {
        if (cancelled || !googleButtonRef.current) return;
        window.google.accounts.id.initialize({
          client_id: googleClientId,
          callback: async ({ credential }) => {
            setError("");
            setSubmitting(true);
            try {
              await loginWithGoogle(credential);
            } catch (googleError) {
              setError(googleError.message || "Could not sign in with Google.");
            } finally {
              setSubmitting(false);
            }
          },
        });
        window.google.accounts.id.renderButton(googleButtonRef.current, {
          theme: "outline",
          size: "large",
          text: "signin_with",
          width: 300,
        });
      })
      .catch((scriptError) => {
        if (!cancelled) setError(scriptError.message);
      });
    return () => {
      cancelled = true;
    };
  }, [googleClientId, loginWithGoogle]);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await login(email.trim(), password);
    } catch (submitError) {
      setError(submitError.message || "Could not sign in.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-screen">
      <form className="login-card glass" onSubmit={handleSubmit}>
        <span className="brand-mark" aria-hidden="true">
          <Activity />
        </span>
        <h1>MedAI Suite</h1>
        <p className="login-subtitle">Sign in to the clinic staff dashboard</p>

        {googleClientId && (
          <>
            <div ref={googleButtonRef} className="login-google" />
            <div className="login-divider">or sign in with email</div>
          </>
        )}

        <label>
          <span>Email</span>
          <input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </label>
        <label>
          <span>Password</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </label>

        {error && (
          <p className="login-error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="primary-button" disabled={submitting}>
          {submitting ? "Signing in…" : "Sign in"}
        </button>

        <div className="login-note">
          <ShieldCheck />
          <span>Access is limited to authorized clinic staff.</span>
        </div>
      </form>
    </div>
  );
}

export default Login;
