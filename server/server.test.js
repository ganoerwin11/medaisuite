import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { createRateLimiter, resolveDayHours } from "./clinicAvailability.js";
import {
  STAFF_ROLES,
  createAuthMiddleware,
  createLoginRateLimiter,
  signToken,
  validateAuthEnvironment,
  verifyToken,
} from "./auth.js";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-only-jwt-secret-with-enough-length";
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "TestOnlyPassword123!";
const {
  app,
  buildConversationTwiml,
  buildRealtimeVoiceSession,
  cloneConversationState,
  conversationConfiguration,
  generateVoiceChatIntro,
  lockAssignedLanguage,
  normalizeSdpOffer,
  runAppointmentTool,
  twilioSpeechLanguage,
  validateTimeRange,
  voiceAppointmentInstructions,
} = await import("./server.js");
const { localDateTimeToISO } = await import("./clinicAvailability.js");
const {
  decryptWorkspaceSecret,
  encryptWorkspaceSecret,
} = await import("./workspaceSecrets.js");
const {
  Clinic,
  User,
  WORKSPACES_ENABLED,
  WorkspaceMembership,
  runWithWorkspace,
  workspacesEnabled,
} = await import("./db.js");

const DEMO_ADMIN_EMAIL = process.env.ADMIN_EMAIL || "admin@clinic.local";
const DEMO_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "ChangeMe123!";

async function withServer(callback) {
  const server = app.listen(0);
  const port = server.address().port;
  try {
    await callback(port);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

async function login(port) {
  const response = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: DEMO_ADMIN_EMAIL, password: DEMO_ADMIN_PASSWORD }),
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  return body.token;
}

test("health endpoint responds with ok status", async () => {
  await withServer(async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.status, "ok");
  });
});

test("workspace registration is exposed only when workspace mode is enabled", async () => {
  await withServer(async (port) => {
    const configResponse = await fetch(`http://127.0.0.1:${port}/api/auth/config`);
    assert.equal(configResponse.status, 200);
    assert.equal((await configResponse.json()).workspacesEnabled, WORKSPACES_ENABLED);

    const response = await fetch(`http://127.0.0.1:${port}/api/workspaces/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceName: "Example", fullName: "Admin", email: "admin@example.com", password: "password123" }),
    });
    assert.equal(response.status, WORKSPACES_ENABLED ? 503 : 404);
  });
});

test("login succeeds with the demo admin credentials and exposes the session via /api/auth/me", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    assert.ok(token);

    const meResponse = await fetch(`http://127.0.0.1:${port}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meResponse.status, 200);
    const me = await meResponse.json();
    assert.equal(me.email, DEMO_ADMIN_EMAIL);
    assert.equal(me.role, "admin");
    assert.equal(me.passwordHash, undefined);
    assert.ok(Array.isArray(me.workspaces));
  });
});

test("session tokens carry the selected workspace membership role", () => {
  const token = signToken(
    { id: 41, email: "shared@example.com", role: "admin", workspaceId: 17 },
    { role: "doctor", providerId: 92, workspaceId: 29 },
  );
  const payload = verifyToken(token);
  assert.equal(payload.role, "doctor");
  assert.equal(payload.providerId, 92);
  assert.equal(payload.workspaceId, 29);
});

test("login rejects incorrect credentials", async () => {
  await withServer(async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: DEMO_ADMIN_EMAIL, password: "wrong-password" }),
    });
    assert.equal(response.status, 401);
  });
});

test("protected endpoints require a valid bearer token", async () => {
  await withServer(async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/voice/twilio/status`);
    assert.equal(response.status, 401);

    const withBadToken = await fetch(`http://127.0.0.1:${port}/api/voice/twilio/status`, {
      headers: { Authorization: "Bearer not-a-real-token" },
    });
    assert.equal(withBadToken.status, 401);
  });
});

test("workspace switching requires an authenticated database session", async () => {
  await withServer(async (port) => {
    const anonymous = await fetch(`http://127.0.0.1:${port}/api/auth/workspace`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId: 29 }),
    });
    assert.equal(anonymous.status, 401);

    const token = await login(port);
    const response = await fetch(`http://127.0.0.1:${port}/api/auth/workspace`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ workspaceId: 29 }),
    });
    assert.equal(response.status, 503);
  });
});

test("Bearer token parsing accepts normal HTTP scheme casing", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    const response = await fetch(`http://127.0.0.1:${port}/api/voice/twilio/status`, {
      headers: { Authorization: `bearer  ${token}  ` },
    });
    assert.equal(response.status, 200);
  });
});

test("JWT signing and verification reject unsupported algorithms", () => {
  const user = { id: "test-user", email: "test@example.com", role: "admin" };
  const token = signToken(user);
  assert.equal(verifyToken(token).sub, "test-user");

  const forged = jwt.sign(
    { sub: "test-user", email: "test@example.com", role: "admin" },
    process.env.JWT_SECRET,
    { algorithm: "HS384" },
  );
  assert.throws(() => verifyToken(forged), /algorithm/i);
});

test("authentication environment rejects missing secrets", () => {
  assert.throws(
    () => validateAuthEnvironment({ NODE_ENV: "production", JWT_SECRET: "", ADMIN_PASSWORD: "" }),
    /JWT_SECRET/,
  );
  assert.throws(
    () =>
      validateAuthEnvironment({
        NODE_ENV: "production",
        JWT_SECRET: "configured-secret",
        ADMIN_PASSWORD: "",
      }),
    /ADMIN_PASSWORD/,
  );
  assert.equal(
    validateAuthEnvironment({
      NODE_ENV: "production",
      JWT_SECRET: "configured-secret",
      ADMIN_PASSWORD: "configured-password",
    }),
    true,
  );
});

test("workspace mode is enabled only by an explicit true setting", () => {
  assert.equal(workspacesEnabled({ WORKSPACES_ENABLED: "true" }), true);
  assert.equal(workspacesEnabled({ WORKSPACES_ENABLED: "false" }), false);
  assert.equal(workspacesEnabled({}), false);
});

test("workspace Twilio secrets are encrypted and authenticated", () => {
  const env = { WORKSPACE_SECRETS_KEY: "a".repeat(64) };
  const encrypted = encryptWorkspaceSecret("twilio-test-token", env);
  assert.notEqual(encrypted, "twilio-test-token");
  assert.equal(decryptWorkspaceSecret(encrypted, env), "twilio-test-token");
  assert.throws(
    () => decryptWorkspaceSecret(encrypted, { WORKSPACE_SECRETS_KEY: "b".repeat(64) }),
  );
  assert.throws(
    () => encryptWorkspaceSecret("twilio-test-token", {}),
    /WORKSPACE_SECRETS_KEY/,
  );
});

test("database queries are scoped to the active workspace", async () => {
  const firstQuery = { where: { active: true } };
  const secondQuery = { where: { active: true } };
  const updateQuery = { where: { id: 8 }, attributes: { name: "Updated clinic" } };
  const userQuery = { where: { email: "shared@example.com" } };
  const membershipQuery = { where: { userId: 8 } };

  await runWithWorkspace(17, () => Clinic.runHooks("beforeFind", firstQuery));
  await runWithWorkspace(29, () => Clinic.runHooks("beforeFind", secondQuery));
  await runWithWorkspace(17, () => Clinic.runHooks("beforeBulkUpdate", updateQuery));
  await runWithWorkspace(17, () => User.runHooks("beforeFind", userQuery));
  await runWithWorkspace(29, () => WorkspaceMembership.runHooks("beforeFind", membershipQuery));

  assert.deepEqual(firstQuery.where, { active: true, workspaceId: 17 });
  assert.deepEqual(secondQuery.where, { active: true, workspaceId: 29 });
  assert.deepEqual(updateQuery.where, { id: 8, workspaceId: 17 });
  assert.equal(updateQuery.attributes.workspaceId, 17);
  assert.deepEqual(userQuery.where, { email: "shared@example.com" });
  assert.deepEqual(membershipQuery.where, { userId: 8, workspaceId: 29 });
});

test("login rate limiter blocks repeated attempts and supplies Retry-After", () => {
  const limiter = createLoginRateLimiter({ windowMs: 60_000, max: 2 });
  const req = { ip: "127.0.0.2", body: { email: "limited@example.com" } };
  let statuses = [];
  let finishHandler;
  const run = () =>
    limiter(req, {
      set() {},
      status(code) {
        statuses.push(code);
        return { json() {} };
      },
      once(_event, handler) {
        finishHandler = handler;
      },
      statusCode: 401,
    }, () => {});

  run();
  finishHandler?.();
  run();
  finishHandler?.();
  run();
  assert.deepEqual(statuses, [429]);
});

test("error logs require admin authentication", async () => {
  await withServer(async (port) => {
    const anonymous = await fetch(`http://127.0.0.1:${port}/api/error-logs`);
    assert.equal(anonymous.status, 401);

    const token = await login(port);
    const response = await fetch(`http://127.0.0.1:${port}/api/error-logs`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    assert.ok(Array.isArray(await response.json()));
  });
});

test("twilio status endpoint is present and responds with configuration info", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    const response = await fetch(`http://127.0.0.1:${port}/api/voice/twilio/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(typeof body.configured, "boolean");
    assert.ok(
      body.phoneNumber === null || typeof body.phoneNumber === "string",
    );
    assert.ok(body.webhookUrl === null || typeof body.webhookUrl === "string");
    assert.equal(typeof body.authTokenConfigured, "boolean");
    assert.equal(Object.hasOwn(body, "authToken"), false);
    assert.equal(Object.hasOwn(body, "authTokenEncrypted"), false);
  });
});

test("workspace Twilio settings are restricted to admins and require PostgreSQL", async () => {
  await withServer(async (port) => {
    const anonymous = await fetch(`http://127.0.0.1:${port}/api/voice/twilio/settings`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountSid: "AC123456", authToken: "secret" }),
    });
    assert.equal(anonymous.status, 401);

    const token = await login(port);
    const response = await fetch(`http://127.0.0.1:${port}/api/voice/twilio/settings`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ accountSid: "AC123456", authToken: "secret" }),
    });
    assert.equal(response.status, 503);
  });
});

test("recent calls endpoint returns saved call records for staff", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    const response = await fetch(`http://127.0.0.1:${port}/api/calls`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    assert.equal(response.status, 200);
    const calls = await response.json();
    assert.ok(Array.isArray(calls));
    assert.ok(calls.some((call) => call.id === "call-1001"));
  });
});

test("receptionist settings reject invalid business hours and clinic lists", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    for (const body of [
      { hoursStart: "17:00", hoursEnd: "08:00" },
      { hoursStart: "8am", hoursEnd: "17:00" },
      { clinics: [] },
    ]) {
      const response = await fetch(
        `http://127.0.0.1:${port}/api/receptionist/settings`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(body),
        },
      );
      assert.equal(response.status, 400);
    }
  });
});

test("Twilio incoming call webhook requires no database to respond with safe fallback", async () => {
  await withServer(async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/api/voice/twilio/incoming`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ From: "+15550001111", CallSid: "CA_test" }),
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") || "", /xml/);
    const body = await response.text();
    assert.match(body, /<Response>/);
  });
});

test("SDP offers are normalized to CRLF and retain a final line ending", () => {
  const offer = normalizeSdpOffer("v=0\no=- offer\nm=audio 9 UDP/TLS/RTP/SAVPF 111");
  assert.equal(offer, "v=0\r\no=- offer\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n");
  assert.equal(normalizeSdpOffer("  \r\n "), "");
  assert.equal(normalizeSdpOffer(null), "");
});

test("realtime voice sessions use the configured model and voice", () => {
  const session = buildRealtimeVoiceSession(
    { voice: "coral", language: "fil", instructions: "Use the saved VMA script." },
    { OPENAI_REALTIME_MODEL: "gpt-realtime-mini", OPENAI_VOICE: "alloy" },
  );

  assert.equal(session.type, "realtime");
  assert.equal(session.model, "gpt-realtime-mini");
  assert.equal(session.audio.output.voice, "coral");
  assert.equal(session.audio.input.transcription.language, "tl");
  assert.equal(session.audio.input.turn_detection.create_response, false);
  assert.equal(session.audio.input.turn_detection.threshold, 0.6);
  assert.equal(session.audio.input.turn_detection.prefix_padding_ms, 400);
  assert.equal(session.audio.input.turn_detection.silence_duration_ms, 1100);
  assert.equal(session.audio.input.turn_detection.interrupt_response, true);
  assert.match(session.audio.input.transcription.prompt, /only clear speech/i);
  assert.match(session.audio.input.transcription.prompt, /language code "tl"/i);
  assert.doesNotMatch(session.audio.input.transcription.prompt, /automatically detect/i);
  assert.match(session.audio.input.transcription.prompt, /do not translate/i);
  assert.match(session.audio.input.transcription.prompt, /do not.*switch languages/i);
  assert.match(session.audio.input.transcription.prompt, /empty transcript/i);
  assert.deepEqual(session.output_modalities, ["audio"]);
  assert.match(session.instructions, /Use the saved VMA script/);
  assert.match(session.instructions, /language code "fil"/i);
  assert.match(session.instructions, /do not switch to the user's language/i);
  assert.match(session.instructions, /even if the user asks you to/i);
  assert.match(session.instructions, /managed conversation/i);
});

test("conversation language remains locked after assistant configuration changes", () => {
  const state = lockAssignedLanguage(
    {},
    { language: "fil", voice: "coral" },
  );
  const updatedConfiguration = conversationConfiguration(
    { language: "es", voice: "alloy", model: "new-model" },
    state,
  );

  assert.equal(state.assignedLanguage, "fil");
  assert.equal(updatedConfiguration.language, "fil");
  assert.equal(updatedConfiguration.voice, "alloy");
  assert.equal(updatedConfiguration.model, "new-model");
  assert.equal(
    buildRealtimeVoiceSession(updatedConfiguration).audio.input.transcription.language,
    "tl",
  );
});

test("Twilio conversation prompts allow the caller to interrupt the assistant", () => {
  const twiml = buildConversationTwiml(
    "Hello! My name is Vanessa, and I’m your Virtual Assistant.",
    { baseUrl: "https://example.test", retry: 0, language: "tl-PH" },
  );

  assert.match(twiml, /bargeIn="true"/);
  assert.match(twiml, /<Gather[^>]*bargeIn="true"/);
  assert.match(twiml, /language="tl-PH"/);
  assert.match(twiml, /speechModel="phone_call"/);
  assert.match(twiml, /action="https:\/\/example\.test\/api\/voice\/twilio\/converse\?retry=0"/);
  assert.match(twiml, /<Say voice="alice">Hello! My name is Vanessa/);
});

test("Twilio speech recognition uses the assistant language", () => {
  assert.equal(twilioSpeechLanguage({ language: "fil" }), "tl-PH");
  assert.equal(twilioSpeechLanguage({ language: "en" }), "en-US");
  assert.equal(twilioSpeechLanguage({ language: "es" }), "es-MX");
  assert.equal(twilioSpeechLanguage({}), "en-US");
});

test("localDateTimeToISO converts a clinic-local date and time into an absolute timestamp", () => {
  const iso = localDateTimeToISO("2026-01-15", "09:30", "America/New_York");
  assert.equal(iso, new Date("2026-01-15T09:30:00-05:00").toISOString());
});

test("localDateTimeToISO returns null for an invalid date, time, or timezone", () => {
  assert.equal(localDateTimeToISO("01/15/2026", "09:30", "America/New_York"), null);
  assert.equal(localDateTimeToISO("2026-01-15", "9:30am", "America/New_York"), null);
  assert.equal(localDateTimeToISO("2026-01-15", "09:30", "Not/ARealZone"), null);
});

test("appointment tools report when no calendar database is connected", async () => {
  const result = await runAppointmentTool(
    "check_appointment_availability",
    JSON.stringify({ clinicName: "Sample Clinic", date: "2026-01-15" }),
  );
  assert.match(result.error, /appointment calendar is not available/i);
});

test("appointment tools reject malformed arguments instead of throwing", async () => {
  const result = await runAppointmentTool("book_appointment", "{not valid json");
  assert.match(result.error, /could not read the tool arguments/i);
});

test("appointment booking requires explicit caller confirmation", async () => {
  const result = await runAppointmentTool(
    "book_appointment",
    JSON.stringify({ callerConfirmed: false }),
  );
  assert.equal(result.booked, false);
  assert.match(result.error, /caller must explicitly confirm/i);
});

test("voice appointment instructions require availability checks and pending approval disclosure", () => {
  const instructions = voiceAppointmentInstructions();
  assert.match(instructions, /check the clinic's real availability/i);
  assert.match(instructions, /explicit confirmation/i);
  assert.match(instructions, /pending appointment request awaiting doctor approval/i);
});

test("voice introduction uses the configured assistant name and transcription disclosure", async () => {
  let request;
  const provider = {
    responses: {
      create: async (input) => {
        request = input;
        return {
          output_text:
            "Hi! I'm Amelia, your virtual assistant. This call is recorded via transcription. How may I help you today?",
        };
      },
    },
  };

  const introduction = await generateVoiceChatIntro(
    { language: "en", instructions: "Use a warm clinical tone." },
    "Amelia",
    provider,
  );

  assert.match(introduction, /Amelia/);
  assert.match(introduction, /recorded via transcription/i);
  assert.match(request.instructions, /assistant name "Amelia"/i);
  assert.match(request.instructions, /language code "en"/i);
  assert.match(request.instructions, /Use a warm clinical tone/);
});

test("conversation state can be cloned without mutating the original", () => {
  const original = { assignedLanguage: "fil", voiceGreeting: "Hi" };
  const clone = cloneConversationState(original);
  clone.assignedLanguage = "en";

  assert.equal(original.assignedLanguage, "fil");
  assert.equal(clone.assignedLanguage, "en");
});

test("receptionist question configuration endpoint returns and accepts the configured prompts", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    const authHeaders = { Authorization: `Bearer ${token}` };

    const initialResponse = await fetch(
      `http://127.0.0.1:${port}/api/receptionist/questions`,
      { headers: authHeaders },
    );
    assert.equal(initialResponse.status, 200);
    const defaultQuestions = await initialResponse.json();
    assert.ok(Array.isArray(defaultQuestions));
    assert.ok(defaultQuestions.length > 0);

    const nextQuestions = [
      { id: 1, prompt: "What is your name?", type: "text", required: true },
      {
        id: 2,
        prompt: "When would you like to visit?",
        type: "date",
        required: true,
      },
    ];

    const updateResponse = await fetch(
      `http://127.0.0.1:${port}/api/receptionist/questions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ questions: nextQuestions }),
      },
    );

    assert.equal(updateResponse.status, 200);
    const savedQuestions = await updateResponse.json();
    assert.deepEqual(savedQuestions, nextQuestions);
  });
});

test("user management endpoints require an admin session and a connected database", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    const response = await fetch(`http://127.0.0.1:${port}/api/auth/users`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    // No database is connected in the test environment, so persistent user
    // management correctly reports 503 rather than 403 (the admin role check passes).
    assert.equal(response.status, 503);
  });
});

test("adding an existing workspace member is protected and mode-gated", async () => {
  await withServer(async (port) => {
    const anonymous = await fetch(`http://127.0.0.1:${port}/api/auth/workspace-members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "existing@example.com", role: "staff" }),
    });
    assert.equal(anonymous.status, 401);

    const token = await login(port);
    const response = await fetch(`http://127.0.0.1:${port}/api/auth/workspace-members`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email: "existing@example.com", role: "staff" }),
    });
    assert.equal(response.status, WORKSPACES_ENABLED ? 503 : 404);
  });
});

test("removing a workspace member requires an admin session and a connected database", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    const response = await fetch(`http://127.0.0.1:${port}/api/auth/users/123`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    // No database is connected in the test environment, so the request correctly
    // reports 503 rather than 403 (the admin role check passes) or 404.
    assert.equal(response.status, 503);
  });
});

test("assistant and widget endpoints are database-aware and remain protected", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    for (const path of ["/api/assistants", "/api/widgets"]) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(response.status, 503);
    }
  });
});

test("clinic availability endpoints require a connected database", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    const response = await fetch(
      `http://127.0.0.1:${port}/api/clinics/1/availability?date=2026-12-01`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      message: "PostgreSQL is not connected.",
    });
  });
});

test("operating time ranges require valid increasing times", () => {
  assert.equal(validateTimeRange("08:00", "17:00"), true);
  assert.equal(validateTimeRange("17:00", "08:00"), false);
  assert.equal(validateTimeRange("8:00", "17:00"), false);
  assert.equal(validateTimeRange("09:00", "09:00"), false);
});

test("doctor hours narrow the clinic's hours and fall back to clinic hours when unset", () => {
  const clinic = { openingTime: "08:00", closingTime: "17:00" };
  assert.deepEqual(
    resolveDayHours(clinic, { startTime: "10:00", endTime: "19:00" }, true).hours,
    { openingTime: "10:00", closingTime: "17:00" },
  );
  assert.deepEqual(resolveDayHours(clinic, null, false).hours, {
    openingTime: "08:00",
    closingTime: "17:00",
  });
  assert.equal(resolveDayHours(clinic, undefined, true).reason, "Doctor is not scheduled on this day.");
  assert.equal(
    resolveDayHours(clinic, { startTime: "17:00", endTime: "18:00" }, true).reason,
    "Doctor hours do not overlap clinic hours.",
  );
});

test("public booking endpoints are available without login but need a database", async () => {
  await withServer(async (port) => {
    const listing = await fetch(`http://127.0.0.1:${port}/api/public/clinics`);
    assert.equal(listing.status, 503);
    const booking = await fetch(`http://127.0.0.1:${port}/api/public/clinics/1/appointments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ startsAt: "2026-12-01T09:00:00Z", providerId: 1 }),
    });
    assert.equal(booking.status, 503);
  });
});

test("Google sign-in reports unavailable when no Google client ID is configured", async () => {
  const savedClientId = process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_ID;
  try {
    await withServer(async (port) => {
      const config = await fetch(`http://127.0.0.1:${port}/api/auth/google-config`);
      assert.equal(config.status, 200);
      assert.deepEqual(await config.json(), { clientId: null });
      const signIn = await fetch(`http://127.0.0.1:${port}/api/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: "not-a-token" }),
      });
      assert.equal(signIn.status, 503);
    });
  } finally {
    if (savedClientId !== undefined) process.env.GOOGLE_CLIENT_ID = savedClientId;
  }
});

test("only doctors can approve or decline appointment requests", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    const response = await fetch(`http://127.0.0.1:${port}/api/appointments/1/decision`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ decision: "confirm" }),
    });
    assert.equal(response.status, 403);
  });
});

test("clients are blocked from staff-only routes by the role guard", () => {
  assert.equal(STAFF_ROLES.includes("client"), false);
  const { requireRole } = createAuthMiddleware(() => false);
  const guard = requireRole(...STAFF_ROLES);
  const run = (role) => {
    let status = null;
    let nextCalled = false;
    const res = {
      status(code) {
        status = code;
        return { json() {} };
      },
    };
    guard({ user: { role } }, res, () => (nextCalled = true));
    return nextCalled ? "allowed" : status;
  };
  assert.equal(run("client"), 403);
  assert.equal(run("doctor"), "allowed");
  assert.equal(run("admin"), "allowed");
});

test("public booking rate limiter rejects requests after the window quota", () => {
  const limiter = createRateLimiter({ windowMs: 60_000, max: 2 });
  const req = { ip: "203.0.113.7" };
  const statuses = [];
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json() {
        statuses.push(this.statusCode);
        return this;
      },
      set() {
        return this;
      },
    };
    limiter(req, res, () => statuses.push("next"));
  }
  assert.deepEqual(statuses, ["next", "next", 429]);
});

test("standalone loader is served without exposing server secrets", async () => {
  await withServer(async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/widget/loader.js`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") || "", /javascript/);
    const source = await response.text();
    assert.match(source, /attachShadow/);
    assert.match(source, /speakInitialVoiceReply/);
    assert.match(source, /voiceGreeting/);
    assert.match(source, /ai-voice-panel/);
    assert.match(source, /ai-voice-name/);
    assert.match(source, /assistantName/);
    assert.match(source, /queueVoiceReply\(voiceGreeting\)/);
    assert.match(source, /voiceGreetingActive/);
    assert.match(source, /Loading voice assistant/);
    assert.match(source, /output_audio_buffer\.stopped/);
    assert.match(source, /voiceReplyQueue/);
    assert.match(source, /voiceRetryPrompt/);
    assert.match(source, /queueVoiceReply\(voiceRetryPrompt\)/);
    assert.doesNotMatch(source, /type: "response\.cancel"/);
    assert.match(source, /cancellation failed: no active response found/i);
    assert.match(source, /input_audio_buffer\.speech_started/);
    assert.match(source, /fromVoice: fromVoice/);
    assert.match(source, /max_output_tokens: 2048/);
    assert.match(source, /setTimeout\(completeVoiceReply, 30000\)/);
    assert.doesNotMatch(source, /startMixedVoiceRecording/);
    assert.doesNotMatch(source, /X-Recording-Consent/);
    assert.match(source, /Voice audio is not recorded/);
    assert.match(source, /conversation\.item\.input_audio_transcription\.delta/);
    assert.match(source, /pendingVoiceTranscriptItem/);
    assert.match(source, /response\.output_audio_transcript\.delta/);
    assert.doesNotMatch(source, /conversation\.intakeState.*questions/);
    assert.doesNotMatch(source, /ai-chat-tab|ai-voice-tab|ai-form|setTextDisabled|setConversationMode|textEnabled/);
    assert.doesNotMatch(source, /OPENAI_API_KEY/);
  });
});

test("voice recording endpoint is no longer available", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    const response = await fetch(`http://127.0.0.1:${port}/api/voice/recordings/1`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 404);
  });
});
