import { useEffect, useState } from "react";
import { CalendarDays, Clock3, Pencil, Save, Trash2 } from "lucide-react";
import { useAuth } from "../auth/AuthContext.jsx";
import {
  createCalendarEvent,
  createClosure,
  deleteCalendarEvent,
  deleteClosure,
  fetchCalendarEntries,
  fetchClinicSchedules,
  fetchClinics,
  fetchProviderSchedule,
  fetchProviders,
  saveClinicSchedules,
  saveProviderSchedule,
  updateCalendarEvent,
  updateClosure,
} from "./availabilityApi.js";
import { addDays, toDateKey } from "./calendarDate.js";
import { ClinicSelector, ProviderSelector } from "./AvailabilityCalendarParts.jsx";
import "./manage-calendar.css";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const EMPTY_ENTRY = {
  kind: "closure",
  id: null,
  date: "",
  title: "",
  reason: "",
  notes: "",
  startTime: "",
  endTime: "",
  providerId: "",
};

// Fills all seven weekdays so every row can be edited, even days with no saved hours.
function buildClinicWeek(schedules) {
  return DAY_NAMES.map((_, dayOfWeek) => {
    const row = schedules.find((item) => item.dayOfWeek === dayOfWeek);
    return {
      dayOfWeek,
      isOpen: Boolean(row?.isOpen),
      openingTime: row?.openingTime || "08:00",
      closingTime: row?.closingTime || "17:00",
      breakStart: row?.breakStart || "",
      breakEnd: row?.breakEnd || "",
      appointmentDuration: row?.appointmentDuration ?? "",
    };
  });
}

function buildDoctorWeek(days) {
  return DAY_NAMES.map((_, dayOfWeek) => {
    const row = days.find((item) => item.dayOfWeek === dayOfWeek);
    return {
      dayOfWeek,
      scheduled: Boolean(row),
      startTime: row?.startTime || "08:00",
      endTime: row?.endTime || "17:00",
    };
  });
}

function updateRow(rows, dayOfWeek, changes) {
  return rows.map((row) => (row.dayOfWeek === dayOfWeek ? { ...row, ...changes } : row));
}

function timeRange(startTime, endTime) {
  return startTime && endTime ? `${startTime} to ${endTime}` : "Full day";
}

export function ManageCalendar({ onToast }) {
  const { apiFetch, user } = useAuth();
  const isAdmin = user?.role === "admin";
  const canEditClinicHours = user?.role === "admin" || user?.role === "staff";
  const ownProviderId = user?.role === "doctor" ? user.providerId : null;

  const [clinics, setClinics] = useState([]);
  const [clinicId, setClinicId] = useState("");
  const [providers, setProviders] = useState([]);
  const [providerId, setProviderId] = useState("");
  const [from, setFrom] = useState(() => toDateKey(new Date()));
  const [to, setTo] = useState(() => toDateKey(addDays(new Date(), 30)));
  const [entries, setEntries] = useState({ closures: [], events: [] });
  const [clinicWeek, setClinicWeek] = useState(null);
  const [doctorWeek, setDoctorWeek] = useState(null);
  const [entryForm, setEntryForm] = useState(EMPTY_ENTRY);
  const [reloadTick, setReloadTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const canEditDoctorHours = canEditClinicHours || Boolean(ownProviderId);

  function reportError(requestError) {
    setError(requestError.message);
    onToast?.(requestError.message);
  }

  useEffect(() => {
    let active = true;
    fetchClinics(apiFetch)
      .then((items) => {
        if (!active) return;
        setClinics(items);
        setClinicId((current) => current || (items[0] ? String(items[0].id) : ""));
      })
      .catch((requestError) => active && setError(requestError.message));
    return () => {
      active = false;
    };
  }, [apiFetch]);

  useEffect(() => {
    if (!clinicId) return undefined;
    let active = true;
    fetchProviders(apiFetch, clinicId)
      .then((items) => {
        if (!active) return;
        const visible = ownProviderId
          ? items.filter((item) => String(item.id) === String(ownProviderId))
          : items;
        setProviders(visible);
        setProviderId((current) =>
          visible.some((item) => String(item.id) === String(current))
            ? current
            : visible[0]
              ? String(visible[0].id)
              : "",
        );
      })
      .catch((requestError) => active && setError(requestError.message));
    return () => {
      active = false;
    };
  }, [apiFetch, clinicId, ownProviderId]);

  useEffect(() => {
    if (!clinicId || !canEditClinicHours) return undefined;
    let active = true;
    fetchClinicSchedules(apiFetch, clinicId)
      .then((body) => active && setClinicWeek(buildClinicWeek(body.schedules)))
      .catch((requestError) => active && setError(requestError.message));
    return () => {
      active = false;
    };
  }, [apiFetch, clinicId, canEditClinicHours, reloadTick]);

  useEffect(() => {
    if (!providerId || !canEditDoctorHours) return undefined;
    let active = true;
    fetchProviderSchedule(apiFetch, providerId)
      .then((body) => active && setDoctorWeek(buildDoctorWeek(body.days)))
      .catch((requestError) => active && setError(requestError.message));
    return () => {
      active = false;
    };
  }, [apiFetch, providerId, canEditDoctorHours, reloadTick]);

  useEffect(() => {
    if (!clinicId || !from || !to) return undefined;
    let active = true;
    fetchCalendarEntries(apiFetch, clinicId, from, to)
      .then((body) => active && setEntries(body))
      .catch((requestError) => active && setError(requestError.message));
    return () => {
      active = false;
    };
  }, [apiFetch, clinicId, from, to, reloadTick]);

  function refresh() {
    setReloadTick((tick) => tick + 1);
  }

  function startEdit(kind, item) {
    setEntryForm({
      kind,
      id: item.id,
      date: item.date,
      title: item.title || "",
      reason: item.reason || "",
      notes: item.notes || "",
      startTime: item.startTime || "",
      endTime: item.endTime || "",
      providerId: item.providerId ? String(item.providerId) : "",
    });
  }

  async function submitEntry(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const isEvent = entryForm.kind === "event";
    const payload = isEvent
      ? {
          title: entryForm.title,
          notes: entryForm.notes,
          date: entryForm.date,
          startTime: entryForm.startTime,
          endTime: entryForm.endTime,
          providerId: entryForm.providerId || null,
        }
      : {
          date: entryForm.date,
          reason: entryForm.reason,
          startTime: entryForm.startTime,
          endTime: entryForm.endTime,
        };
    try {
      if (isEvent && entryForm.id) {
        await updateCalendarEvent(apiFetch, entryForm.id, payload);
      } else if (isEvent) {
        await createCalendarEvent(apiFetch, clinicId, payload);
      } else if (entryForm.id) {
        await updateClosure(apiFetch, entryForm.id, payload);
      } else {
        await createClosure(apiFetch, clinicId, payload);
      }
      setEntryForm(EMPTY_ENTRY);
      refresh();
      onToast?.(isEvent ? "Calendar event saved." : "Clinic closure saved.");
    } catch (requestError) {
      reportError(requestError);
    } finally {
      setBusy(false);
    }
  }

  async function removeEntry(kind, item) {
    if (!window.confirm(`Delete this ${kind === "event" ? "event" : "closure"} on ${item.date}?`)) {
      return;
    }
    setBusy(true);
    try {
      if (kind === "event") {
        await deleteCalendarEvent(apiFetch, item.id);
      } else {
        await deleteClosure(apiFetch, item.id);
      }
      if (entryForm.id === item.id && entryForm.kind === kind) setEntryForm(EMPTY_ENTRY);
      refresh();
      onToast?.("Entry deleted.");
    } catch (requestError) {
      reportError(requestError);
    } finally {
      setBusy(false);
    }
  }

  async function saveClinicHours(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const days = clinicWeek.map((row) => ({
        dayOfWeek: row.dayOfWeek,
        isOpen: row.isOpen,
        openingTime: row.openingTime,
        closingTime: row.closingTime,
        breakStart: row.breakStart || null,
        breakEnd: row.breakEnd || null,
        appointmentDuration: row.appointmentDuration || null,
      }));
      const body = await saveClinicSchedules(apiFetch, clinicId, days);
      setClinicWeek(buildClinicWeek(body.schedules));
      onToast?.("Clinic hours saved.");
    } catch (requestError) {
      reportError(requestError);
    } finally {
      setBusy(false);
    }
  }

  async function saveDoctorHours(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const days = doctorWeek
        .filter((row) => row.scheduled)
        .map((row) => ({ dayOfWeek: row.dayOfWeek, startTime: row.startTime, endTime: row.endTime }));
      const body = await saveProviderSchedule(apiFetch, providerId, days);
      setDoctorWeek(buildDoctorWeek(body.days));
      onToast?.("Doctor hours saved.");
    } catch (requestError) {
      reportError(requestError);
    } finally {
      setBusy(false);
    }
  }

  const entryIsEvent = entryForm.kind === "event";
  const doctorLocked = Boolean(ownProviderId);

  return (
    <div className="manage-calendar">
      {error && <p className="manage-calendar-error" role="alert">{error}</p>}

      <section className="calendar-panel manage-calendar-panel">
        <div className="manage-calendar-heading">
          <div>
            <p className="calendar-eyebrow">Clinic calendar</p>
            <h2>Closures and events</h2>
          </div>
          <div className="manage-calendar-filters">
            <ClinicSelector clinics={clinics} value={clinicId} onChange={setClinicId} disabled={busy} />
            <label className="calendar-field">
              <span>From</span>
              <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
            </label>
            <label className="calendar-field">
              <span>To</span>
              <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
            </label>
          </div>
        </div>

        <div className="manage-calendar-entries">
          <ul className="manage-calendar-list" aria-label="Closures and events">
            {!entries.closures.length && !entries.events.length && (
              <li className="manage-calendar-empty">No closures or events in this date range.</li>
            )}
            {entries.closures.map((item) => (
              <li key={`closure-${item.id}`}>
                <span className="manage-calendar-tag closure">Closure</span>
                <strong>{item.date}</strong>
                <span>{timeRange(item.startTime, item.endTime)}</span>
                <span className="manage-calendar-reason">{item.reason || "No reason given"}</span>
                {isAdmin && (
                  <span className="manage-calendar-actions">
                    <button type="button" className="calendar-secondary-button" onClick={() => startEdit("closure", item)}>
                      <Pencil aria-hidden="true" /> Edit
                    </button>
                    <button type="button" className="calendar-secondary-button" disabled={busy} onClick={() => removeEntry("closure", item)}>
                      <Trash2 aria-hidden="true" /> Delete
                    </button>
                  </span>
                )}
              </li>
            ))}
            {entries.events.map((item) => (
              <li key={`event-${item.id}`}>
                <span className="manage-calendar-tag event">Event</span>
                <strong>{item.date}</strong>
                <span>{timeRange(item.startTime, item.endTime)}</span>
                <span className="manage-calendar-reason">
                  {item.title}
                  {item.provider ? ` · ${item.provider.name}` : ""}
                </span>
                {isAdmin && (
                  <span className="manage-calendar-actions">
                    <button type="button" className="calendar-secondary-button" onClick={() => startEdit("event", item)}>
                      <Pencil aria-hidden="true" /> Edit
                    </button>
                    <button type="button" className="calendar-secondary-button" disabled={busy} onClick={() => removeEntry("event", item)}>
                      <Trash2 aria-hidden="true" /> Delete
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>

          {isAdmin && (
            <form className="manage-calendar-form" onSubmit={submitEntry}>
              <h3>
                <CalendarDays aria-hidden="true" />{" "}
                {entryForm.id ? "Edit entry" : "Add entry"}
              </h3>
              <label className="calendar-field">
                <span>Type</span>
                <select
                  value={entryForm.kind}
                  disabled={Boolean(entryForm.id)}
                  onChange={(event) => setEntryForm({ ...EMPTY_ENTRY, kind: event.target.value, date: entryForm.date })}
                >
                  <option value="closure">Closure (blocks bookings)</option>
                  <option value="event">Event (informational)</option>
                </select>
              </label>
              <label className="calendar-field">
                <span>Date</span>
                <input
                  type="date"
                  required
                  value={entryForm.date}
                  onChange={(event) => setEntryForm({ ...entryForm, date: event.target.value })}
                />
              </label>
              {entryIsEvent ? (
                <label className="calendar-field">
                  <span>Title</span>
                  <input
                    type="text"
                    required
                    maxLength={160}
                    value={entryForm.title}
                    onChange={(event) => setEntryForm({ ...entryForm, title: event.target.value })}
                  />
                </label>
              ) : (
                <label className="calendar-field">
                  <span>Reason</span>
                  <input
                    type="text"
                    maxLength={200}
                    value={entryForm.reason}
                    onChange={(event) => setEntryForm({ ...entryForm, reason: event.target.value })}
                  />
                </label>
              )}
              <label className="calendar-field">
                <span>Start time (blank = full day)</span>
                <input
                  type="time"
                  value={entryForm.startTime}
                  onChange={(event) => setEntryForm({ ...entryForm, startTime: event.target.value })}
                />
              </label>
              <label className="calendar-field">
                <span>End time</span>
                <input
                  type="time"
                  value={entryForm.endTime}
                  onChange={(event) => setEntryForm({ ...entryForm, endTime: event.target.value })}
                />
              </label>
              {entryIsEvent && (
                <>
                  <label className="calendar-field">
                    <span>Doctor (optional)</span>
                    <select
                      value={entryForm.providerId}
                      onChange={(event) => setEntryForm({ ...entryForm, providerId: event.target.value })}
                    >
                      <option value="">Whole clinic</option>
                      {providers.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="calendar-field manage-calendar-wide">
                    <span>Notes</span>
                    <textarea
                      maxLength={1000}
                      rows={2}
                      value={entryForm.notes}
                      onChange={(event) => setEntryForm({ ...entryForm, notes: event.target.value })}
                    />
                  </label>
                </>
              )}
              <div className="manage-calendar-actions">
                <button type="submit" className="calendar-primary-button" disabled={busy || !clinicId}>
                  <Save aria-hidden="true" /> {entryForm.id ? "Save changes" : "Add entry"}
                </button>
                {entryForm.id && (
                  <button type="button" className="calendar-secondary-button" onClick={() => setEntryForm(EMPTY_ENTRY)}>
                    Cancel edit
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      </section>

      {canEditClinicHours && clinicWeek && (
        <section className="calendar-panel manage-calendar-panel">
          <div className="manage-calendar-heading">
            <div>
              <p className="calendar-eyebrow">Weekly hours</p>
              <h2>Clinic opening hours</h2>
            </div>
          </div>
          <form onSubmit={saveClinicHours}>
            <div className="manage-calendar-week">
              <div className="manage-calendar-week-row head">
                <span>Day</span>
                <span>Open</span>
                <span>Opens</span>
                <span>Closes</span>
                <span>Break start</span>
                <span>Break end</span>
                <span>Slot minutes</span>
              </div>
              {clinicWeek.map((row) => (
                <div className="manage-calendar-week-row" key={row.dayOfWeek}>
                  <span>{DAY_NAMES[row.dayOfWeek]}</span>
                  <input
                    type="checkbox"
                    aria-label={`${DAY_NAMES[row.dayOfWeek]} open`}
                    checked={row.isOpen}
                    onChange={(event) => setClinicWeek(updateRow(clinicWeek, row.dayOfWeek, { isOpen: event.target.checked }))}
                  />
                  <input
                    type="time"
                    aria-label={`${DAY_NAMES[row.dayOfWeek]} opening time`}
                    disabled={!row.isOpen}
                    value={row.openingTime}
                    onChange={(event) => setClinicWeek(updateRow(clinicWeek, row.dayOfWeek, { openingTime: event.target.value }))}
                  />
                  <input
                    type="time"
                    aria-label={`${DAY_NAMES[row.dayOfWeek]} closing time`}
                    disabled={!row.isOpen}
                    value={row.closingTime}
                    onChange={(event) => setClinicWeek(updateRow(clinicWeek, row.dayOfWeek, { closingTime: event.target.value }))}
                  />
                  <input
                    type="time"
                    aria-label={`${DAY_NAMES[row.dayOfWeek]} break start`}
                    disabled={!row.isOpen}
                    value={row.breakStart}
                    onChange={(event) => setClinicWeek(updateRow(clinicWeek, row.dayOfWeek, { breakStart: event.target.value }))}
                  />
                  <input
                    type="time"
                    aria-label={`${DAY_NAMES[row.dayOfWeek]} break end`}
                    disabled={!row.isOpen}
                    value={row.breakEnd}
                    onChange={(event) => setClinicWeek(updateRow(clinicWeek, row.dayOfWeek, { breakEnd: event.target.value }))}
                  />
                  <input
                    type="number"
                    min={5}
                    max={480}
                    aria-label={`${DAY_NAMES[row.dayOfWeek]} slot minutes`}
                    placeholder="Default"
                    disabled={!row.isOpen}
                    value={row.appointmentDuration}
                    onChange={(event) => setClinicWeek(updateRow(clinicWeek, row.dayOfWeek, { appointmentDuration: event.target.value }))}
                  />
                </div>
              ))}
            </div>
            <button type="submit" className="calendar-primary-button" disabled={busy}>
              <Save aria-hidden="true" /> Save clinic hours
            </button>
          </form>
        </section>
      )}

      {canEditDoctorHours && (
        <section className="calendar-panel manage-calendar-panel">
          <div className="manage-calendar-heading">
            <div>
              <p className="calendar-eyebrow">Doctor availability</p>
              <h2>
                <Clock3 aria-hidden="true" /> Doctor working hours
              </h2>
              <p className="manage-calendar-note">
                Doctor hours narrow the clinic's hours. Days with no hours use the clinic hours.
              </p>
            </div>
            <div className="manage-calendar-filters">
              <ProviderSelector
                providers={providers}
                value={providerId}
                onChange={setProviderId}
                disabled={busy || doctorLocked}
              />
            </div>
          </div>
          {doctorWeek && providerId && (
            <form onSubmit={saveDoctorHours}>
              <div className="manage-calendar-week">
                <div className="manage-calendar-week-row head doctor">
                  <span>Day</span>
                  <span>Working</span>
                  <span>Starts</span>
                  <span>Ends</span>
                </div>
                {doctorWeek.map((row) => (
                  <div className="manage-calendar-week-row doctor" key={row.dayOfWeek}>
                    <span>{DAY_NAMES[row.dayOfWeek]}</span>
                    <input
                      type="checkbox"
                      aria-label={`${DAY_NAMES[row.dayOfWeek]} working`}
                      checked={row.scheduled}
                      onChange={(event) => setDoctorWeek(updateRow(doctorWeek, row.dayOfWeek, { scheduled: event.target.checked }))}
                    />
                    <input
                      type="time"
                      aria-label={`${DAY_NAMES[row.dayOfWeek]} start`}
                      disabled={!row.scheduled}
                      value={row.startTime}
                      onChange={(event) => setDoctorWeek(updateRow(doctorWeek, row.dayOfWeek, { startTime: event.target.value }))}
                    />
                    <input
                      type="time"
                      aria-label={`${DAY_NAMES[row.dayOfWeek]} end`}
                      disabled={!row.scheduled}
                      value={row.endTime}
                      onChange={(event) => setDoctorWeek(updateRow(doctorWeek, row.dayOfWeek, { endTime: event.target.value }))}
                    />
                  </div>
                ))}
              </div>
              <button type="submit" className="calendar-primary-button" disabled={busy}>
                <Save aria-hidden="true" /> Save doctor hours
              </button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
