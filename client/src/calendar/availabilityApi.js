async function responseJson(response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.message || "The availability request failed.");
  }
  return body;
}

export async function fetchClinics(apiFetch) {
  return responseJson(await apiFetch("/api/clinics"));
}

export async function fetchProviders(apiFetch, clinicId, { bookableOnly = false } = {}) {
  const params = {};
  if (clinicId) params.clinicId = clinicId;
  if (bookableOnly) params.bookableOnly = "1";
  const query = Object.keys(params).length ? `?${new URLSearchParams(params)}` : "";
  return responseJson(await apiFetch(`/api/providers${query}`));
}

export async function fetchPendingAppointments(apiFetch) {
  return responseJson(await apiFetch("/api/appointments?status=pending"));
}

export async function decideAppointment(apiFetch, appointmentId, decision, decisionNote = "") {
  return responseJson(
    await apiFetch(`/api/appointments/${encodeURIComponent(appointmentId)}/decision`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision, decisionNote }),
    }),
  );
}

export async function fetchAvailability(
  apiFetch,
  clinicId,
  from,
  to,
  signal,
  providerId,
) {
  const query = new URLSearchParams({ from, to });
  if (providerId) query.set("providerId", providerId);
  return responseJson(
    await apiFetch(
      `/api/clinics/${encodeURIComponent(clinicId)}/availability?${query}`,
      { signal },
    ),
  );
}

export async function reserveAppointment(apiFetch, clinicId, payload) {
  return responseJson(
    await apiFetch(`/api/clinics/${clinicId}/appointments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
}

// Public booking page: no login, so these use plain fetch instead of apiFetch.
async function publicJson(path, options) {
  return responseJson(await fetch(`/api/public${path}`, options));
}

function workspaceQuery(workspaceSlug) {
  return workspaceSlug
    ? `?${new URLSearchParams({ workspace: workspaceSlug })}`
    : "";
}

export async function fetchPublicClinics(workspaceSlug) {
  return publicJson(`/clinics${workspaceQuery(workspaceSlug)}`);
}

export async function fetchPublicProviders(clinicId, workspaceSlug) {
  return publicJson(`/clinics/${encodeURIComponent(clinicId)}/providers${workspaceQuery(workspaceSlug)}`);
}

export async function fetchPublicAvailability(clinicId, providerId, date, workspaceSlug) {
  const query = new URLSearchParams({ providerId, date });
  if (workspaceSlug) query.set("workspace", workspaceSlug);
  return publicJson(`/clinics/${encodeURIComponent(clinicId)}/availability?${query}`);
}

export async function submitPublicBooking(clinicId, payload, workspaceSlug) {
  return publicJson(`/clinics/${encodeURIComponent(clinicId)}/appointments${workspaceQuery(workspaceSlug)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

// Signed-in clients book and list only their own appointments.
export async function submitClientBooking(apiFetch, clinicId, payload) {
  return responseJson(
    await apiFetch(`/api/client/clinics/${encodeURIComponent(clinicId)}/appointments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );
}

export async function fetchClientAppointments(apiFetch) {
  return responseJson(await apiFetch("/api/client/appointments"));
}

async function sendJson(apiFetch, path, method, body) {
  const options = { method };
  if (body !== undefined) {
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(body);
  }
  return responseJson(await apiFetch(path, options));
}

export async function fetchClinicSchedules(apiFetch, clinicId) {
  return sendJson(apiFetch, `/api/clinics/${encodeURIComponent(clinicId)}/schedules`, "GET");
}

export async function saveClinicSchedules(apiFetch, clinicId, days) {
  return sendJson(apiFetch, `/api/clinics/${encodeURIComponent(clinicId)}/schedules`, "PUT", { days });
}

export async function fetchProviderSchedule(apiFetch, providerId) {
  return sendJson(apiFetch, `/api/providers/${encodeURIComponent(providerId)}/schedule`, "GET");
}

export async function saveProviderSchedule(apiFetch, providerId, days) {
  return sendJson(apiFetch, `/api/providers/${encodeURIComponent(providerId)}/schedule`, "PUT", { days });
}

export async function fetchCalendarEntries(apiFetch, clinicId, from, to) {
  const query = new URLSearchParams({ from, to });
  return sendJson(apiFetch, `/api/clinics/${encodeURIComponent(clinicId)}/calendar?${query}`, "GET");
}

export async function createClosure(apiFetch, clinicId, payload) {
  return sendJson(apiFetch, `/api/clinics/${encodeURIComponent(clinicId)}/closures`, "POST", payload);
}

export async function updateClosure(apiFetch, closureId, payload) {
  return sendJson(apiFetch, `/api/closures/${encodeURIComponent(closureId)}`, "PUT", payload);
}

export async function deleteClosure(apiFetch, closureId) {
  return sendJson(apiFetch, `/api/closures/${encodeURIComponent(closureId)}`, "DELETE");
}

export async function createCalendarEvent(apiFetch, clinicId, payload) {
  return sendJson(apiFetch, `/api/clinics/${encodeURIComponent(clinicId)}/events`, "POST", payload);
}

export async function updateCalendarEvent(apiFetch, eventId, payload) {
  return sendJson(apiFetch, `/api/events/${encodeURIComponent(eventId)}`, "PUT", payload);
}

export async function deleteCalendarEvent(apiFetch, eventId) {
  return sendJson(apiFetch, `/api/events/${encodeURIComponent(eventId)}`, "DELETE");
}
