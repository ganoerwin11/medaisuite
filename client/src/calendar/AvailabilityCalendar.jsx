import { useEffect, useMemo, useRef, useState } from "react";
import {
  Ban,
  CalendarClock,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Filter,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Trash2,
} from "lucide-react";
import { useAuth } from "../auth/AuthContext.jsx";
import {
  createCalendarEvent,
  createClosure,
  decideAppointment,
  deleteCalendarEvent,
  deleteClosure,
  fetchAvailability,
  fetchCalendarEntries,
  fetchClinicSchedules,
  fetchClinics,
  fetchPendingAppointments,
  fetchProviderSchedule,
  fetchProviders,
  reserveAppointment,
  saveClinicSchedules,
  saveProviderSchedule,
  updateCalendarEvent,
  updateClosure,
} from "./availabilityApi.js";
import {
  addDays,
  clinicToday,
  displayDate,
  fromDateKey,
  monthGrid,
  startOfMonth,
  toDateKey,
  weekGrid,
} from "./calendarDate.js";
import {
  AppointmentSlot,
  AvailabilityBadge,
  AvailabilityLegend,
  BookingDialog,
  ClinicSelector,
  ClinicSummary,
  PendingApprovals,
  ProviderSelector,
} from "./AvailabilityCalendarParts.jsx";
import "./availability-calendar.css";
import "./manage-calendar.css";

const VIEW_MODES = [
  ["month", "Month"],
  ["week", "Week"],
  ["day", "Day"],
];

const SECTION_TABS = [
  ["calendar", "Calendar"],
  ["manage", "Manage hours & calendar"],
];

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

function getRange(view, anchor) {
  if (view === "day") {
    const date = toDateKey(anchor);
    return { from: date, to: date };
  }
  const dates = view === "week" ? weekGrid(anchor) : monthGrid(anchor);
  return { from: toDateKey(dates[0]), to: toDateKey(dates[dates.length - 1]) };
}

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

function updateWeekRow(rows, dayOfWeek, changes) {
  return rows.map((row) => (row.dayOfWeek === dayOfWeek ? { ...row, ...changes } : row));
}

function entryTimeRange(startTime, endTime) {
  return startTime && endTime ? `${startTime}–${endTime}` : "Full day";
}

// Groups closures and events by date so the calendar grid can show markers and the
// day view can show notices, keeping the schedule and the calendar in sync.
function buildEntriesByDate(entries) {
  const map = new Map();
  const add = (date, key, item) => {
    if (!map.has(date)) map.set(date, { closures: [], events: [] });
    map.get(date)[key].push(item);
  };
  (entries.closures || []).forEach((item) => add(item.date, "closures", item));
  (entries.events || []).forEach((item) => add(item.date, "events", item));
  return map;
}

function statusLabel(day) {
  if (day.availableCount > 0) {
    return `${day.availableCount} open`;
  }
  if (day.pendingCount > 0) return `${day.pendingCount} pending`;
  if (day.bookedCount > 0) return "Fully booked";
  return "Closed";
}

function EmptyCalendarState({ title, detail }) {
  return (
    <div className="calendar-empty-state">
      <CalendarDays aria-hidden="true" />
      <strong>{title}</strong>
      <span>{detail}</span>
    </div>
  );
}

function DayMarkers({ dayEntries }) {
  if (!dayEntries || (!dayEntries.closures.length && !dayEntries.events.length)) return null;
  return (
    <span className="calendar-day-markers">
      {dayEntries.closures.length > 0 && (
        <span
          className="calendar-marker closure"
          title={`${dayEntries.closures.length} closure(s)`}
        >
          <Ban aria-hidden="true" /> {dayEntries.closures.length}
        </span>
      )}
      {dayEntries.events.length > 0 && (
        <span className="calendar-marker event" title={`${dayEntries.events.length} event(s)`}>
          <CalendarClock aria-hidden="true" /> {dayEntries.events.length}
        </span>
      )}
    </span>
  );
}

function MonthView({ dates, daysByDate, entriesByDate, selectedDate, onSelect, anchor, matchesDay }) {
  return (
    <div className="calendar-month">
      <div className="calendar-weekdays" aria-hidden="true">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>
      <div className="calendar-month-grid">
        {dates.map((date) => {
          const key = toDateKey(date);
          const day = daysByDate.get(key) || { status: "unavailable", slots: [] };
          const visible = matchesDay(day);
          return (
            <button
              type="button"
              key={key}
              className={[
                "calendar-month-day",
                date.getMonth() !== anchor.getMonth() ? "outside-month" : "",
                key === selectedDate ? "selected" : "",
                `status-${day.status}`,
                visible ? "" : "filtered-out",
              ].filter(Boolean).join(" ")}
              onClick={() => onSelect(key)}
              aria-label={`${displayDate(key)}: ${statusLabel(day)}`}
            >
              <span className="calendar-day-number">{date.getDate()}</span>
              <DayMarkers dayEntries={entriesByDate.get(key)} />
              {visible && (
                <span className="calendar-day-availability">
                  <span className={`calendar-status-bar ${day.status}`} />
                  <strong>{statusLabel(day)}</strong>
                  {day.slots.length > 0 && (
                    <small>
                      {day.operatingHours?.openingTime}–{day.operatingHours?.closingTime}
                    </small>
                  )}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function WeekView({
  dates,
  daysByDate,
  entriesByDate,
  selectedDate,
  timezone,
  onSelect,
  onSlotSelect,
  matchesDay,
  matchesSlot,
}) {
  return (
    <div className="calendar-week-view">
      {dates.map((date) => {
        const key = toDateKey(date);
        const day = daysByDate.get(key) || { status: "unavailable", slots: [] };
        const slots = day.slots.filter(matchesSlot);
        return (
          <section
            key={key}
            className={`calendar-week-day${key === selectedDate ? " selected" : ""}`}
          >
            <button type="button" className="calendar-week-heading" onClick={() => onSelect(key)}>
              <span>{date.toLocaleDateString(undefined, { weekday: "short" })}</span>
              <strong>{date.getDate()}</strong>
              <AvailabilityBadge status={day.status} compact />
              <DayMarkers dayEntries={entriesByDate.get(key)} />
            </button>
            <div className="calendar-week-slots">
              {!matchesDay(day) ? (
                <span className="calendar-no-slots">No matches</span>
              ) : slots.length ? (
                slots.slice(0, 8).map((slot) => (
                  <AppointmentSlot
                    key={slot.startsAt}
                    slot={slot}
                    timezone={timezone}
                    onSelect={onSlotSelect}
                  />
                ))
              ) : (
                <span className="calendar-no-slots">Closed</span>
              )}
              {slots.length > 8 && <small>+{slots.length - 8} more times</small>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function DayView({ day, dayEntries, timezone, onSlotSelect, matchesSlot, selectedSlot }) {
  const notices =
    dayEntries && (dayEntries.closures.length || dayEntries.events.length) ? (
      <div className="calendar-day-notices">
        {dayEntries.closures.map((item) => (
          <div key={`closure-${item.id}`} className="calendar-notice closure">
            <Ban aria-hidden="true" />
            <span>
              <strong>Closure:</strong> {item.reason || "No reason given"} ·{" "}
              {entryTimeRange(item.startTime, item.endTime)}
            </span>
          </div>
        ))}
        {dayEntries.events.map((item) => (
          <div key={`event-${item.id}`} className="calendar-notice event">
            <CalendarClock aria-hidden="true" />
            <span>
              <strong>{item.title}</strong>
              {item.provider ? ` · ${item.provider.name}` : ""} ·{" "}
              {entryTimeRange(item.startTime, item.endTime)}
            </span>
          </div>
        ))}
      </div>
    ) : null;

  if (!day || !day.slots.length) {
    return (
      <>
        {notices}
        <EmptyCalendarState
          title="No appointment times"
          detail={day?.reason || "This clinic has no operating schedule for this date."}
        />
      </>
    );
  }
  const slots = day.slots.filter(matchesSlot);
  return (
    <div className="calendar-day-view">
      {notices}
      <div className="calendar-day-summary">
        <div>
          <AvailabilityBadge status={day.status} />
          <strong>{day.availableCount} available</strong>
          <span>
            {day.bookedCount} booked · {day.pendingCount} pending
          </span>
        </div>
        <span>
          Hours {day.operatingHours?.openingTime}–{day.operatingHours?.closingTime}
        </span>
      </div>
      {slots.length ? (
        <div className="calendar-day-slots">
          {slots.map((slot) => (
            <AppointmentSlot
              key={slot.startsAt}
              slot={slot}
              timezone={timezone}
              selected={selectedSlot?.startsAt === slot.startsAt}
              onSelect={onSlotSelect}
            />
          ))}
        </div>
      ) : (
        <EmptyCalendarState
          title="No slots match your filters"
          detail="Clear the search or status filter to view the remaining schedule."
        />
      )}
    </div>
  );
}

function ManageSection({
  isAdmin,
  canEditClinicHours,
  canEditDoctorHours,
  clinicId,
  rangeTitle,
  entries,
  providers,
  clinicWeek,
  setClinicWeek,
  doctorWeek,
  setDoctorWeek,
  hoursProviderId,
  setHoursProviderId,
  hoursProvider,
  ownProviderId,
  entryForm,
  setEntryForm,
  manageBusy,
  manageError,
  onStartEdit,
  onSubmitEntry,
  onRemoveEntry,
  onSaveClinicHours,
  onSaveDoctorHours,
}) {
  const entryIsEvent = entryForm.kind === "event";
  const doctorLocked = Boolean(ownProviderId);
  const doctorHoursProviders = ownProviderId
    ? providers.filter((item) => String(item.id) === String(ownProviderId))
    : providers;

  return (
    <div className="manage-calendar">
      {manageError && <p className="manage-calendar-error" role="alert">{manageError}</p>}

      <section className="calendar-panel manage-calendar-panel">
        <div className="manage-calendar-heading">
          <div>
            <p className="calendar-eyebrow">Clinic calendar</p>
            <h2>Closures and events</h2>
            <p className="manage-calendar-note">Showing entries for {rangeTitle}. Navigate the Calendar tab to a different period to manage it here.</p>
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
                <span>{entryTimeRange(item.startTime, item.endTime)}</span>
                <span className="manage-calendar-reason">{item.reason || "No reason given"}</span>
                {isAdmin && (
                  <span className="manage-calendar-actions">
                    <button type="button" className="calendar-secondary-button" onClick={() => onStartEdit("closure", item)}>
                      <Pencil aria-hidden="true" /> Edit
                    </button>
                    <button type="button" className="calendar-secondary-button" disabled={manageBusy} onClick={() => onRemoveEntry("closure", item)}>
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
                <span>{entryTimeRange(item.startTime, item.endTime)}</span>
                <span className="manage-calendar-reason">
                  {item.title}
                  {item.provider ? ` · ${item.provider.name}` : ""}
                </span>
                {isAdmin && (
                  <span className="manage-calendar-actions">
                    <button type="button" className="calendar-secondary-button" onClick={() => onStartEdit("event", item)}>
                      <Pencil aria-hidden="true" /> Edit
                    </button>
                    <button type="button" className="calendar-secondary-button" disabled={manageBusy} onClick={() => onRemoveEntry("event", item)}>
                      <Trash2 aria-hidden="true" /> Delete
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>

          {isAdmin && (
            <form className="manage-calendar-form" onSubmit={onSubmitEntry}>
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
                <button type="submit" className="calendar-primary-button" disabled={manageBusy || !clinicId}>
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
          <form onSubmit={onSaveClinicHours}>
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
                    onChange={(event) => setClinicWeek(updateWeekRow(clinicWeek, row.dayOfWeek, { isOpen: event.target.checked }))}
                  />
                  <input
                    type="time"
                    aria-label={`${DAY_NAMES[row.dayOfWeek]} opening time`}
                    disabled={!row.isOpen}
                    value={row.openingTime}
                    onChange={(event) => setClinicWeek(updateWeekRow(clinicWeek, row.dayOfWeek, { openingTime: event.target.value }))}
                  />
                  <input
                    type="time"
                    aria-label={`${DAY_NAMES[row.dayOfWeek]} closing time`}
                    disabled={!row.isOpen}
                    value={row.closingTime}
                    onChange={(event) => setClinicWeek(updateWeekRow(clinicWeek, row.dayOfWeek, { closingTime: event.target.value }))}
                  />
                  <input
                    type="time"
                    aria-label={`${DAY_NAMES[row.dayOfWeek]} break start`}
                    disabled={!row.isOpen}
                    value={row.breakStart}
                    onChange={(event) => setClinicWeek(updateWeekRow(clinicWeek, row.dayOfWeek, { breakStart: event.target.value }))}
                  />
                  <input
                    type="time"
                    aria-label={`${DAY_NAMES[row.dayOfWeek]} break end`}
                    disabled={!row.isOpen}
                    value={row.breakEnd}
                    onChange={(event) => setClinicWeek(updateWeekRow(clinicWeek, row.dayOfWeek, { breakEnd: event.target.value }))}
                  />
                  <input
                    type="number"
                    min={5}
                    max={480}
                    aria-label={`${DAY_NAMES[row.dayOfWeek]} slot minutes`}
                    placeholder="Default"
                    disabled={!row.isOpen}
                    value={row.appointmentDuration}
                    onChange={(event) => setClinicWeek(updateWeekRow(clinicWeek, row.dayOfWeek, { appointmentDuration: event.target.value }))}
                  />
                </div>
              ))}
            </div>
            <button type="submit" className="calendar-primary-button" disabled={manageBusy}>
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
                Doctor hours narrow the clinic's hours shown in the Calendar tab. Days with no hours use the clinic hours.
              </p>
            </div>
            <div className="manage-calendar-filters">
              <ProviderSelector
                providers={doctorHoursProviders}
                value={hoursProviderId}
                onChange={setHoursProviderId}
                disabled={manageBusy || doctorLocked}
              />
            </div>
          </div>
          {doctorWeek && hoursProvider && (
            <form onSubmit={onSaveDoctorHours}>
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
                      onChange={(event) => setDoctorWeek(updateWeekRow(doctorWeek, row.dayOfWeek, { scheduled: event.target.checked }))}
                    />
                    <input
                      type="time"
                      aria-label={`${DAY_NAMES[row.dayOfWeek]} start`}
                      disabled={!row.scheduled}
                      value={row.startTime}
                      onChange={(event) => setDoctorWeek(updateWeekRow(doctorWeek, row.dayOfWeek, { startTime: event.target.value }))}
                    />
                    <input
                      type="time"
                      aria-label={`${DAY_NAMES[row.dayOfWeek]} end`}
                      disabled={!row.scheduled}
                      value={row.endTime}
                      onChange={(event) => setDoctorWeek(updateWeekRow(doctorWeek, row.dayOfWeek, { endTime: event.target.value }))}
                    />
                  </div>
                ))}
              </div>
              <button type="submit" className="calendar-primary-button" disabled={manageBusy}>
                <Save aria-hidden="true" /> Save doctor hours
              </button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}

export function AvailabilityCalendar({ onToast, onBookSlot }) {
  const { apiFetch, user } = useAuth();
  const isAdmin = user?.role === "admin";
  const canEditClinicHours = isAdmin || user?.role === "staff";
  const ownProviderId = user?.role === "doctor" ? user.providerId : null;
  const canEditDoctorHours = canEditClinicHours || Boolean(ownProviderId);

  const [clinics, setClinics] = useState([]);
  const [clinicId, setClinicId] = useState("");
  const [providers, setProviders] = useState([]);
  const [providerId, setProviderId] = useState("");
  const [pending, setPending] = useState([]);
  const [decidingId, setDecidingId] = useState(null);
  const [anchorDate, setAnchorDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState(toDateKey(new Date()));
  const [view, setView] = useState("month");
  const [availability, setAvailability] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [refreshTick, setRefreshTick] = useState(0);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [bookingError, setBookingError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const cacheRef = useRef(new Map());

  const [tab, setTab] = useState("calendar");
  const [entries, setEntries] = useState({ closures: [], events: [] });
  const [hoursProviderId, setHoursProviderId] = useState("");
  const [clinicWeek, setClinicWeek] = useState(null);
  const [doctorWeek, setDoctorWeek] = useState(null);
  const [entryForm, setEntryForm] = useState(EMPTY_ENTRY);
  const [manageBusy, setManageBusy] = useState(false);
  const [manageError, setManageError] = useState("");

  const clinic = clinics.find((item) => String(item.id) === String(clinicId)) || null;
  const provider = providers.find((item) => String(item.id) === String(providerId)) || null;
  const hoursProvider = providers.find((item) => String(item.id) === String(hoursProviderId)) || null;
  const range = useMemo(() => getRange(view, anchorDate), [view, anchorDate]);

  useEffect(() => {
    let active = true;
    fetchClinics(apiFetch)
      .then((items) => {
        if (!active) return;
        setClinics(items);
        setClinicId((current) => {
          if (items.some((item) => String(item.id) === String(current))) return current;
          return items[0] ? String(items[0].id) : "";
        });
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active && !clinicId) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiFetch]);

  useEffect(() => {
    if (!clinic) return;
    const today = clinicToday(clinic.timezone);
    setSelectedDate(today);
    setAnchorDate(fromDateKey(today));
  }, [clinic?.id]);

  useEffect(() => {
    if (!clinicId) return undefined;
    let active = true;
    // Only doctors with an active user account are offered here, since these are the
    // doctors who can actually log in to own a schedule or be booked.
    fetchProviders(apiFetch, clinicId, { bookableOnly: true })
      .then((items) => {
        if (!active) return;
        setProviders(items);
        setProviderId((current) => {
          if (items.some((item) => String(item.id) === String(current))) return current;
          return items[0] ? String(items[0].id) : "";
        });
      })
      .catch(() => {
        if (active) setProviders([]);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, clinicId]);

  // The doctor-hours editor is locked to the signed-in doctor's own provider; admin
  // and staff default to the first provider and can switch to edit any doctor's hours.
  useEffect(() => {
    if (!providers.length) {
      setHoursProviderId("");
      return;
    }
    if (ownProviderId) {
      setHoursProviderId(String(ownProviderId));
      return;
    }
    setHoursProviderId((current) =>
      providers.some((item) => String(item.id) === String(current))
        ? current
        : String(providers[0].id),
    );
  }, [providers, ownProviderId]);

  useEffect(() => {
    if (!clinicId) return undefined;
    // Without a doctor selected, this still fetches clinic-wide availability (the
    // server omits per-doctor narrowing), so clinic hours and closures show immediately
    // even before any doctor is added.
    const controller = new AbortController();
    const cacheKey = `${clinicId}:${providerId || "clinic"}:${range.from}:${range.to}`;
    let active = true;
    setLoading(true);
    setError("");

    const cached = cacheRef.current.get(cacheKey);
    const useCached = cached && Date.now() - cached.at < 30000 && refreshTick === 0;
    const request = useCached
      ? Promise.resolve(cached.value)
      : fetchAvailability(apiFetch, clinicId, range.from, range.to, controller.signal, providerId);

    request
      .then((data) => {
        if (!active) return;
        setAvailability(data);
        cacheRef.current.set(cacheKey, { at: Date.now(), value: data });
      })
      .catch((requestError) => {
        if (active && requestError.name !== "AbortError") {
          setAvailability(null);
          setError(requestError.message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [apiFetch, clinicId, providerId, range.from, range.to, refreshTick]);

  // Closures and calendar events for the visible range, overlaid on the grid as markers
  // and listed in the Manage tab, so both views stay in sync with the same data.
  useEffect(() => {
    if (!clinicId || !range.from || !range.to) {
      setEntries({ closures: [], events: [] });
      return undefined;
    }
    let active = true;
    fetchCalendarEntries(apiFetch, clinicId, range.from, range.to)
      .then((body) => active && setEntries(body))
      .catch((requestError) => active && setManageError(requestError.message));
    return () => {
      active = false;
    };
  }, [apiFetch, clinicId, range.from, range.to, refreshTick]);

  useEffect(() => {
    if (!clinicId || !canEditClinicHours) {
      setClinicWeek(null);
      return undefined;
    }
    let active = true;
    fetchClinicSchedules(apiFetch, clinicId)
      .then((body) => active && setClinicWeek(buildClinicWeek(body.schedules)))
      .catch((requestError) => active && setManageError(requestError.message));
    return () => {
      active = false;
    };
  }, [apiFetch, clinicId, canEditClinicHours, refreshTick]);

  useEffect(() => {
    if (!hoursProviderId || !canEditDoctorHours) {
      setDoctorWeek(null);
      return undefined;
    }
    let active = true;
    fetchProviderSchedule(apiFetch, hoursProviderId)
      .then((body) => active && setDoctorWeek(buildDoctorWeek(body.days)))
      .catch((requestError) => active && setManageError(requestError.message));
    return () => {
      active = false;
    };
  }, [apiFetch, hoursProviderId, canEditDoctorHours, refreshTick]);

  useEffect(() => {
    let active = true;
    fetchPendingAppointments(apiFetch)
      .then((items) => {
        if (active) setPending(items);
      })
      .catch(() => {
        if (active) setPending([]);
      });
    return () => {
      active = false;
    };
  }, [apiFetch, refreshTick]);

  useEffect(() => {
    const refresh = window.setInterval(() => setRefreshTick((value) => value + 1), 30000);
    const onVisible = () => {
      if (document.visibilityState === "visible") setRefreshTick((value) => value + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const daysByDate = useMemo(
    () => new Map((availability?.days || []).map((day) => [day.date, day])),
    [availability],
  );
  const entriesByDate = useMemo(() => buildEntriesByDate(entries), [entries]);
  const dates = useMemo(
    () => (view === "month" ? monthGrid(anchorDate) : view === "week" ? weekGrid(anchorDate) : [anchorDate]),
    [anchorDate, view],
  );
  const selectedDay = daysByDate.get(selectedDate);

  const matchesSlot = (slot) => {
    const statusMatches =
      statusFilter === "all" ||
      slot.status === statusFilter ||
      (statusFilter === "partial" && slot.status === "available");
    const searchMatches = `${slot.localTime} ${slot.status} ${slot.reason || ""}`
      .toLowerCase()
      .includes(search.trim().toLowerCase());
    return statusMatches && searchMatches;
  };
  const matchesDay = (day) => {
    const statusMatches =
      statusFilter === "all" ||
      day.status === statusFilter ||
      (statusFilter === "available" && ["available", "partial"].includes(day.status));
    return statusMatches && (!search.trim() || day.slots.some(matchesSlot));
  };

  function navigate(direction) {
    setAnchorDate((current) => {
      const next =
        view === "month"
          ? new Date(current.getFullYear(), current.getMonth() + direction, 1, 12)
          : addDays(current, direction * (view === "week" ? 7 : 1));
      setSelectedDate(toDateKey(next));
      return next;
    });
    setSelectedSlot(null);
  }

  function selectDate(date) {
    setSelectedDate(date);
    setAnchorDate(fromDateKey(date));
    setView("day");
  }

  function selectSlot(slot) {
    const date = slot.id.slice(0, 10);
    setSelectedDate(date);
    setAnchorDate(fromDateKey(date));
    setSelectedSlot(slot);
  }

  function goToday() {
    const today = clinicToday(clinic?.timezone);
    setSelectedDate(today);
    setAnchorDate(fromDateKey(today));
  }

  async function submitBooking(event) {
    event.preventDefault();
    if (!selectedSlot || !clinic) return;
    if (!provider) {
      setBookingError("Choose a doctor before reserving a time.");
      return;
    }
    const form = new FormData(event.currentTarget);
    const payload = {
      providerId: provider.id,
      startsAt: selectedSlot.startsAt,
      patientName: form.get("patientName"),
      contactPhone: form.get("contactPhone"),
      visitType: form.get("visitType"),
      notes: form.get("notes"),
    };
    setSubmitting(true);
    setBookingError("");
    try {
      if (onBookSlot) {
        await onBookSlot({ clinic, date: selectedDate, slot: selectedSlot, ...payload });
      } else {
        await reserveAppointment(apiFetch, clinic.id, payload);
      }
      setSelectedSlot(null);
      setRefreshTick((value) => value + 1);
      onToast?.("Appointment reserved and is awaiting doctor approval.");
    } catch (requestError) {
      setBookingError(requestError.message);
      if (requestError.message.toLowerCase().includes("no longer available")) {
        setRefreshTick((value) => value + 1);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function decide(appointment, decision) {
    setDecidingId(appointment.id);
    try {
      const body = await decideAppointment(apiFetch, appointment.id, decision);
      onToast?.(body.message);
      setRefreshTick((value) => value + 1);
    } catch (decisionError) {
      onToast?.(decisionError.message);
    } finally {
      setDecidingId(null);
    }
  }

  function reportManageError(requestError) {
    setManageError(requestError.message);
    onToast?.(requestError.message);
  }

  function startEditEntry(kind, item) {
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
    setManageBusy(true);
    setManageError("");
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
      setRefreshTick((value) => value + 1);
      onToast?.(isEvent ? "Calendar event saved." : "Clinic closure saved.");
    } catch (requestError) {
      reportManageError(requestError);
    } finally {
      setManageBusy(false);
    }
  }

  async function removeEntry(kind, item) {
    if (!window.confirm(`Delete this ${kind === "event" ? "event" : "closure"} on ${item.date}?`)) {
      return;
    }
    setManageBusy(true);
    try {
      if (kind === "event") {
        await deleteCalendarEvent(apiFetch, item.id);
      } else {
        await deleteClosure(apiFetch, item.id);
      }
      if (entryForm.id === item.id && entryForm.kind === kind) setEntryForm(EMPTY_ENTRY);
      setRefreshTick((value) => value + 1);
      onToast?.("Entry deleted.");
    } catch (requestError) {
      reportManageError(requestError);
    } finally {
      setManageBusy(false);
    }
  }

  async function saveClinicHours(event) {
    event.preventDefault();
    setManageBusy(true);
    setManageError("");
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
      await saveClinicSchedules(apiFetch, clinicId, days);
      setRefreshTick((value) => value + 1);
      onToast?.("Clinic hours saved.");
    } catch (requestError) {
      reportManageError(requestError);
    } finally {
      setManageBusy(false);
    }
  }

  async function saveDoctorHours(event) {
    event.preventDefault();
    setManageBusy(true);
    setManageError("");
    try {
      const days = doctorWeek
        .filter((row) => row.scheduled)
        .map((row) => ({ dayOfWeek: row.dayOfWeek, startTime: row.startTime, endTime: row.endTime }));
      await saveProviderSchedule(apiFetch, hoursProviderId, days);
      setRefreshTick((value) => value + 1);
      onToast?.("Doctor hours saved.");
    } catch (requestError) {
      reportManageError(requestError);
    } finally {
      setManageBusy(false);
    }
  }

  const title =
    view === "month"
      ? anchorDate.toLocaleDateString(undefined, { month: "long", year: "numeric" })
      : view === "week"
        ? `${displayDate(toDateKey(dates[0]), { month: "short" })} – ${displayDate(toDateKey(dates[6]), { month: "short" })}`
        : fromDateKey(selectedDate).toLocaleDateString(undefined, {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: "numeric",
          });

  return (
    <div className="availability-module">
      <div className="availability-page-heading">
        <div>
          <p className="calendar-eyebrow">Clinic operations</p>
          <h1>Availability calendar</h1>
          <p>Live clinic schedules, appointment capacity, blocked time, and hours — in one place.</p>
        </div>
        <div className="availability-heading-controls">
          <ClinicSelector clinics={clinics} value={clinicId} onChange={setClinicId} />
          <button
            type="button"
            className="calendar-refresh-button"
            onClick={() => setRefreshTick((value) => value + 1)}
            disabled={loading}
          >
            <RefreshCw className={loading ? "spinning" : ""} />
            Refresh
          </button>
        </div>
      </div>

      <ClinicSummary clinic={availability?.clinic || clinic} />

      <div className="calendar-view-tabs section-tabs" aria-label="Section">
        {SECTION_TABS.map(([value, label]) => (
          <button
            type="button"
            key={value}
            className={tab === value ? "active" : ""}
            onClick={() => setTab(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "calendar" ? (
        <>
          <section className="calendar-panel">
            <div className="calendar-toolbar">
              <div className="calendar-toolbar-group">
                <ProviderSelector
                  providers={providers}
                  value={providerId}
                  onChange={(value) => {
                    setProviderId(value);
                    setSelectedSlot(null);
                  }}
                  disabled={!providers.length}
                />

                <label className="calendar-search-field">
                  <Search aria-hidden="true" />
                  <input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search times or status"
                    aria-label="Search availability"
                  />
                </label>
                <label className="calendar-field calendar-filter">
                  <span><Filter aria-hidden="true" /> Status</span>
                  <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                    <option value="all">All statuses</option>
                    <option value="available">Available</option>
                    <option value="partial">Partially available</option>
                    <option value="pending">Pending</option>
                    <option value="booked">Booked</option>
                    <option value="unavailable">Unavailable</option>
                  </select>
                </label>
              </div>
              <div className="calendar-view-tabs" aria-label="Calendar view">
                {VIEW_MODES.map(([value, label]) => (
                  <button
                    type="button"
                    key={value}
                    className={view === value ? "active" : ""}
                    onClick={() => {
                      setView(value);
                      setAnchorDate(fromDateKey(selectedDate));
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="calendar-date-navigation">
              <div className="calendar-nav-buttons">
                <button type="button" onClick={() => navigate(-1)} aria-label="Previous period">
                  <ChevronLeft />
                </button>
                <button type="button" onClick={() => navigate(1)} aria-label="Next period">
                  <ChevronRight />
                </button>
                <button type="button" className="calendar-today-button" onClick={goToday}>Today</button>
              </div>
              <h2>{title}</h2>
              <span className="calendar-timezone">{clinic?.timezone || "Clinic local time"}</span>
            </div>

            {loading && (
              <div
                className={`calendar-loading-skeleton ${view}`}
                role="status"
                aria-label="Loading live availability"
                aria-busy="true"
              >
                {Array.from(
                  { length: view === "month" ? 35 : view === "week" ? 7 : 8 },
                  (_, index) => (
                    <span className="skeleton-shimmer" key={index} aria-hidden="true" />
                  ),
                )}
              </div>
            )}
            {error && (
              <div className="calendar-error" role="alert">
                <strong>Availability could not be loaded.</strong>
                <span>{error}</span>
                <button type="button" onClick={() => setRefreshTick((value) => value + 1)}>Try again</button>
              </div>
            )}
            {!loading && !error && !clinics.length && (
              <EmptyCalendarState
                title="No clinics are registered"
                detail="Add a clinic and its operating schedule before availability can be displayed."
              />
            )}
            {!loading && !error && clinic && (
              view === "month" ? (
                <MonthView
                  dates={dates}
                  daysByDate={daysByDate}
                  entriesByDate={entriesByDate}
                  selectedDate={selectedDate}
                  onSelect={selectDate}
                  anchor={startOfMonth(anchorDate)}
                  matchesDay={matchesDay}
                />
              ) : view === "week" ? (
                <WeekView
                  dates={dates}
                  daysByDate={daysByDate}
                  entriesByDate={entriesByDate}
                  selectedDate={selectedDate}
                  timezone={clinic.timezone}
                  onSelect={selectDate}
                  onSlotSelect={selectSlot}
                  matchesDay={matchesDay}
                  matchesSlot={matchesSlot}
                />
              ) : (
                <DayView
                  day={selectedDay}
                  dayEntries={entriesByDate.get(selectedDate)}
                  timezone={clinic.timezone}
                  selectedSlot={selectedSlot}
                  onSlotSelect={selectSlot}
                  matchesSlot={matchesSlot}
                />
              )
            )}
            <div className="calendar-footer">
              <AvailabilityLegend />
              <span>{availability ? "Updated from the clinic server" : "No live data"}</span>
            </div>
          </section>

          <PendingApprovals
            appointments={pending}
            canDecide={user?.role === "doctor"}
            busyId={decidingId}
            onDecide={decide}
          />

          <BookingDialog
            clinic={clinic}
            provider={provider}
            date={selectedDate}
            slots={selectedDay?.slots || []}
            selectedSlot={selectedSlot}
            submitting={submitting}
            error={bookingError}
            onSelect={setSelectedSlot}
            onClose={() => {
              setSelectedSlot(null);
              setBookingError("");
            }}
            onSubmit={submitBooking}
          />
        </>
      ) : (
        <ManageSection
          isAdmin={isAdmin}
          canEditClinicHours={canEditClinicHours}
          canEditDoctorHours={canEditDoctorHours}
          clinicId={clinicId}
          rangeTitle={title}
          entries={entries}
          providers={providers}
          clinicWeek={clinicWeek}
          setClinicWeek={setClinicWeek}
          doctorWeek={doctorWeek}
          setDoctorWeek={setDoctorWeek}
          hoursProviderId={hoursProviderId}
          setHoursProviderId={setHoursProviderId}
          hoursProvider={hoursProvider}
          ownProviderId={ownProviderId}
          entryForm={entryForm}
          setEntryForm={setEntryForm}
          manageBusy={manageBusy}
          manageError={manageError}
          onStartEdit={startEditEntry}
          onSubmitEntry={submitEntry}
          onRemoveEntry={removeEntry}
          onSaveClinicHours={saveClinicHours}
          onSaveDoctorHours={saveDoctorHours}
        />
      )}
    </div>
  );
}

export default AvailabilityCalendar;
