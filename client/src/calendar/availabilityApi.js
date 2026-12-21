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

export async function fetchProviders(apiFetch, clinicId) {
  const query = clinicId ? `?${new URLSearchParams({ clinicId })}` : "";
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

export async function fetchPublicClinics() {
  return publicJson("/clinics");
}

export async function fetchPublicProviders(clinicId) {
  return publicJson(`/clinics/${encodeURIComponent(clinicId)}/providers`);
}

export async function fetchPublicAvailability(clinicId, providerId, date) {
  const query = new URLSearchParams({ providerId, date });
  return publicJson(`/clinics/${encodeURIComponent(clinicId)}/availability?${query}`);
}

export async function submitPublicBooking(clinicId, payload) {
  return publicJson(`/clinics/${encodeURIComponent(clinicId)}/appointments`, {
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
