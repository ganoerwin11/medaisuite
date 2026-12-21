import { Check, Clock3, MapPin, Phone, X } from "lucide-react";
import { displayDate, formatTime } from "./calendarDate.js";

export const AVAILABILITY_STATUSES = [
  ["available", "Available"],
  ["partial", "Partially available"],
  ["pending", "Pending"],
  ["booked", "Booked"],
  ["unavailable", "Unavailable"],
];

export function AvailabilityBadge({ status, compact = false, children }) {
  return (
    <span className={`availability-badge ${status || "unavailable"}${compact ? " compact" : ""}`}>
      <span className="availability-dot" />
      {children || AVAILABILITY_STATUSES.find(([key]) => key === status)?.[1] || "Unavailable"}
    </span>
  );
}

export function ClinicSelector({ clinics, value, onChange, disabled }) {
  return (
    <label className="calendar-field clinic-select">
      <span>Clinic</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
        {!clinics.length && <option value="">No clinics registered</option>}
        {clinics.map((clinic) => (
          <option key={clinic.id} value={clinic.id}>
            {clinic.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ProviderSelector({ providers, value, onChange, disabled }) {
  return (
    <label className="calendar-field provider-select">
      <span>Doctor</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
        {!providers.length && <option value="">No doctors with accounts</option>}
        {providers.map((provider) => (
          <option key={provider.id} value={provider.id}>
            {provider.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function PendingApprovals({ appointments, canDecide, busyId, onDecide }) {
  return (
    <section className="calendar-panel approval-panel" aria-labelledby="pending-approvals-title">
      <div className="approval-heading">
        <div>
          <p className="calendar-eyebrow">Approvals</p>
          <h2 id="pending-approvals-title">Pending appointment requests</h2>
        </div>
        {!canDecide && <span className="approval-note">Only the assigned doctor can approve or decline.</span>}
      </div>
      {!appointments.length ? (
        <p className="approval-empty">No appointment requests are waiting for a decision.</p>
      ) : (
        <ul className="approval-list">
          {appointments.map((appointment) => (
            <li key={appointment.id} className="approval-row">
              <div>
                <strong>{appointment.patientName || "Unnamed patient"}</strong>
                <span>{appointment.visitType || "General appointment"}</span>
              </div>
              <div>
                <span>
                  {new Date(appointment.startsAt).toLocaleString(undefined, {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                    timeZone: appointment.Clinic?.timezone,
                  })}
                </span>
                <span>{appointment.Provider?.name} · {appointment.Clinic?.name}</span>
                {appointment.contactPhone && <span><Phone aria-hidden="true" /> {appointment.contactPhone}</span>}
              </div>
              {canDecide && (
                <div className="approval-actions">
                  <button
                    type="button"
                    className="calendar-primary-button"
                    disabled={busyId === appointment.id}
                    onClick={() => onDecide(appointment, "confirm")}
                  >
                    <Check aria-hidden="true" /> Confirm
                  </button>
                  <button
                    type="button"
                    className="calendar-secondary-button"
                    disabled={busyId === appointment.id}
                    onClick={() => onDecide(appointment, "decline")}
                  >
                    <X aria-hidden="true" /> Decline
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}


export function ClinicSummary({ clinic }) {
  if (!clinic) return null;
  return (
    <section className="clinic-summary-card" aria-label={`${clinic.name} details`}>
      <div className="clinic-summary-mark">
        <MapPin aria-hidden="true" />
      </div>
      <div>
        <strong>{clinic.name}</strong>
        <span>{clinic.location || "Location has not been configured"}</span>
      </div>
      <div className="clinic-summary-meta">
        {clinic.contact?.phone && (
          <span><Phone aria-hidden="true" /> {clinic.contact.phone}</span>
        )}
        <span><Clock3 aria-hidden="true" /> {clinic.timezone}</span>
      </div>
    </section>
  );
}

export function AppointmentSlot({
  slot,
  timezone,
  selected,
  onSelect,
  showStatus = true,
}) {
  const selectable = slot.status === "available";
  return (
    <button
      type="button"
      className={`appointment-slot ${slot.status}${selected ? " selected" : ""}`}
      disabled={!selectable}
      onClick={() => selectable && onSelect(slot)}
      title={slot.reason || undefined}
    >
      <span className="appointment-slot-time">
        {formatTime(slot.startsAt, timezone)}
      </span>
      {showStatus && <AvailabilityBadge status={slot.status} compact />}
      {selected && <Check className="slot-check" aria-hidden="true" />}
    </button>
  );
}

export function AvailabilityLegend() {
  return (
    <div className="availability-legend" aria-label="Availability status legend">
      {AVAILABILITY_STATUSES.map(([status, label]) => (
        <AvailabilityBadge key={status} status={status} compact>
          {label}
        </AvailabilityBadge>
      ))}
    </div>
  );
}

export function BookingDialog({
  clinic,
  provider,
  date,
  slots,
  selectedSlot,
  submitting,
  error,
  onSelect,
  onClose,
  onSubmit,
}) {
  if (!selectedSlot) return null;
  const selectedKey = selectedSlot.startsAt;
  return (
    <div className="calendar-dialog-backdrop" role="presentation">
      <section
        className="calendar-booking-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="calendar-booking-title"
      >
        <button className="calendar-dialog-close" aria-label="Close booking" onClick={onClose}>
          <X />
        </button>
        <p className="calendar-eyebrow">Reserve appointment</p>
        <h2 id="calendar-booking-title">{clinic?.name}</h2>
        <p className="calendar-booking-date">
          {displayDate(date, { weekday: "long", month: "long" })}
          {provider && <> · with {provider.name}</>}
        </p>

        <div className="booking-times" aria-label="Available appointment times">
          {slots.filter((slot) => slot.status === "available").map((slot) => (
            <button
              type="button"
              key={slot.startsAt}
              className={`booking-time${slot.startsAt === selectedKey ? " selected" : ""}`}
              onClick={() => onSelect(slot)}
            >
              {formatTime(slot.startsAt, clinic?.timezone)}
            </button>
          ))}
        </div>

        <form onSubmit={onSubmit} className="calendar-booking-form">
          <label>
            Patient name
            <input name="patientName" autoComplete="name" required />
          </label>
          <label>
            Contact phone
            <input name="contactPhone" type="tel" autoComplete="tel" required />
          </label>
          <label>
            Visit type
            <input name="visitType" defaultValue="General appointment" required />
          </label>
          <label>
            Notes <span className="optional-label">(optional)</span>
            <textarea name="notes" rows="2" />
          </label>
          {error && <p className="calendar-inline-error" role="alert">{error}</p>}
          <button className="calendar-primary-button" disabled={submitting}>
            {submitting ? "Validating and reserving..." : "Reserve selected time"}
          </button>
        </form>
      </section>
    </div>
  );
}
