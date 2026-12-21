import moment from "moment-timezone";
import { STAFF_ROLES } from "./auth.js";
import {
  Appointment,
  Clinic,
  ClinicClosure,
  ClinicSchedule,
  Op,
  Provider,
  User,
  sequelize,
} from "./db.js";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const INACTIVE_STATUSES = [
  "Cancelled",
  "Canceled",
  "Completed",
  "Declined",
  "No-show",
  "No Show",
  "cancelled",
  "canceled",
  "completed",
  "declined",
  "no-show",
];
const PENDING_STATUSES = ["Pending", "Requested", "pending", "requested"];
const LIMITS = { patientName: 160, contactPhone: 40, visitType: 80, notes: 1000, decisionNote: 500 };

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

// A doctor's calendar is blocked by their own appointments and by unassigned ones
// (e.g. phone bookings), so an unassigned booking can never be double-booked.
function providerScope(providerId) {
  if (!providerId) return {};
  return { [Op.or]: [{ providerId }, { providerId: null }] };
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function findActiveClinic(clinicId) {
  const id = Number(clinicId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const clinic = await Clinic.findByPk(id);
  return clinic?.active ? clinic : null;
}

// A doctor can only be booked if they have an active doctor login to approve requests.
async function findBookableProvider(clinicId, providerId) {
  const id = Number(providerId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const approver = await User.findOne({
    where: { role: "doctor", active: true, providerId: id },
  });
  if (!approver) return null;
  return Provider.findOne({ where: { id, clinicId } });
}

function readBookingInput(body) {
  const input = {
    patientName: String(body?.patientName || "").trim(),
    contactPhone: String(body?.contactPhone || "").trim(),
    visitType: String(body?.visitType || "Appointment").trim(),
    notes: String(body?.notes || "").trim(),
  };
  if (!input.patientName || !input.contactPhone) {
    throw httpError(400, "Patient name and contact phone are required.");
  }
  for (const [field, max] of Object.entries(LIMITS)) {
    if (input[field] && input[field].length > max) {
      throw httpError(400, `${field} must be ${max} characters or fewer.`);
    }
  }
  return input;
}

// Fixed-window in-memory limiter for public endpoints. It is per process only.
export function createRateLimiter({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    if (hits.size > 5000) {
      for (const [key, entry] of hits) {
        if (entry.resetAt <= now) hits.delete(key);
      }
    }
    const key = req.ip || "unknown";
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      res.set("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ message: "Too many requests. Please try again later." });
    }
    next();
  };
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
        ...providerScope(options.providerId),
      },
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
  { patientName, contactPhone, visitType, notes, callId, providerId, userId } = {},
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
    if (providerId) {
      const provider = await Provider.findOne({
        where: { id: providerId, clinicId: clinic.id },
        transaction,
      });
      if (!provider) {
        throw Object.assign(new Error("Choose a doctor who works at this clinic."), {
          status: 400,
        });
      }
    }
    const localDate = startsAt.tz(clinic.timezone).format("YYYY-MM-DD");
    const availability = await buildAvailability(clinic, localDate, localDate, {
      transaction,
      lock: true,
      providerId: providerId || null,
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
        providerId: providerId || null,
        userId: userId || null,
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
  { requireAuth, requireRole, requireDatabase },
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
    let providerId;
    if (req.query.providerId) {
      const provider = await findBookableProvider(clinic.id, req.query.providerId);
      if (!provider) throw httpError(400, "Choose a doctor for this clinic.");
      providerId = provider.id;
    }
    res.json(await buildAvailability(clinic, from, to, { providerId }));
  });

  app.get("/api/clinics/:clinicId/availability", requireAuth, availabilityHandler);
  app.get("/api/availability", requireAuth, availabilityHandler);

  app.get(
    "/api/clinics/:clinicId/appointments",
    requireAuth,
    requireRole(...STAFF_ROLES),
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
    requireRole(...STAFF_ROLES),
    asyncRoute(async (req, res) => {
      if (!requireDatabase(res)) return;
      const provider = await findBookableProvider(req.params.clinicId, req.body?.providerId);
      if (!provider) {
        throw httpError(400, "Choose a doctor with an active account for this clinic.");
      }
      const appointment = await bookAppointmentSlot(req.params.clinicId, req.body?.startsAt, {
        ...readBookingInput(req.body),
        providerId: provider.id,
      });

      res.status(201).json({
        message: "Appointment time reserved and is awaiting doctor approval.",
        appointment,
      });
    }),
  );

  // Clients book and view only their own appointments.
  app.post(
    "/api/client/clinics/:clinicId/appointments",
    requireAuth,
    requireRole("client"),
    asyncRoute(async (req, res) => {
      if (!requireDatabase(res)) return;
      const clinic = await findActiveClinic(req.params.clinicId);
      if (!clinic) throw httpError(404, "Clinic not found.");
      const provider = await findBookableProvider(clinic.id, req.body?.providerId);
      if (!provider) throw httpError(400, "Choose a doctor for this clinic.");
      const appointment = await bookAppointmentSlot(clinic.id, req.body?.startsAt, {
        ...readBookingInput(req.body),
        providerId: provider.id,
        userId: req.user.id,
      });
      res.status(201).json({
        message: "Your request was sent to the doctor for approval.",
        appointment,
      });
    }),
  );

  app.get(
    "/api/client/appointments",
    requireAuth,
    requireRole("client"),
    asyncRoute(async (req, res) => {
      if (!requireDatabase(res)) return;
      const appointments = await Appointment.findAll({
        where: { userId: req.user.id },
        include: [
          { model: Provider, attributes: ["id", "name"] },
          { model: Clinic, attributes: ["id", "name", "timezone"] },
        ],
        order: [["startsAt", "DESC"]],
        limit: 100,
      });
      res.json(appointments);
    }),
  );

  app.get(
    "/api/providers",
    requireAuth,
    asyncRoute(async (req, res) => {
      if (!requireDatabase(res)) return;
      const where = req.query.clinicId ? { clinicId: req.query.clinicId } : {};
      const providers = await Provider.findAll({
        where,
        include: [{ model: Clinic, attributes: ["id", "name"] }],
        order: [["name", "ASC"]],
      });
      res.json(providers);
    }),
  );

  app.post(
    "/api/providers",
    requireAuth,
    requireRole("admin"),
    asyncRoute(async (req, res) => {
      if (!requireDatabase(res)) return;
      const name = String(req.body?.name || "").trim();
      const clinic = await findActiveClinic(req.body?.clinicId);
      if (!name || !clinic) {
        throw httpError(400, "A doctor name and an active clinic are required.");
      }
      const provider = await Provider.create({
        name,
        specialty: String(req.body?.specialty || "").trim(),
        clinicId: clinic.id,
      });
      res.status(201).json(provider);
    }),
  );

  app.get(
    "/api/appointments",
    requireAuth,
    requireRole("admin", "staff", "doctor"),
    asyncRoute(async (req, res) => {
      if (!requireDatabase(res)) return;
      const where = {};
      if (String(req.query.status || "").toLowerCase() === "pending") {
        where.status = { [Op.in]: PENDING_STATUSES };
      }
      if (req.user.role === "doctor") {
        if (!req.user.providerId) return res.json([]);
        where.providerId = req.user.providerId;
      }
      const appointments = await Appointment.findAll({
        where,
        include: [
          { model: Provider, attributes: ["id", "name"] },
          { model: Clinic, attributes: ["id", "name", "timezone"] },
        ],
        order: [["startsAt", "ASC"]],
        limit: 200,
      });
      res.json(appointments);
    }),
  );

  // Only the assigned doctor can approve or decline, and only while the request is pending.
  app.patch(
    "/api/appointments/:appointmentId/decision",
    requireAuth,
    requireRole("doctor"),
    asyncRoute(async (req, res) => {
      if (!requireDatabase(res)) return;
      const decision = req.body?.decision;
      if (decision !== "confirm" && decision !== "decline") {
        throw httpError(400, 'Decision must be "confirm" or "decline".');
      }
      const decisionNote = String(req.body?.decisionNote || "").trim();
      if (decisionNote.length > LIMITS.decisionNote) {
        throw httpError(400, `decisionNote must be ${LIMITS.decisionNote} characters or fewer.`);
      }

      const appointment = await sequelize.transaction(async (transaction) => {
        const current = await Appointment.findByPk(req.params.appointmentId, {
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        if (!current) throw httpError(404, "Appointment not found.");
        if (!req.user.providerId || current.providerId !== req.user.providerId) {
          throw httpError(403, "This appointment is assigned to a different doctor.");
        }
        if (!PENDING_STATUSES.includes(current.status)) {
          throw httpError(409, "Only pending appointment requests can be decided.");
        }
        await current.update(
          {
            status: decision === "confirm" ? "Confirmed" : "Declined",
            decidedAt: new Date(),
            decisionNote,
          },
          { transaction },
        );
        return current;
      });

      res.json({
        message: decision === "confirm" ? "Appointment confirmed." : "Appointment declined.",
        appointment,
      });
    }),
  );

  // Public booking page routes. They take no login, are rate limited, and expose only
  // what a patient needs to choose a time.
  const publicReadLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 300 });
  const publicBookingLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10 });

  app.get(
    "/api/public/clinics",
    publicReadLimiter,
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
    "/api/public/clinics/:clinicId/providers",
    publicReadLimiter,
    asyncRoute(async (req, res) => {
      if (!requireDatabase(res)) return;
      const clinic = await findActiveClinic(req.params.clinicId);
      if (!clinic) throw httpError(404, "Clinic not found.");
      const approvers = await User.findAll({
        where: { role: "doctor", active: true, providerId: { [Op.ne]: null } },
        attributes: ["providerId"],
      });
      const providers = await Provider.findAll({
        where: {
          clinicId: clinic.id,
          id: approvers.map((user) => user.providerId),
        },
        attributes: ["id", "name", "specialty"],
        order: [["name", "ASC"]],
      });
      res.json(providers);
    }),
  );

  app.get(
    "/api/public/clinics/:clinicId/availability",
    publicReadLimiter,
    asyncRoute(async (req, res) => {
      if (!requireDatabase(res)) return;
      const clinic = await findActiveClinic(req.params.clinicId);
      if (!clinic) throw httpError(404, "Clinic not found.");
      const provider = await findBookableProvider(clinic.id, req.query.providerId);
      if (!provider) throw httpError(400, "Choose a doctor for this clinic.");
      const from = req.query.date || req.query.from;
      const to = req.query.date || req.query.to || from;
      if (!from || !to) throw httpError(400, "Provide a date or a from/to date range.");

      const availability = await buildAvailability(clinic, from, to, { providerId: provider.id });
      res.json({
        ...availability,
        provider: { id: provider.id, name: provider.name, specialty: provider.specialty },
        days: availability.days.map((day) => ({
          ...day,
          slots: day.slots.map(({ appointmentId, ...slot }) => slot),
        })),
      });
    }),
  );

  app.post(
    "/api/public/clinics/:clinicId/appointments",
    publicBookingLimiter,
    asyncRoute(async (req, res) => {
      if (!requireDatabase(res)) return;
      const clinic = await findActiveClinic(req.params.clinicId);
      if (!clinic) throw httpError(404, "Clinic not found.");
      const provider = await findBookableProvider(clinic.id, req.body?.providerId);
      if (!provider) throw httpError(400, "Choose a doctor for this clinic.");

      const appointment = await bookAppointmentSlot(clinic.id, req.body?.startsAt, {
        ...readBookingInput(req.body),
        providerId: provider.id,
      });
      res.status(201).json({
        message: "Your request was sent to the doctor for approval. You will be contacted once it is decided.",
        appointment: {
          id: appointment.id,
          startsAt: appointment.startsAt,
          endsAt: appointment.endsAt,
          status: appointment.status,
          doctor: provider.name,
        },
      });
    }),
  );

  app.use((error, _req, res, next) => {
    if (error?.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  });
}

