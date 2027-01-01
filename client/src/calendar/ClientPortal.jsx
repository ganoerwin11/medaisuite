import React, { useCallback, useEffect, useState } from "react";
import { useAuth } from "../auth/AuthContext.jsx";
import { WorkspaceLoadingSkeleton } from "../auth/WorkspaceLoadingSkeleton.jsx";
import { WorkspaceSwitcher } from "../auth/WorkspaceSwitcher.jsx";
import { PublicBookingPage } from "./PublicBookingPage.jsx";
import { fetchClientAppointments, submitClientBooking } from "./availabilityApi.js";
import "./availability-calendar.css";

function formatAppointmentTime(appointment) {
  const timezone = appointment.Clinic?.timezone;
  return new Date(appointment.startsAt).toLocaleString(undefined, {
    timeZone: timezone || undefined,
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function ClientPortal({ isWorkspaceSwitching }) {
  const { apiFetch, user, logout, completeWorkspaceSwitch } = useAuth();
  const workspaceId = user?.workspace?.id;
  const [appointments, setAppointments] = useState([]);
  const [loadError, setLoadError] = useState("");

  const loadAppointments = useCallback(async () => {
    try {
      setAppointments(await fetchClientAppointments(apiFetch));
      setLoadError("");
    } catch (error) {
      setLoadError(error.message);
    } finally {
      completeWorkspaceSwitch(workspaceId);
    }
  }, [apiFetch, completeWorkspaceSwitch, workspaceId]);

  useEffect(() => {
    loadAppointments();
  }, [loadAppointments]);

  async function bookAsClient(clinicId, payload) {
    const body = await submitClientBooking(apiFetch, clinicId, payload);
    loadAppointments();
    return body;
  }

  return (
    <div className="client-portal">
      <header className="client-portal-header">
        <div>
          <strong>{user?.fullName || "My appointments"}</strong>
          <span className="public-booking-muted"> {user?.email}</span>
        </div>
        <WorkspaceSwitcher className="client-workspace-switcher" />
        <button type="button" className="calendar-secondary-button" onClick={logout}>
          Sign out
        </button>
      </header>

      <section className="calendar-panel client-portal-list">
        <h2>My appointments</h2>
        {loadError && <p className="calendar-inline-error" role="alert">{loadError}</p>}
        {appointments.length ? (
          <ul>
            {appointments.map((appointment) => (
              <li key={appointment.id}>
                <span>{formatAppointmentTime(appointment)}</span>
                <span className="public-booking-muted">
                  {appointment.Provider?.name || "Doctor"} · {appointment.Clinic?.name || "Clinic"}
                </span>
                <strong>{appointment.status}</strong>
              </li>
            ))}
          </ul>
        ) : (
          <p className="public-booking-muted">You have no appointments yet.</p>
        )}
      </section>

      <PublicBookingPage
        submitBooking={bookAsClient}
        embedded
        workspaceSlug={user?.workspace?.slug}
      />
      {isWorkspaceSwitching && (
        <WorkspaceLoadingSkeleton variant="client" />
      )}
    </div>
  );
}

export default ClientPortal;
