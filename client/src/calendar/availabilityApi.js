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

export async function fetchAvailability(
  apiFetch,
  clinicId,
  from,
  to,
  signal,
) {
  const query = new URLSearchParams({ from, to });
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
