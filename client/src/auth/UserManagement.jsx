import { useEffect, useMemo, useState } from "react";
import { useAuth } from "./AuthContext.jsx";
import { fetchClinics, fetchProviders } from "../calendar/availabilityApi.js";

const ROLES = ["admin", "staff", "doctor", "client"];

export function UserManagement({ onToast }) {
  const { apiFetch, user: currentUser } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ fullName: "", email: "", password: "", role: "staff", providerId: "" });
  const [creating, setCreating] = useState(false);
  const [existingMemberForm, setExistingMemberForm] = useState({ email: "", role: "staff", providerId: "" });
  const [addingExistingMember, setAddingExistingMember] = useState(false);
  const [providers, setProviders] = useState([]);
  const [clinics, setClinics] = useState([]);
  const [doctorForm, setDoctorForm] = useState({ name: "", specialty: "", clinicId: "" });
  const [creatingDoctor, setCreatingDoctor] = useState(false);

  // Maps providerId -> the doctor user already linked to it, so selects can warn
  // before an admin accidentally links the same doctor record to a second account.
  const linkedProviderByUser = useMemo(() => {
    const map = new Map();
    users.forEach((row) => {
      if (row.role === "doctor" && row.providerId != null) map.set(row.providerId, row);
    });
    return map;
  }, [users]);

  async function loadProviders() {
    try {
      setProviders(await fetchProviders(apiFetch));
    } catch {
      setProviders([]);
    }
  }

  useEffect(() => {
    loadProviders();
    fetchClinics(apiFetch)
      .then((items) => {
        setClinics(items);
        setDoctorForm((current) => ({ ...current, clinicId: current.clinicId || String(items[0]?.id || "") }));
      })
      .catch(() => setClinics([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadUsers() {
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch("/api/auth/users");
      const body = await response.json().catch(() => ([]));
      if (!response.ok) {
        throw new Error(body.message || "Could not load staff accounts.");
      }
      setUsers(body);
    } catch (loadError) {
      setError(loadError.message || "Could not load staff accounts.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreate(event) {
    event.preventDefault();
    setCreating(true);
    try {
      const response = await apiFetch("/api/auth/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.message || "Could not create the user.");
      }
      setForm({ fullName: "", email: "", password: "", role: "staff", providerId: "" });
      onToast?.(`${body.fullName} was added to the workspace.`);
      await loadUsers();
    } catch (createError) {
      onToast?.(createError.message || "Could not create the user.");
    } finally {
      setCreating(false);
    }
  }

  async function handleAddExistingMember(event) {
    event.preventDefault();
    setAddingExistingMember(true);
    try {
      const response = await apiFetch("/api/auth/workspace-members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(existingMemberForm),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.message || "Could not add the existing account.");
      }
      setExistingMemberForm({ email: "", role: "staff", providerId: "" });
      onToast?.(`${body.fullName} was added to this workspace.`);
      await loadUsers();
    } catch (addError) {
      onToast?.(addError.message || "Could not add the existing account.");
    } finally {
      setAddingExistingMember(false);
    }
  }

  async function handleCreateDoctor(event) {
    event.preventDefault();
    setCreatingDoctor(true);
    try {
      const response = await apiFetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(doctorForm),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.message || "Could not add the doctor.");
      }
      setDoctorForm((current) => ({ ...current, name: "", specialty: "" }));
      onToast?.(`${body.name} was added as a doctor.`);
      await loadProviders();
    } catch (createError) {
      onToast?.(createError.message || "Could not add the doctor.");
    } finally {
      setCreatingDoctor(false);
    }
  }

  async function updateUser(id, patch) {
    try {
      const response = await apiFetch(`/api/auth/users/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.message || "Could not update the user.");
      }
      await loadUsers();
    } catch (updateError) {
      onToast?.(updateError.message || "Could not update the user.");
    }
  }

  async function deleteUser(row) {
    if (!window.confirm(`Remove ${row.fullName} from this workspace? Their account and access to other workspaces will be kept.`)) return;
    try {
      const response = await apiFetch(`/api/auth/users/${row.id}`, { method: "DELETE" });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.message || "Could not delete the user.");
      }
      setUsers((current) => current.filter((item) => item.id !== row.id));
      onToast?.(`${row.fullName} was removed from this workspace.`);
    } catch (deleteError) {
      onToast?.(deleteError.message || "Could not delete the user.");
    }
  }

  return (
    <div className="content">
      <section className="module-panel glass">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Staff accounts</h2>
            <p className="panel-subtitle">
              Roles are scoped to this workspace. Disabling an account blocks sign-in everywhere; Remove only revokes access here.
              {currentUser?.workspacesEnabled && currentUser.workspace && (
                <>
                  {" · "}
                  Workspace: {currentUser.workspace.name}
                  {" · "}
                  <a href={`/book?workspace=${encodeURIComponent(currentUser.workspace.slug)}`} target="_blank" rel="noreferrer">
                    Public booking link
                  </a>
                </>
              )}
            </p>
          </div>
        </div>

        {loading ? (
          <div
            className="user-management-skeleton"
            role="status"
            aria-label="Loading staff accounts"
            aria-busy="true"
          >
            {Array.from({ length: 5 }, (_, index) => (
              <div className="user-management-skeleton-row" key={index} aria-hidden="true">
                {Array.from({ length: 6 }, (_, cellIndex) => (
                  <span className="skeleton-shimmer" key={cellIndex} />
                ))}
              </div>
            ))}
          </div>
        ) : error ? (
          <p className="login-error" role="alert">
            {error}
          </p>
        ) : (
          <table className="users-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th>Last login</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {users.map((row) => (
                <tr key={row.id}>
                  <td>{row.fullName}</td>
                  <td>{row.email}</td>
                  <td>
                    <select
                      aria-label={`Role for ${row.fullName}`}
                      value={row.role}
                      onChange={(event) => updateUser(row.id, { role: event.target.value })}
                      disabled={row.id === currentUser?.id || row.isWorkspaceOwner}
                    >
                      {ROLES.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </select>
                    {row.role === "doctor" && (
                      <select
                        aria-label={`Doctor record for ${row.fullName}`}
                        value={row.providerId ?? ""}
                        onChange={(event) => updateUser(row.id, { providerId: Number(event.target.value) })}
                      >
                        {row.providerId == null && <option value="">Not linked</option>}
                        {providers.map((provider) => {
                          const linkedTo = linkedProviderByUser.get(provider.id);
                          const linkedElsewhere = linkedTo && linkedTo.id !== row.id;
                          return (
                            <option key={provider.id} value={provider.id}>
                              {provider.name}
                              {linkedElsewhere ? ` (linked to ${linkedTo.fullName})` : ""}
                            </option>
                          );
                        })}
                      </select>
                    )}

                  </td>
                  <td>{row.active ? "Active" : "Disabled"}</td>
                  <td>{row.lastLoginAt ? new Date(row.lastLoginAt).toLocaleString() : "Never"}</td>
                  <td>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => updateUser(row.id, { active: !row.active })}
                      disabled={row.id === currentUser?.id || row.isWorkspaceOwner}
                    >
                      {row.active ? "Disable" : "Enable"}
                    </button>
                    <button
                      type="button"
                      className="text-button remove-button"
                      onClick={() => deleteUser(row)}
                      disabled={row.id === currentUser?.id || row.isWorkspaceOwner}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {currentUser?.workspacesEnabled && (
        <section className="module-panel glass">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Add an existing account</h2>
              <p className="panel-subtitle">
                Add someone who already signs in to another workspace. They keep the same email and password.
              </p>
            </div>
          </div>
          <form className="questionnaire-grid" onSubmit={handleAddExistingMember}>
            <label>
              <span>Account email</span>
              <input
                type="email"
                value={existingMemberForm.email}
                onChange={(event) => setExistingMemberForm((current) => ({ ...current, email: event.target.value }))}
                required
              />
            </label>
            <label>
              <span>Role in this workspace</span>
              <select
                value={existingMemberForm.role}
                onChange={(event) => setExistingMemberForm((current) => ({ ...current, role: event.target.value, providerId: "" }))}
              >
                {ROLES.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </label>
            {existingMemberForm.role === "doctor" && (
              <label>
                <span>Doctor record in this workspace</span>
                <select
                  value={existingMemberForm.providerId}
                  onChange={(event) => setExistingMemberForm((current) => ({ ...current, providerId: event.target.value }))}
                  required
                >
                  <option value="">Choose a doctor</option>
                  {providers.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="questionnaire-actions">
              <button type="submit" className="primary-button" disabled={addingExistingMember}>
                {addingExistingMember ? "Adding…" : "Add to this workspace"}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="module-panel glass">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Doctors</h2>
            <p className="panel-subtitle">
              Doctor records and whether they're linked to a sign-in account. A doctor needs a linked
              account before they can approve appointments or be booked.
            </p>
          </div>
        </div>
        <table className="users-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Specialty</th>
              <th>Clinic</th>
              <th>Linked account</th>
            </tr>
          </thead>
          <tbody>
            {providers.map((provider) => {
              const linkedUser = users.find(
                (row) => row.role === "doctor" && row.providerId === provider.id,
              );
              return (
                <tr key={provider.id}>
                  <td>{provider.name}</td>
                  <td>{provider.specialty || "—"}</td>
                  <td>{provider.Clinic?.name || "—"}</td>
                  <td>
                    {linkedUser ? (
                      <span className="doctor-link-status linked">
                        {linkedUser.fullName} ({linkedUser.email})
                      </span>
                    ) : (
                      <span className="doctor-link-status unlinked">Not linked</span>
                    )}
                  </td>
                </tr>
              );
            })}
            {!providers.length && (
              <tr>
                <td colSpan={4}>No doctor records yet. Add one below.</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section className="module-panel glass">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Add a staff account</h2>
            <p className="panel-subtitle">New accounts can sign in immediately</p>
          </div>
        </div>
        <form className="questionnaire-grid" onSubmit={handleCreate}>
          <label>
            <span>Full name</span>
            <input
              type="text"
              value={form.fullName}
              onChange={(event) => setForm((current) => ({ ...current, fullName: event.target.value }))}
              required
            />
          </label>
          <label>
            <span>Email</span>
            <input
              type="email"
              value={form.email}
              onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))}
              required
            />
          </label>
          <label>
            <span>Temporary password</span>
            <input
              type="password"
              value={form.password}
              onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))}
              minLength={8}
              required
            />
          </label>
          <label>
            <span>Role</span>
            <select
              value={form.role}
              onChange={(event) => setForm((current) => ({ ...current, role: event.target.value }))}
            >
              {ROLES.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
          </label>
          {form.role === "doctor" && (
            <label>
              <span>Doctor record</span>
              <select
                value={form.providerId}
                onChange={(event) => setForm((current) => ({ ...current, providerId: event.target.value }))}
                required
              >
                <option value="">Choose a doctor</option>
                {providers.map((provider) => {
                  const linkedTo = linkedProviderByUser.get(provider.id);
                  return (
                    <option key={provider.id} value={provider.id}>
                      {provider.name}
                      {linkedTo ? ` (linked to ${linkedTo.fullName})` : ""}
                    </option>
                  );
                })}
              </select>
            </label>
          )}
          <div className="questionnaire-actions">
            <button type="submit" className="primary-button" disabled={creating}>
              {creating ? "Adding…" : "Add staff account"}
            </button>
          </div>
        </form>
      </section>

      <section className="module-panel glass">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Add a doctor</h2>
            <p className="panel-subtitle">
              Doctors receive booking requests and approve or decline them. Link a doctor account to this record.
            </p>
          </div>
        </div>
        <form className="questionnaire-grid" onSubmit={handleCreateDoctor}>
          <label>
            <span>Doctor name</span>
            <input
              type="text"
              value={doctorForm.name}
              onChange={(event) => setDoctorForm((current) => ({ ...current, name: event.target.value }))}
              required
            />
          </label>
          <label>
            <span>Specialty</span>
            <input
              type="text"
              value={doctorForm.specialty}
              onChange={(event) => setDoctorForm((current) => ({ ...current, specialty: event.target.value }))}
            />
          </label>
          <label>
            <span>Clinic</span>
            <select
              value={doctorForm.clinicId}
              onChange={(event) => setDoctorForm((current) => ({ ...current, clinicId: event.target.value }))}
              required
            >
              {!clinics.length && <option value="">No clinics registered</option>}
              {clinics.map((clinic) => (
                <option key={clinic.id} value={clinic.id}>
                  {clinic.name}
                </option>
              ))}
            </select>
          </label>
          <div className="questionnaire-actions">
            <button type="submit" className="primary-button" disabled={creatingDoctor || !clinics.length}>
              {creatingDoctor ? "Adding…" : "Add doctor"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

export default UserManagement;
