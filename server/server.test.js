import test from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
const {
  app,
  buildIntakeTwiml,
  buildRealtimeVoiceSession,
  cloneIntakeState,
  conversationConfiguration,
  generateIntakeConsentPrompt,
  generateVoiceChatIntro,
  lockAssignedLanguage,
  normalizeSdpOffer,
  shouldPersistVoiceAssistantReply,
  validateTimeRange,
} = await import("./server.js");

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
  });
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

test("intake submission requires consent and a call reason", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    for (const body of [
      { reason: "Checkup", consent: false },
      { reason: "", consent: true },
    ]) {
      const response = await fetch(
        `http://127.0.0.1:${port}/api/receptionist/intake`,
        {
          method: "POST",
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

test("intake state changes use a detached copy before saving", () => {
  const previous = {
    active: true,
    consent: null,
    answers: {},
    skipped: [],
    pendingCode: "consent",
    completed: false,
    retries: 0,
  };
  const next = cloneIntakeState(previous);
  next.consent = true;
  next.answers.A02 = { text: "Erwin Gano", value: null };
  next.skipped.push("A01");

  assert.equal(previous.consent, null);
  assert.deepEqual(previous.answers, {});
  assert.deepEqual(previous.skipped, []);
});

test("SDP offers are normalized to CRLF and retain a final line ending", () => {
  const offer = normalizeSdpOffer("v=0\no=- offer\nm=audio 9 UDP/TLS/RTP/SAVPF 111");
  assert.equal(offer, "v=0\r\no=- offer\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n");
  assert.equal(normalizeSdpOffer("  \r\n "), "");
  assert.equal(normalizeSdpOffer(null), "");
});

test("realtime voice sessions use the configured model and voice", () => {
  const session = buildRealtimeVoiceSession(
    { voice: "coral", language: "fil" },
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
  assert.match(session.instructions, /AI Virtual Medical Assistant/i);
  assert.match(session.instructions, /language code "fil"/i);
  assert.match(session.instructions, /do not switch to the user's language/i);
  assert.match(session.instructions, /even if the user asks you to/i);
  assert.match(session.instructions, /managed conversation/i);
});

test("conversation language remains locked after assistant configuration changes", () => {
  const state = lockAssignedLanguage(
    { active: true, answers: {}, skipped: [] },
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

test("Twilio intake prompts allow the caller to interrupt Vanessa", () => {
  const twiml = buildIntakeTwiml(
    "Hello! My name is Vanessa, and I’m your Virtual Assistant.",
    { baseUrl: "https://example.test", step: 0, retry: 0 },
  );

  assert.match(twiml, /bargeIn="true"/);
  assert.match(twiml, /<Gather[^>]*bargeIn="true"/);
  assert.match(twiml, /<Say voice="alice">Hello! My name is Vanessa/);
});

test("AI intake consent prompts follow the assistant instructions and language", async () => {
  let request;
  const provider = {
    responses: {
      create: async (input) => {
        request = input;
        return {
          output_text:
            "Maaari ko bang i-save ang ilang detalye para sa inyong medical team? Pakisagot ng oo o hindi.",
        };
      },
    },
  };

  const prompt = await generateIntakeConsentPrompt(
    {
      instructions: "Speak warmly and briefly.",
      language: "fil",
      model: "test-model",
    },
    provider,
  );

  assert.match(prompt, /medical team/i);
  assert.equal(request.model, "test-model");
  assert.match(request.instructions, /Speak warmly and briefly/);
  assert.match(request.instructions, /language code "fil"/i);
  assert.match(request.instructions, /explicitly require a yes or no answer/i);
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

test("intake state preserves the generated consent prompt", () => {
  const state = cloneIntakeState({
    consentPrompt: "May I save a few details? Please answer yes or no.",
  });

  assert.equal(
    state.consentPrompt,
    "May I save a few details? Please answer yes or no.",
  );
});

test("voice transcripts exclude configured questionnaire prompts", () => {
  const state = {
    pendingCode: "A01",
    questions: [{ code: "A01", prompt: "Are you a new patient?" }],
  };

  assert.equal(shouldPersistVoiceAssistantReply(true, state), false);
  assert.equal(shouldPersistVoiceAssistantReply(false, state), true);
  assert.equal(
    shouldPersistVoiceAssistantReply(true, { ...state, pendingCode: "recap" }),
    true,
  );
});

test("default VMA instructions are available to the assistant editor", async () => {
  await withServer(async (port) => {
    const token = await login(port);
    const response = await fetch(
      `http://127.0.0.1:${port}/api/assistants/default-instructions`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.match(body.instructions, /AI Virtual Medical Assistant/i);
    assert.match(body.instructions, /Never approve, prescribe/i);
  });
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
    assert.match(source, /voiceReplyTranscript/);
    assert.match(source, /if \(!fromVoice\) appendMessage\(messages, "assistant"/);
    assert.doesNotMatch(source, /conversation\.intakeState.*questions/);
    assert.match(source, /ai-chat-tab/);
    assert.match(source, /ai-voice-tab/);
    assert.match(source, /setConversationMode/);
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
