import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Filter,
  RefreshCw,
  Search,
} from "lucide-react";
import { useAuth } from "../auth/AuthContext.jsx";
import {
  decideAppointment,
  fetchAvailability,
  fetchClinics,
  fetchPendingAppointments,
  fetchProviders,
  reserveAppointment,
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

const VIEW_MODES = [
  ["month", "Month"],
  ["week", "Week"],
  ["day", "Day"],
];

function getRange(view, anchor) {
  if (view === "day") {
    const date = toDateKey(anchor);
    return { from: date, to: date };
  }
  const dates = view === "week" ? weekGrid(anchor) : monthGrid(anchor);
  return { from: toDateKey(dates[0]), to: toDateKey(dates[dates.length - 1]) };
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

function MonthView({ dates, daysByDate, selectedDate, onSelect, anchor, matchesDay }) {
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

function DayView({ day, timezone, onSlotSelect, matchesSlot, selectedSlot }) {
  if (!day || !day.slots.length) {
    return (
      <EmptyCalendarState
        title="No appointment times"
        detail={day?.reason || "This clinic has no operating schedule for this date."}
      />
    );
  }
  const slots = day.slots.filter(matchesSlot);
  return (
    <div className="calendar-day-view">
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

export function AvailabilityCalendar({ onToast, onBookSlot }) {
  const { apiFetch, user } = useAuth();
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

  const clinic = clinics.find((item) => String(item.id) === String(clinicId)) || null;
  const provider = providers.find((item) => String(item.id) === String(providerId)) || null;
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
    fetchProviders(apiFetch, clinicId)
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

  useEffect(() => {
    if (!clinicId) return undefined;
    if (!providerId) {
      setAvailability(null);
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    const cacheKey = `${clinicId}:${providerId}:${range.from}:${range.to}`;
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
          <p>Live clinic schedules, appointment capacity, and blocked time.</p>
        </div>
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

      <ClinicSummary clinic={availability?.clinic || clinic} />

      <section className="calendar-panel">
        <div className="calendar-toolbar">
          <div className="calendar-toolbar-group">
            <ClinicSelector clinics={clinics} value={clinicId} onChange={setClinicId} />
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

        {loading && <div className="calendar-loading"><span /> Loading live availability...</div>}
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
              selectedDate={selectedDate}
              onSelect={selectDate}
              anchor={startOfMonth(anchorDate)}
              matchesDay={matchesDay}
            />
          ) : view === "week" ? (
            <WeekView
              dates={dates}
              daysByDate={daysByDate}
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
    </div>
  );
}

export default AvailabilityCalendar;
