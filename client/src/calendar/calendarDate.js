export function toDateKey(value) {
  const date = value instanceof Date ? value : new Date(`${value}T12:00:00`);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function fromDateKey(value) {
  return new Date(`${value}T12:00:00`);
}

export function addDays(date, amount) {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

export function startOfWeek(date) {
  const next = new Date(date);
  next.setDate(next.getDate() - next.getDay());
  next.setHours(12, 0, 0, 0);
  return next;
}

export function startOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1, 12);
}

export function monthGrid(date) {
  const start = startOfWeek(startOfMonth(date));
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}

export function weekGrid(date) {
  const start = startOfWeek(date);
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

export function displayDate(value, options = {}) {
  return fromDateKey(value).toLocaleDateString(undefined, {
    weekday: options.weekday,
    month: options.month || "short",
    day: "numeric",
  });
}

export function clinicToday(timezone) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  } catch {
    return toDateKey(new Date());
  }
}

export function formatTime(time, timezone) {
  if (!time) return "";
  try {
    return new Date(time).toLocaleTimeString([], {
      timeZone: timezone,
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return time.slice(11, 16);
  }
}
