import React, { useEffect, useState } from "react";
import {
  fetchPublicAvailability,
  fetchPublicClinics,
  fetchPublicProviders,
  submitPublicBooking,
} from "./availabilityApi.js";
import { formatTime, toDateKey } from "./calendarDate.js";
import "./availability-calendar.css";

export function PublicBookingPage({
  submitBooking = submitPublicBooking,
  embedded = false,
  workspaceSlug: suppliedWorkspaceSlug,
}) {
  const workspaceSlug =
    suppliedWorkspaceSlug ?? new URLSearchParams(window.location.search).get("workspace") ?? "";
  const Wrapper = embedded ? "div" : "main";
  const [clinics, setClinics] = useState([]);
  const [clinicId, setClinicId] = useState("");
  const [providers, setProviders] = useState([]);
  const [providerId, setProviderId] = useState("");
  const [date, setDate] = useState(toDateKey(new Date()));
  const [slots, setSlots] = useState([]);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [bookingError, setBookingError] = useState("");
  const [confirmation, setConfirmation] = useState("");

  const clinic = clinics.find((item) => String(item.id) === String(clinicId)) || null;

  useEffect(() => {
    fetchPublicClinics(workspaceSlug)
      .then((items) => {
        setClinics(items);
        setClinicId(items[0] ? String(items[0].id) : "");
      })
      .catch((error) => setLoadError(error.message));
  }, [workspaceSlug]);

  useEffect(() => {
    if (!clinicId) return undefined;
    let active = true;
    setProviders([]);
    setProviderId("");
    fetchPublicProviders(clinicId, workspaceSlug)
      .then((items) => {
        if (!active) return;
        setProviders(items);
        setProviderId(items[0] ? String(items[0].id) : "");
      })
      .catch((error) => {
        if (active) setLoadError(error.message);
      });
    return () => {
      active = false;
    };
  }, [clinicId, workspaceSlug]);

  useEffect(() => {
    setSelectedSlot(null);
    if (!clinicId || !providerId || !date) {
      setSlots([]);
      return undefined;
    }
    let active = true;
    setSlotsLoading(true);
    setLoadError("");
    fetchPublicAvailability(clinicId, providerId, date, workspaceSlug)
      .then((data) => {
        if (!active) return;
        setSlots((data.days || []).flatMap((day) => day.slots).filter((slot) => slot.status === "available"));
      })
      .catch((error) => {
        if (!active) return;
        setSlots([]);
        setLoadError(error.message);
      })
      .finally(() => {
        if (active) setSlotsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [clinicId, providerId, date, refreshTick, workspaceSlug]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (!selectedSlot) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setSubmitting(true);
    setBookingError("");
    try {
      const body = await submitBooking(clinicId, {
        providerId,
        startsAt: selectedSlot.startsAt,
        patientName: form.get("patientName"),
        contactPhone: form.get("contactPhone"),
        visitType: form.get("visitType"),
        notes: form.get("notes"),
      }, workspaceSlug);
      setConfirmation(body.message);
      formElement.reset();
      setSelectedSlot(null);
      setRefreshTick((value) => value + 1);
    } catch (error) {
      setBookingError(error.message);
      if (error.message.toLowerCase().includes("no longer available")) {
        setRefreshTick((value) => value + 1);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Wrapper className="public-booking">
      <section className="calendar-panel public-booking-card">
        <p className="calendar-eyebrow">Online booking</p>
        <h1>Request an appointment</h1>
        <p className="public-booking-intro">
          Choose a doctor and an open time. The doctor reviews every request, and the clinic will contact you once it is decided.
        </p>

        {confirmation && <p className="public-booking-success" role="status">{confirmation}</p>}
        {loadError && <p className="calendar-inline-error" role="alert">{loadError}</p>}

        <div className="public-booking-fields">
          <label className="calendar-field">
            <span>Clinic</span>
            <select value={clinicId} onChange={(event) => setClinicId(event.target.value)} disabled={!clinics.length}>
              {!clinics.length && <option value="">No clinics available</option>}
              {clinics.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>
          <label className="calendar-field">
            <span>Doctor</span>
            <select value={providerId} onChange={(event) => setProviderId(event.target.value)} disabled={!providers.length}>
              {!providers.length && <option value="">No doctors available</option>}
              {providers.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>
          <label className="calendar-field">
            <span>Date</span>
            <input
              type="date"
              value={date}
              min={toDateKey(new Date())}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
        </div>

        <h2 className="public-booking-section-title">Open times</h2>
        {slotsLoading ? (
          <p className="public-booking-muted">Loading open times…</p>
        ) : slots.length ? (
          <div className="booking-times" aria-label="Available appointment times">
            {slots.map((slot) => (
              <button
                type="button"
                key={slot.startsAt}
                className={`booking-time${selectedSlot?.startsAt === slot.startsAt ? " selected" : ""}`}
                onClick={() => setSelectedSlot(slot)}
              >
                {formatTime(slot.startsAt, clinic?.timezone)}
              </button>
            ))}
          </div>
        ) : (
          <p className="public-booking-muted">No open times on this date. Try another day or doctor.</p>
        )}

        {selectedSlot && (
          <form onSubmit={handleSubmit} className="calendar-booking-form public-booking-form">
            <p className="public-booking-muted">
              Requested time: {formatTime(selectedSlot.startsAt, clinic?.timezone)}
            </p>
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
            {bookingError && <p className="calendar-inline-error" role="alert">{bookingError}</p>}
            <button className="calendar-primary-button" disabled={submitting}>
              {submitting ? "Sending request..." : "Send appointment request"}
            </button>
          </form>
        )}
      </section>
    </Wrapper>
  );
}

export default PublicBookingPage;
