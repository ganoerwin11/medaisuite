import moment from "moment-timezone";
import {
  Appointment,
  Clinic,
  ClinicClosure,
  ClinicSchedule,
  Op,
  sequelize,
} from "./db.js";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const INACTIVE_STATUSES = [
  "Cancelled",
  "Canceled",
  "Completed",
  "No-show",
  "No Show",
  "cancelled",
  "canceled",
  "completed",
  "no-show",
];

function parseDate(value, label) {
  const text = String(value || "");
  if (!DATE_PATTERN.test(text) || !moment(text, "YYYY-MM-DD", true).isValid()) {
    throw Object.assign(new Error(`${label} must be a valid date in YYYY-MM-DD format.`), {
      status: 400,
    });
  }
  return text;
}

function rangesOverlap(start, end, otherStart, otherEnd) {
  return start < otherEnd && end > otherStart;
}

function appointmentStatus(status) {
  const normalized = String(status || "").toLowerCase();
  return normalized === "pending" || normalized === "requested" ? "pending" : "booked";
}

export function validateTimeRange(openingTime, closingTime) {
  if (
    !TIME_PATTERN.test(String(openingTime || "")) ||
    !TIME_PATTERN.test(String(closingTime || "")) ||
    openingTime >= closingTime
  ) {
    return false;
  }
  return true;
}

function localDateTime(date, time, timezone) {
  return moment.tz(`${date} ${time}`, "YYYY-MM-DD HH:mm", timezone);
}

function serializeClinic(clinic) {
  const value = clinic.get ? clinic.get({ plain: true }) : clinic;
  return {
    id: value.id,
    name: value.name,
    location: value.location,
    contact: {
      phone: value.contactPhone,
      email: value.contactEmail,
    },
    timezone: value.timezone,
    appointmentDuration: value.appointmentDuration,
    active: value.active,
  };
}

function closureBlocksDay(date, closure) {
  if (closure.date !== date) return false;
  return !closure.startTime || !closure.endTime;
}

export async function buildAvailability(clinic, from, to, options = {}) {
  const startDate = parseDate(from, "from");
  const endDate = parseDate(to, "to");
  const dayCount = moment(endDate).diff(moment(startDate), "days") + 1;
  if (dayCount <= 0 || dayCount > 62) {
    throw Object.assign(new Error("The availability range must be between 1 and 62 days."), {
      status: 400,
    });
  }
  if (!moment.tz.zone(clinic.timezone)) {
    throw Object.assign(new Error(`Clinic ${clinic.name} has an invalid timezone.`), {
      status: 422,
    });
  }

  const [schedules, closures, appointments] = await Promise.all([
    ClinicSchedule.findAll({
      where: { clinicId: clinic.id, isOpen: true },
      order: [["dayOfWeek", "ASC"]],
      transaction: options.transaction,
    }),
    ClinicClosure.findAll({
      where: { clinicId: clinic.id, date: { [Op.between]: [startDate, endDate] } },
      order: [["date", "ASC"]],
      transaction: options.transaction,
    }),
    Appointment.findAll({
      where: {
        clinicId: clinic.id,
        startsAt: {
          [Op.gte]: localDateTime(startDate, "00:00", clinic.timezone).toDate(),
          [Op.lt]: localDateTime(endDate, "00:00", clinic.timezone)
            .add(1, "day")
            .toDate(),
        },
        status: { [Op.notIn]: INACTIVE_STATUSES },
      },
      order: [["startsAt", "ASC"]],
      transaction: options.transaction,
      ...(options.lock ? { lock: options.transaction.LOCK.UPDATE } : {}),
    }),
  ]);

  const scheduleMap = new Map(schedules.map((schedule) => [schedule.dayOfWeek, schedule]));
  const closureList = closures.map((closure) => closure.get({ plain: true }));
  const appointmentList = appointments.map((appointment) =>
    appointment.get({ plain: true }),
  );
  const days = [];

  for (
    let dateCursor = moment(startDate, "YYYY-MM-DD");
    dateCursor.isSameOrBefore(moment(endDate, "YYYY-MM-DD"), "day");
    dateCursor.add(1, "day")
  ) {
    const date = dateCursor.format("YYYY-MM-DD");
    const schedule = scheduleMap.get(dateCursor.day());
    const dayClosures = closureList.filter((closure) => closure.date === date);
    const fullyClosed = dayClosures.find((closure) => closureBlocksDay(date, closure));

    if (!schedule || fullyClosed || !validateTimeRange(schedule.openingTime, schedule.closingTime)) {
      days.push({
        date,
        status: "unavailable",
        reason: fullyClosed?.reason || (schedule ? "Invalid operating schedule." : "Clinic is closed."),
        slots: [],
        availableCount: 0,
        bookedCount: 0,
        pendingCount: 0,
      });
      continue;
    }

    const duration = Number(schedule.appointmentDuration || clinic.appointmentDuration || 30);
    if (!Number.isInteger(duration) || duration < 5 || duration > 480) {
      days.push({
        date,
        status: "unavailable",
        reason: "Invalid appointment duration.",
        slots: [],
        availableCount: 0,
        bookedCount: 0,
        pendingCount: 0,
      });
      continue;
    }
    const opening = localDateTime(date, schedule.openingTime, clinic.timezone);
    const closing = localDateTime(date, schedule.closingTime, clinic.timezone);
    const blocks = [];
    if (validateTimeRange(schedule.breakStart, schedule.breakEnd)) {
      blocks.push({
        start: localDateTime(date, schedule.breakStart, clinic.timezone).toDate(),
        end: localDateTime(date, schedule.breakEnd, clinic.timezone).toDate(),
        reason: "Break time",
        type: "break",
      });
    }
    for (const closure of dayClosures) {
      if (closure.startTime && closure.endTime) {
        blocks.push({
          start: localDateTime(date, closure.startTime, clinic.timezone).toDate(),
          end: localDateTime(date, closure.endTime, clinic.timezone).toDate(),
          reason: closure.reason,
          type: closure.type,
        });
      }
    }

    const slots = [];
    for (
      let cursor = opening.clone();
      cursor.clone().add(duration, "minutes").isSameOrBefore(closing);
      cursor.add(duration, "minutes")
    ) {
      const slotStart = cursor.toDate();
      const slotEnd = cursor.clone().add(duration, "minutes").toDate();
      const blocked = blocks.find((block) =>
        rangesOverlap(slotStart, slotEnd, block.start, block.end),
      );
      const appointment = appointmentList.find((item) => {
        const appointmentEnd =
          item.endsAt ||
          moment(item.startsAt).add(
            Number(schedule.appointmentDuration || clinic.appointmentDuration || 30),
            "minutes",
          ).toDate();
        return rangesOverlap(slotStart, slotEnd, new Date(item.startsAt), appointmentEnd);
      });

      const status = blocked
        ? "unavailable"
        : appointment
          ? appointmentStatus(appointment.status)
          : "available";
      slots.push({
        id: `${date}-${cursor.format("HH:mm")}`,
        startsAt: slotStart.toISOString(),
        endsAt: slotEnd.toISOString(),
        localTime: cursor.format("HH:mm"),
        durationMinutes: duration,
        status,
        reason: blocked?.reason || "",
        appointmentId: appointment?.id || null,
      });
    }

    const availableCount = slots.filter((slot) => slot.status === "available").length;
    const bookedCount = slots.filter((slot) => slot.status === "booked").length;
    const pendingCount = slots.filter((slot) => slot.status === "pending").length;
    days.push({
      date,
      status:
        availableCount > 0 && (bookedCount > 0 || pendingCount > 0)
          ? "partial"
          : availableCount > 0
            ? "available"
            : bookedCount > 0 || pendingCount > 0
              ? "booked"
              : "unavailable",
      slots,
      availableCount,
      bookedCount,
      pendingCount,
      operatingHours: {
        openingTime: schedule.openingTime,
        closingTime: schedule.closingTime,
        breakStart: schedule.breakStart,
        breakEnd: schedule.breakEnd,
      },
    });
  }

  return {
    clinic: serializeClinic(clinic),
    from: startDate,
    to: endDate,
    timezone: clinic.timezone,
    days,
  };
}

// Looks up real-time open slots for one clinic/date, for the admin calendar and
// for the AI assistant's check_appointment_availability tool on phone calls.
export async function listAvailableSlots(clinicId, date) {
  const clinic = await Clinic.findByPk(clinicId);
  if (!clinic || !clinic.active) {
    throw Object.assign(new Error("Clinic not found."), { status: 404 });
  }
  const localDate = parseDate(date, "date");
  const availability = await buildAvailability(clinic, localDate, localDate);
  const day = availability.days[0];
  return {
    clinic: serializeClinic(clinic),
    date: localDate,
    status: day?.status || "unavailable",
    reason: day?.reason || "",
    availableTimes: (day?.slots || [])
      .filter((slot) => slot.status === "available")
      .map((slot) => slot.localTime),
  };
}

// Converts a clinic-local date/time into an absolute ISO timestamp, or null if either
// is malformed or the clinic's timezone is invalid.
export function localDateTimeToISO(date, time, timezone) {
  if (!DATE_PATTERN.test(String(date || "")) || !TIME_PATTERN.test(String(time || ""))) {
    return null;
  }
  if (!moment.tz.zone(timezone)) {
    return null;
  }
  const value = localDateTime(date, time, timezone);
  return value.isValid() ? value.toDate().toISOString() : null;
}

// Reserves an open slot for a clinic, re-checking availability under a row lock to
// avoid double-booking. Used by both the admin calendar and the AI phone/voice
// assistant's book_appointment tool.
export async function bookAppointmentSlot(
  clinicId,
  startsAtISO,
  { patientName, contactPhone, visitType, notes, callId } = {},
) {
  const startsAt = moment(startsAtISO, moment.ISO_8601, true);
  if (!patientName || !contactPhone || !startsAt.isValid()) {
    throw Object.assign(
      new Error("Patient name, contact phone, and a valid appointment time are required."),
      { status: 400 },
    );
  }

  return sequelize.transaction(async (transaction) => {
    const clinic = await Clinic.findByPk(clinicId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!clinic || !clinic.active) {
      throw Object.assign(new Error("Clinic not found."), { status: 404 });
    }
    const localDate = startsAt.tz(clinic.timezone).format("YYYY-MM-DD");
    const availability = await buildAvailability(clinic, localDate, localDate, {
      transaction,
      lock: true,
    });
    const slot = availability.days[0]?.slots.find(
      (candidate) =>
        candidate.startsAt === startsAt.toDate().toISOString() &&
        candidate.status === "available",
    );
    if (!slot) {
      throw Object.assign(
        new Error("This appointment time is no longer available. Choose another time."),
        { status: 409 },
      );
    }
    return Appointment.create(
      {
        clinicId: clinic.id,
        callId: callId || null,
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
        patientName,
        contactPhone,
        visitType: visitType || "Appointment",
        requestedTime: `${localDate} ${moment(slot.startsAt).tz(clinic.timezone).format("HH:mm")}`,
        notes: notes || "",
        status: "Pending",
      },
      { transaction },
    );
  });
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

export function registerClinicAvailabilityRoutes(
  app,
  { requireAuth, requireDatabase },
) {
  app.get(
    "/api/clinics",
    requireAuth,
    asyncRoute(async (_req, res) => {
      if (!requireDatabase(res)) return;
      const clinics = await Clinic.findAll({
        where: { active: true },
        order: [["name", "ASC"]],
      });
      res.json(clinics.map(serializeClinic));
    }),
  );

  app.get(
    "/api/clinics/:clinicId/schedules",
    requireAuth,
    asyncRoute(async (req, res) => {
      if (!requireDatabase(res)) return;
      const clinic = await Clinic.findByPk(req.params.clinicId, {
        include: [
          { model: ClinicSchedule, as: "schedules", order: [["dayOfWeek", "ASC"]] },
          { model: ClinicClosure, as: "closures", order: [["date", "ASC"]] },
        ],
      });
      if (!clinic) return res.status(404).json({ message: "Clinic not found." });
      res.json({
        clinic: serializeClinic(clinic),
        schedules: clinic.schedules,
        closures: clinic.closures,
      });
    }),
  );

  const availabilityHandler = asyncRoute(async (req, res) => {
    if (!requireDatabase(res)) return;
    const clinicId = req.query.clinicId || req.params.clinicId;
    const clinic = await Clinic.findByPk(clinicId);
    if (!clinic || !clinic.active) {
      return res.status(404).json({ message: "Clinic not found." });
    }
    const date = req.query.date ? parseDate(req.query.date, "date") : undefined;
    const from = req.query.from || date;
    const to = req.query.to || date;
    if (!from || !to) {
      return res
        .status(400)
        .json({ message: "Provide a date or a from/to date range." });
    }
    res.json(await buildAvailability(clinic, from, to));
  });

  app.get("/api/clinics/:clinicId/availability", requireAuth, availabilityHandler);
  app.get("/api/availability", requireAuth, availabilityHandler);

  app.get(
    "/api/clinics/:clinicId/appointments",
    requireAuth,
    asyncRoute(async (req, res) => {
      if (!requireDatabase(res)) return;
      const clinic = await Clinic.findByPk(req.params.clinicId);
      if (!clinic) return res.status(404).json({ message: "Clinic not found." });
      const from = parseDate(req.query.from, "from");
      const to = parseDate(req.query.to, "to");
      const appointments = await Appointment.findAll({
        where: {
          clinicId: clinic.id,
          startsAt: {
            [Op.gte]: localDateTime(from, "00:00", clinic.timezone).toDate(),
            [Op.lt]: localDateTime(to, "00:00", clinic.timezone)
              .add(1, "day")
              .toDate(),
          },
        },
        order: [["startsAt", "ASC"]],
      });
      res.json(appointments);
    }),
  );

  app.post(
    "/api/clinics/:clinicId/appointments",
    requireAuth,
    asyncRoute(async (req, res) => {
      if (!requireDatabase(res)) return;
      const appointment = await bookAppointmentSlot(req.params.clinicId, req.body?.startsAt, {
        patientName: String(req.body?.patientName || "").trim(),
        contactPhone: String(req.body?.contactPhone || "").trim(),
        visitType: String(req.body?.visitType || "Appointment").trim(),
        notes: String(req.body?.notes || "").trim(),
      });

      res.status(201).json({
        message: "Appointment time reserved and is awaiting confirmation.",
        appointment,
      });
    }),
  );

  app.use((error, _req, res, next) => {
    if (error?.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  });
}
