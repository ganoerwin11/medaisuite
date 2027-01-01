import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

const AuthContext = createContext(null);
const TOKEN_KEY = "medaiAuthToken";

// Wraps fetch for /api calls: attaches the bearer token and signs the caller out on a 401.
function createApiFetch(token, onUnauthorized) {
  return async function apiFetch(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(path, { ...options, headers });
    if (response.status === 401) {
      onUnauthorized();
    }
    return response;
  };
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState("loading"); // loading | signedIn | signedOut
  const [workspaceChangeTarget, setWorkspaceChangeTarget] = useState(null);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
    setStatus("signedOut");
    setWorkspaceChangeTarget(null);
  }, []);

  const apiFetch = useMemo(() => createApiFetch(token, logout), [token, logout]);
  const completeWorkspaceSwitch = useCallback((workspaceId) => {
    setWorkspaceChangeTarget((target) =>
      target != null && Number(target) === Number(workspaceId) ? null : target,
    );
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadSession() {
      if (!token) {
        setStatus("signedOut");
        return;
      }
      try {
        const response = await fetch("/api/auth/me", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (cancelled) return;
        if (!response.ok) {
          logout();
          return;
        }
        setUser(await response.json());
        setStatus("signedIn");
      } catch (error) {
        if (!cancelled) logout();
      }
    }

    loadSession();
    return () => {
      cancelled = true;
    };
  }, [token, logout]);

  async function completeSignIn(response) {
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(body.message || "Could not sign in.");
    }
    localStorage.setItem(TOKEN_KEY, body.token);
    setToken(body.token);
    setUser(body.user);
    setStatus("signedIn");
    return body.user;
  }

  async function login(email, password) {
    return completeSignIn(
      await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      }),
    );
  }

  async function loginWithGoogle(credential) {
    return completeSignIn(
      await fetch("/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential }),
      }),
    );
  }

  async function registerWorkspace(workspaceName, fullName, email, password) {
    return completeSignIn(
      await fetch("/api/workspaces/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceName, fullName, email, password }),
      }),
    );
  }

  async function switchWorkspace(workspaceId) {
    const targetWorkspaceId = Number(workspaceId);
    setWorkspaceChangeTarget(targetWorkspaceId);
    try {
      const response = await apiFetch("/api/auth/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: targetWorkspaceId }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.message || "Could not switch workspaces.");
      }
      localStorage.setItem(TOKEN_KEY, body.token);
      setToken(body.token);
      setUser(body.user);
      setStatus("signedIn");
      return body.user;
    } catch (error) {
      setWorkspaceChangeTarget((target) =>
        target != null && Number(target) === targetWorkspaceId ? null : target,
      );
      throw error;
    }
  }

  const value = {
    user,
    status,
    isWorkspaceSwitching: workspaceChangeTarget != null,
    login,
    loginWithGoogle,
    registerWorkspace,
    switchWorkspace,
    completeWorkspaceSwitch,
    logout,
    apiFetch,
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }
  return context;
}
