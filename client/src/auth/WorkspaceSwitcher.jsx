import { useState } from "react";
import { useAuth } from "./AuthContext.jsx";

export function WorkspaceSwitcher({ className = "" }) {
  const { user, switchWorkspace } = useAuth();
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState("");
  const workspaces = user?.workspaces || [];

  if (workspaces.length < 2) return null;

  async function handleChange(event) {
    setSwitching(true);
    setError("");
    try {
      await switchWorkspace(event.target.value);
    } catch (switchError) {
      setError(switchError.message || "Could not switch workspaces.");
    } finally {
      setSwitching(false);
    }
  }

  return (
    <div className={`workspace-switcher ${className}`.trim()}>
      <label>
        <span>Workspace</span>
        <select
          aria-label="Switch workspace"
          value={user.workspace?.id || ""}
          onChange={handleChange}
          disabled={switching}
        >
          {workspaces.map((workspace) => (
            <option key={workspace.id} value={workspace.id}>
              {workspace.name} · {workspace.role}
            </option>
          ))}
        </select>
      </label>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
