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
  const { login, loginWithGoogle, registerWorkspace } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [fullName, setFullName] = useState("");
  const [workspacesEnabled, setWorkspacesEnabled] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [googleClientId, setGoogleClientId] = useState(null);
  const googleButtonRef = useRef(null);

  useEffect(() => {
    fetch("/api/auth/config")
      .then((response) => response.json())
      .then((body) => setWorkspacesEnabled(body.workspacesEnabled === true))
      .catch(() => setWorkspacesEnabled(false));
  }, []);

  useEffect(() => {
    fetch("/api/auth/google-config")
      .then((response) => response.json())
      .then((body) => setGoogleClientId(body.clientId || null))
      .catch(() => setGoogleClientId(null));
  }, []);

  useEffect(() => {
    if (!googleClientId || registering) return undefined;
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
  }, [googleClientId, loginWithGoogle, registering]);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      if (registering) {
        await registerWorkspace(workspaceName.trim(), fullName.trim(), email.trim(), password);
      } else {
        await login(email.trim(), password);
      }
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
        <p className="login-subtitle">
          {registering ? "Create a workspace and its administrator account" : "Sign in to the clinic staff dashboard"}
        </p>

        {!registering && googleClientId && (
          <>
            <div ref={googleButtonRef} className="login-google" />
            <div className="login-divider">or sign in with email</div>
          </>
        )}

        {registering && (
          <>
            <label>
              <span>Workspace name</span>
              <input
                type="text"
                autoComplete="organization"
                value={workspaceName}
                onChange={(event) => setWorkspaceName(event.target.value)}
                maxLength={120}
                required
              />
            </label>
            <label>
              <span>Your name</span>
              <input
                type="text"
                autoComplete="name"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                maxLength={120}
                required
              />
            </label>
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
            autoComplete={registering ? "new-password" : "current-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            minLength={registering ? 8 : undefined}
            required
          />
        </label>

        {error && (
          <p className="login-error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="primary-button" disabled={submitting}>
          {submitting ? (registering ? "Creating workspace…" : "Signing in…") : (registering ? "Create workspace" : "Sign in")}
        </button>

        {workspacesEnabled && (
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setRegistering((current) => !current);
              setError("");
            }}
          >
            {registering ? "Already have an account? Sign in" : "Create a workspace"}
          </button>
        )}

        <div className="login-note">
          <ShieldCheck />
          <span>
            {registering
              ? "You will be the workspace administrator and can add members after signing in."
              : "Access is limited to authorized clinic staff."}
          </span>
        </div>
      </form>
    </div>
  );
}

export default Login;
