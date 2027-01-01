import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, randomUUID } from "node:crypto";
import express from "express";
import cors from "cors";
import OpenAI from "openai";
import twilio from "twilio";
import {
  AiSummary,
  ApiLog,
  Assistant,
  AssistantConfiguration,
  Call,
  CallTranscript,
  Clinic,
  Conversation,
  ErrorLog,
  Message,
  Order,
  Provider,
  ReceptionistSetting,
  SecurityLog,
  User,
  WorkspaceMembership,
  UsageLog,
  VoiceSession,
  Widget,
  WidgetDomain,
  Workspace,
  WORKSPACES_ENABLED,
  DEFAULT_WORKSPACE_SLUG,
  Op,
  connectAndSync,
  getWorkspaceId,
  runWithWorkspace,
  sequelize,
} from "./db.js";
import {
  readQuestions,
  writeQuestions,
} from "./saveIntake.js";
import { decryptWorkspaceSecret, encryptWorkspaceSecret } from "./workspaceSecrets.js";
import { getGoogleClientId, verifyGoogleCredential } from "./googleAuth.js";
import {
  ROLES,
  STAFF_ROLES,
  createAuthMiddleware,
  createLoginRateLimiter,
  ensureDefaultAdmin,
  findUserForLogin,
  hashPassword,
  sanitizeUser,
  signToken,
  validateAuthEnvironment,
  verifyPassword,
} from "./auth.js";
import {
  createRateLimiter,
  bookAppointmentSlot,
  listAvailableSlots,
  localDateTimeToISO,
  registerClinicAvailabilityRoutes,
  validateTimeRange,
} from "./clinicAvailability.js";

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, "..", "dist");
const publicWidgetDir = path.join(__dirname, "..", "public-widget");
const IS_PRODUCTION = process.env.NODE_ENV === "production";
if (IS_PRODUCTION) {
  // Behind the nginx reverse proxy, so req.protocol/req.ip reflect X-Forwarded-* headers.
  app.set("trust proxy", 1);
}
const PORT = Number(process.env.PORT || 3001);
const DB_NAME = process.env.DB_NAME || "medai_suite";
const openaiClient = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null;
const inMemoryErrorLogs = [];

async function persistErrorLog(entry, workspaceId = null) {
  inMemoryErrorLogs.unshift(entry);
  if (inMemoryErrorLogs.length > 200) inMemoryErrorLogs.pop();
  if (!pgReady) return;
  try {
    const logWorkspaceId =
      workspaceId ?? (await Workspace.findOne({ where: { slug: DEFAULT_WORKSPACE_SLUG } }))?.id;
    if (logWorkspaceId == null) throw new Error("No workspace is available for the error log.");
    await runWithWorkspace(logWorkspaceId, () => ErrorLog.create(entry));
  } catch (error) {
    console.warn("Could not persist application error log:", error.message);
  }
}

function configuredAssistantLanguage(configuration) {
  return String(configuration?.language || "en").trim().toLowerCase();
}

function conversationConfiguration(configuration, conversationState) {
  const plainConfiguration = configuration?.get
    ? configuration.get({ plain: true })
    : { ...(configuration || {}) };
  return {
    ...plainConfiguration,
    language: String(
      conversationState?.assignedLanguage || configuredAssistantLanguage(configuration),
    ).trim().toLowerCase(),
  };
}

// Persisted per-conversation state (stored in Conversation.intakeState): just the
// language locked at session start plus cached voice prompts, now that patient
// intake collection has been removed.
function lockAssignedLanguage(conversationState, configuration) {
  const state = cloneConversationState(conversationState || {});
  if (!state.assignedLanguage) {
    state.assignedLanguage = configuredAssistantLanguage(configuration);
  }
  return state;
}

function transcriptionLanguage(configuration) {
  const language = configuredAssistantLanguage(configuration);
  return language === "fil" ? "tl" : language;
}

function twilioSpeechLanguage(configuration) {
  const language = configuredAssistantLanguage(configuration);
  const languageMap = {
    en: "en-US",
    es: "es-MX",
    fil: "tl-PH",
    fr: "fr-FR",
    de: "de-DE",
    it: "it-IT",
    pt: "pt-BR",
    zh: "zh-CN",
    ja: "ja-JP",
    ko: "ko-KR",
    hi: "hi-IN",
    ar: "ar-SA",
    vi: "vi-VN",
  };
  return languageMap[language] || "en-US";
}

function assistantLanguageInstruction(configuration) {
  const language = configuredAssistantLanguage(configuration);
  return `Always communicate only in language code "${language}". Do not switch to the user's language, even if the user asks you to. Translate every spoken or written response into this assigned language, regardless of the language used by the caller.`;
}

function buildRealtimeVoiceSession(configuration, env = process.env) {
  const language = transcriptionLanguage(configuration);
  return {
    type: "realtime",
    model: env.OPENAI_REALTIME_MODEL || "gpt-realtime",
    instructions: [
      configuration?.instructions || "",
      assistantLanguageInstruction(configuration),
      "For this managed conversation, do not respond automatically. The application handles each user turn and persistence. When asked to respond, speak only the supplied text without adding or changing any words.",
    ].join("\n\n"),
    audio: {
      input: {
        transcription: {
          model: "gpt-4o-mini-transcribe",
          language,
          prompt:
            `Transcribe only clear speech in language code "${language}". Keep names, numbers, spelling, and punctuation exactly as spoken. Do not translate, infer missing words, or switch languages. Return an empty transcript for silence, unclear audio, music, or background noise.`,
        },
        turn_detection: {
          type: "server_vad",
          threshold: 0.6,
          prefix_padding_ms: 400,
          silence_duration_ms: 1100,
          create_response: false,
          interrupt_response: true,
        },
      },
      output: { voice: configuration?.voice || env.OPENAI_VOICE || "alloy" },
    },
    output_modalities: ["audio"],
  };
}

async function translateReply(text, language, configuration, force = false) {
  const targetLanguage = String(language || "en").trim();
  const source = String(text || "").trim();
  if (!source || (!force && targetLanguage === "en") || !openaiClient) return source;
  const response = await openaiClient.responses.create({
    model: configuration?.model || process.env.OPENAI_MODEL || "gpt-4o-mini",
    instructions:
      `Translate the input faithfully into language code "${targetLanguage}". ` +
      "Preserve names, numbers, medical terms, and meaning. Return only the translation, with no explanation.",
    input: source,
    max_output_tokens: 2000,
    temperature: 0,
  });
  const translated = String(response.output_text || "").trim();
  if (!translated) throw new Error("The language translation service returned an empty reply.");
  return translated;
}

function toE164(value) {
  if (!value) return value;
  const trimmed = String(value).trim();
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return trimmed;
}

const fallbackOrders = [
  {
    id: "#ORD-1001",
    initials: "SA",
    name: "Sample Customer A",
    date: "May 30, 2025",
    amount: "$248.00",
    status: "Paid",
  },
  {
    id: "#ORD-1002",
    initials: "SB",
    name: "Sample Customer B",
    date: "May 30, 2025",
    amount: "$129.50",
    status: "Pending",
  },
  {
    id: "#ORD-1003",
    initials: "SC",
    name: "Sample Customer C",
    date: "May 29, 2025",
    amount: "$485.00",
    status: "Paid",
  },
  {
    id: "#ORD-1004",
    initials: "SD",
    name: "Sample Customer D",
    date: "May 29, 2025",
    amount: "$76.25",
    status: "Refunded",
  },
];

const fallbackCalls = [
  {
    id: "call-1001",
    caller: "Caller ··· 0001",
    clinic: "Sample Clinic",
    reason: "Appointment update",
    outcome: "Completed",
    kind: "handled",
    duration: "03:42",
    title: "Conversation transcript · Call 1001",
    lines: [
      [
        "AI receptionist",
        "Thanks for calling Sample Clinic. How can I help today?",
      ],
      ["Caller", "I need to update my upcoming appointment."],
      [
        "AI receptionist",
        "I can help with that. A team member will confirm an available time with you.",
      ],
    ],
    summary:
      "Caller requested an appointment update. The request was captured for staff follow-up. No recording is stored. Identity and appointment details require verification in the connected clinic system.",
  },
  {
    id: "call-1002",
    caller: "Caller ··· 0002",
    clinic: "Satellite Clinic",
    reason: "General wellness question",
    outcome: "Escalated",
    kind: "escalated",
    duration: "01:18",
    title: "Conversation transcript · Call 1002",
    lines: [
      [
        "AI receptionist",
        "Thank you for calling Satellite Clinic. How can I help?",
      ],
      ["Caller", "I have a question about an upcoming visit."],
      [
        "AI receptionist",
        "I can connect you with clinic staff to help with that. If you are having a medical emergency, please contact local emergency services immediately.",
      ],
    ],
    summary:
      "Caller asked a general question and was routed to staff for follow-up. This summary is not a diagnosis or medical advice.",
  },
  {
    id: "call-1003",
    caller: "Caller ··· 0003",
    clinic: "Sample Clinic",
    reason: "Availability check",
    outcome: "Transferred",
    kind: "handled",
    duration: "04:06",
    title: "Conversation transcript · Call 1003",
    lines: [
      ["AI receptionist", "How can I help you today?"],
      ["Caller", "Can I check whether Dr. Example has appointments this week?"],
      [
        "AI receptionist",
        "I'll connect you with the scheduling team to check the latest availability.",
      ],
    ],
    summary:
      "Caller asked about provider availability. The request was transferred to staff; appointment calendars are not connected in this demo.",
  },
  {
    id: "call-1004",
    caller: "Caller ··· 0004",
    clinic: "Satellite Clinic",
    reason: "General inquiry",
    outcome: "Missed",
    kind: "missed",
    duration: "—",
    title: "Call summary · Call 1004",
    lines: [["System", "Missed incoming call. No transcript is available."]],
    summary:
      "No conversation was captured. Return calls should follow the clinic's identity verification and callback procedures.",
  },
];

let pgReady = false;
const { requireAuth, requireRole } = createAuthMiddleware(() => pgReady);
const loginRateLimiter = createLoginRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number.isInteger(Number(process.env.LOGIN_RATE_LIMIT_MAX))
    && Number(process.env.LOGIN_RATE_LIMIT_MAX) > 0
    ? Number(process.env.LOGIN_RATE_LIMIT_MAX)
    : 10,
});
const workspaceRegistrationLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
});

const defaultClinics = ["Sample Clinic", "Satellite Clinic"];
const defaultSettings = {
  enabled: false,
  recordingEnabled: false,
  hoursStart: "08:00",
  hoursEnd: "17:00",
  open24Hours: false,
  telephonyProvider: "",
  speechProvider: "Not connected",
  mainLine: "",
  clinics: defaultClinics,
};
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const PHONE_PATTERN = /^[+\d()\-\s.]*$/;
let receptionistQuestions = [
  {
    id: 1,
    prompt: "What is your full name?",
    type: "text",
    required: true,
  },
  {
    id: 2,
    prompt: "What is the best phone number to reach you?",
    type: "tel",
    required: true,
  },
  {
    id: 3,
    prompt: "What would you like help with today?",
    type: "text",
    required: true,
  },
];

function buildQuestionPromptList(questions = receptionistQuestions) {
  if (!Array.isArray(questions) || questions.length === 0) {
    return "";
  }

  return questions
    .filter((question) => question && question.prompt && question.prompt.trim())
    .map(
      (question, index) =>
        `${index + 1}. ${question.prompt}${question.required ? " (required)" : ""}`,
    )
    .join(" ");
}

async function initializeDatabase() {
  try {
    await connectAndSync();

    const workspace = await Workspace.findOne({ where: { slug: DEFAULT_WORKSPACE_SLUG } });
    if (!workspace) throw new Error("The default workspace could not be initialized.");

    await runWithWorkspace(workspace.id, async () => {
      if ((await Order.count()) === 0) {
        await Order.bulkCreate(fallbackOrders);
      }
      if ((await Call.count()) === 0) {
        await Call.bulkCreate(
          fallbackCalls.map(({ lines, summary, ...call }) => call),
        );
        await CallTranscript.bulkCreate(
          fallbackCalls.map((call) => ({ callId: call.id, entries: call.lines })),
        );
        await AiSummary.bulkCreate(
          fallbackCalls.map((call) => ({
            callId: call.id,
            summary: call.summary,
            generatedBy: "seed",
            generatedAt: new Date(),
          })),
        );
      }
      const [receptionistSetting] = await ReceptionistSetting.findOrCreate({
        where: { workspaceId: workspace.id },
        defaults: { clinics: defaultClinics },
      });
      for (const clinicName of receptionistSetting.clinics || []) {
        const name = String(clinicName || "").trim();
        if (name) {
          await Clinic.findOrCreate({ where: { name }, defaults: { name } });
        }
      }
      receptionistQuestions = await readQuestions();
      let admin = await ensureDefaultAdmin();
      if (!admin) {
        const adminMembership = await WorkspaceMembership.findOne({
          where: { workspaceId: workspace.id, role: "admin", active: true },
          order: [["createdAt", "ASC"]],
        });
        admin = adminMembership ? await User.findByPk(adminMembership.userId) : null;
      }
      if (admin && !workspace.ownerUserId) {
        await workspace.update({ ownerUserId: admin.id });
      }
      if (admin) {
        await WorkspaceMembership.findOrCreate({
          where: { userId: admin.id, workspaceId: workspace.id },
          defaults: { role: "admin", active: true },
        });
      }
    });

    pgReady = true;
    console.log(`PostgreSQL connection ready for database: ${DB_NAME}`);
    return true;
  } catch (error) {
    console.warn(
      "PostgreSQL is not available; using embedded demo data instead.",
      error.message,
    );
    pgReady = false;
    return false;
  }
}

app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cors({ origin: true, credentials: false }));

app.param("widgetId", (req, res, next, publicId) => {
  if (!pgReady) return next();
  Widget.findOne({ where: { publicId } })
    .then((widget) => {
      if (!widget) return next();
      req.workspaceId = widget.workspaceId;
      return runWithWorkspace(widget.workspaceId, next);
    })
    .catch(next);
});

app.use((req, res, next) => {
  res.once("finish", () => {
    if (res.statusCode < 500) return;
    const message = res.statusMessage || `HTTP ${res.statusCode}`;
    persistErrorLog(
      {
        source: "http",
        level: "error",
        message,
        method: req.method,
        path: req.originalUrl?.split("?")[0] || req.url,
        statusCode: res.statusCode,
        metadata: { ipAddress: req.ip || null },
      },
      req.workspaceId,
    ).catch(() => {});
  });
  next();
});

function serializeAssistant(assistant) {
  const plain =
    typeof assistant?.get === "function"
      ? assistant.get({ plain: true })
      : assistant;
  return plain;
}

function validateColor(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(String(value || "")) ? value : fallback;
}

function normalizeDomain(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return "";
  try {
    const host = raw.includes("://") ? new URL(raw).hostname : raw.split("/")[0];
    return host.replace(/^\*\./, "").replace(/\.$/, "");
  } catch {
    return "";
  }
}

function isOriginAuthorized(origin, domains) {
  if (!origin) return false;
  try {
    const host = new URL(origin).hostname.toLowerCase().replace(/\.$/, "");
    return domains.some((entry) => {
      const domain = normalizeDomain(entry.domain);
      return entry.active && (host === domain || host.endsWith(`.${domain}`));
    });
  } catch {
    return false;
  }
}

function cloneConversationState(state) {
  return { ...state };
}

function normalizeSdpOffer(value) {
  if (typeof value !== "string") return "";
  const lines = value.replace(/\r\n?/g, "\n").trim().split("\n");
  return lines.length === 1 && !lines[0] ? "" : `${lines.join("\r\n")}\r\n`;
}


export async function generateVoiceChatIntro(
  configuration,
  assistantName,
  provider = openaiClient,
) {
  const name = String(assistantName || "your virtual assistant").trim();
  const fallback =
    `Hi! I'm ${name}, your virtual assistant. Before we begin, I'd like to let you know that this call is recorded via transcription. How may I help you today?`;
  if (!provider) return fallback;

  try {
    const response = await provider.responses.create({
      model: configuration?.model || process.env.OPENAI_MODEL || "gpt-4o-mini",
      instructions: [
        configuration?.instructions || "",
        assistantLanguageInstruction(configuration),
        `Create the voice-chat introduction using the assistant name "${name}". Preserve this exact meaning: "Hi! I'm [Assistant Name], your virtual assistant. Before we begin, I'd like to let you know that this call is recorded via transcription. How may I help you today?" Replace [Assistant Name] with the supplied name. Return only the introduction.`,
      ].join("\n\n"),
      input: "Create the initial voice-chat introduction.",
      max_output_tokens: 160,
      temperature: 0.4,
    });
    return String(response.output_text || "").trim() || fallback;
  } catch (error) {
    console.warn("OpenAI voice introduction generation failed:", error.message);
    return fallback;
  }
}

const assistantConfigurationFields = [
  "instructions",
  "welcomeMessage",
  "model",
  "voice",
  "language",
  "temperature",
  "maxTokens",
  "knowledgeBase",
  "tools",
  "conversationLimit",
  "usageLimit",
];
const ASSISTANT_LANGUAGES = new Set([
  "en", "es", "fil", "fr", "de", "it", "pt", "zh", "ja", "ko", "hi", "ar", "vi",
]);

function validateAssistantConfiguration(configuration) {
  if (
    configuration?.language !== undefined &&
    !ASSISTANT_LANGUAGES.has(String(configuration.language).trim().toLowerCase())
  ) {
    throw Object.assign(new Error("Unsupported assistant language."), { status: 400 });
  }
}

app.get("/api/error-logs", requireAuth, requireRole("admin"), async (req, res) => {
  try {
    const logs = pgReady
      ? await ErrorLog.findAll({ order: [["createdAt", "DESC"]], limit: 200 })
      : inMemoryErrorLogs;
    res.json(logs);
  } catch (error) {
    await persistErrorLog({
      source: "application",
      level: "error",
      message: error.message || "Could not load error logs.",
      statusCode: 500,
    }, req.workspaceId);
    res.status(500).json({ message: "Could not load error logs." });
  }
});

app.get("/api/assistants", requireAuth, requireRole("admin"), async (_req, res) => {
  if (!requireDatabase(res)) return;
  const assistants = await Assistant.findAll({
    include: [{ model: AssistantConfiguration, as: "configuration" }],
    order: [["createdAt", "DESC"]],
  });
  res.json(assistants);
});

app.post("/api/assistants", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;
  try {
    validateAssistantConfiguration(req.body?.configuration);
  } catch (error) {
    return res.status(error.status || 400).json({ message: error.message });
  }
  const name = String(req.body?.name || "").trim();
  if (!name || name.length > 120) {
    return res.status(400).json({ message: "Assistant name is required." });
  }
  const configuration = Object.fromEntries(
    assistantConfigurationFields
      .filter((field) => req.body?.configuration?.[field] !== undefined)
      .map((field) => [field, req.body.configuration[field]]),
  );
  const result = await sequelize.transaction(async (transaction) => {
    const assistant = await Assistant.create(
      { name, description: String(req.body.description || "").trim(), active: req.body.active !== false },
      { transaction },
    );
    await AssistantConfiguration.create(
      { assistantId: assistant.id, ...configuration },
      { transaction },
    );
    return Assistant.findByPk(assistant.id, {
      include: [{ model: AssistantConfiguration, as: "configuration" }],
      transaction,
    });
  });
  res.status(201).json(result);
});

app.get("/api/assistants/:id", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;
  const assistant = await Assistant.findByPk(req.params.id, {
    include: [{ model: AssistantConfiguration, as: "configuration" }],
  });
  if (!assistant) return res.status(404).json({ message: "Assistant not found." });
  res.json(assistant);
});

app.patch("/api/assistants/:id", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;
  const assistant = await Assistant.findByPk(req.params.id);
  if (!assistant) return res.status(404).json({ message: "Assistant not found." });
  try {
    await sequelize.transaction(async (transaction) => {
      const assistantFields = {};
      if (req.body?.name !== undefined) {
        const name = String(req.body.name).trim();
        if (!name || name.length > 120) throw Object.assign(new Error("Invalid assistant name"), { status: 400 });
        assistantFields.name = name;
      }
      if (req.body?.description !== undefined) assistantFields.description = String(req.body.description).trim();
      if (req.body?.active !== undefined) assistantFields.active = Boolean(req.body.active);
      await assistant.update(assistantFields, { transaction });

      if (req.body?.configuration) {
        validateAssistantConfiguration(req.body.configuration);
        const configuration = await AssistantConfiguration.findOne({ where: { assistantId: assistant.id }, transaction });
        const updates = Object.fromEntries(
          assistantConfigurationFields
            .filter((field) => req.body.configuration[field] !== undefined)
            .map((field) => [field, req.body.configuration[field]]),
        );
        if (configuration) await configuration.update(updates, { transaction });
        else await AssistantConfiguration.create({ assistantId: assistant.id, ...updates }, { transaction });
      }
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    throw error;
  }
  const updated = await Assistant.findByPk(req.params.id, {
    include: [{ model: AssistantConfiguration, as: "configuration" }],
  });
  return res.json(updated);
});

app.delete("/api/assistants/:id", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;
  const deleted = await Assistant.destroy({ where: { id: req.params.id } });
  if (!deleted) return res.status(404).json({ message: "Assistant not found." });
  res.sendStatus(204);
});

app.post("/api/assistants/:id/duplicate", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;
  const source = await Assistant.findByPk(req.params.id, {
    include: [{ model: AssistantConfiguration, as: "configuration" }],
  });
  if (!source) return res.status(404).json({ message: "Assistant not found." });
  const result = await sequelize.transaction(async (transaction) => {
    const copy = await source.constructor.create(
      { name: `${source.name} Copy`.slice(0, 120), description: source.description, active: false },
      { transaction },
    );
    const sourceConfiguration = source.configuration?.get
      ? source.configuration.get({ plain: true })
      : source.configuration || {};
    const { id, assistantId, createdAt, updatedAt, ...configuration } = sourceConfiguration;
    await AssistantConfiguration.create({ ...configuration, assistantId: copy.id }, { transaction });
    return Assistant.findByPk(copy.id, {
      include: [{ model: AssistantConfiguration, as: "configuration" }],
      transaction,
    });
  });
  res.status(201).json(result);
});

const widgetFields = [
  "name", "title", "welcomeMessage", "primaryColor", "secondaryColor", "buttonColor",
  "position", "size", "avatarUrl", "fontStyle", "initialOpen", "voiceEnabled",
  "mobileBehavior", "active",
];

app.get("/api/widgets", requireAuth, requireRole("admin"), async (_req, res) => {
  if (!requireDatabase(res)) return;
  const widgets = await Widget.findAll({
    include: [
      { model: Assistant, as: "assistant" },
      { model: WidgetDomain, as: "domains" },
    ],
    order: [["createdAt", "DESC"]],
  });
  res.json(widgets);
});

app.post("/api/widgets", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;
  const assistant = await Assistant.findByPk(req.body?.assistantId);
  if (!assistant) return res.status(400).json({ message: "A valid assistant is required." });
  const name = String(req.body?.name || "").trim();
  if (!name) return res.status(400).json({ message: "Widget name is required." });
  const updates = Object.fromEntries(
    widgetFields
      .filter((field) => req.body?.[field] !== undefined)
      .map((field) => [field, req.body[field]]),
  );
  updates.primaryColor = validateColor(updates.primaryColor, "#7c3aed");
  updates.secondaryColor = validateColor(updates.secondaryColor, "#f5f3ff");
  updates.buttonColor = validateColor(updates.buttonColor, "#7c3aed");
  const widget = await Widget.create({
    assistantId: assistant.id,
    publicId: `wd_${randomUUID().replaceAll("-", "")}`,
    name,
    title: String(req.body.title || assistant.name).trim(),
    ...updates,
  });
  if (Array.isArray(req.body.domains)) {
    await Promise.all(req.body.domains.map((domain) => {
      const normalized = normalizeDomain(domain);
      return normalized ? WidgetDomain.create({ widgetId: widget.id, domain: normalized }) : null;
    }));
  }
  res.status(201).json(await Widget.findByPk(widget.id, {
    include: [{ model: Assistant, as: "assistant" }, { model: WidgetDomain, as: "domains" }],
  }));
});

app.get("/api/widgets/:id", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;
  const widget = await Widget.findByPk(req.params.id, {
    include: [{ model: Assistant, as: "assistant" }, { model: WidgetDomain, as: "domains" }],
  });
  if (!widget) return res.status(404).json({ message: "Widget not found." });
  res.json(widget);
});

app.patch("/api/widgets/:id", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;
  const widget = await Widget.findByPk(req.params.id);
  if (!widget) return res.status(404).json({ message: "Widget not found." });
  let assistantId;
  if (req.body?.assistantId !== undefined) {
    const assistant = await Assistant.findByPk(req.body.assistantId);
    if (!assistant) return res.status(400).json({ message: "A valid assistant is required." });
    assistantId = assistant.id;
  }
  if (req.body?.name !== undefined && !String(req.body.name).trim()) {
    return res.status(400).json({ message: "Widget name is required." });
  }
  if (req.body?.title !== undefined && !String(req.body.title).trim()) {
    return res.status(400).json({ message: "Widget title is required." });
  }
  const nextVoiceEnabled = req.body?.voiceEnabled === undefined
    ? widget.voiceEnabled
    : Boolean(req.body.voiceEnabled);
  if (!nextVoiceEnabled) {
    return res.status(400).json({ message: "Voice chat must be enabled." });
  }
  await sequelize.transaction(async (transaction) => {
    const updates = Object.fromEntries(
      widgetFields
        .filter((field) => req.body?.[field] !== undefined)
        .map((field) => [field, req.body[field]]),
    );
    if (updates.name !== undefined) updates.name = String(updates.name).trim();
    if (updates.title !== undefined) updates.title = String(updates.title).trim();
    if (assistantId !== undefined) updates.assistantId = assistantId;
    if (updates.primaryColor) updates.primaryColor = validateColor(updates.primaryColor, "#7c3aed");
    if (updates.secondaryColor) updates.secondaryColor = validateColor(updates.secondaryColor, "#f5f3ff");
    if (updates.buttonColor) updates.buttonColor = validateColor(updates.buttonColor, "#7c3aed");
    await widget.update(updates, { transaction });
    if (Array.isArray(req.body.domains)) {
      await WidgetDomain.destroy({ where: { widgetId: widget.id }, transaction });
      for (const domain of req.body.domains) {
        const normalized = normalizeDomain(domain);
        if (normalized) await WidgetDomain.create({ widgetId: widget.id, domain: normalized }, { transaction });
      }
    }
  });
  res.json(await Widget.findByPk(widget.id, {
    include: [{ model: Assistant, as: "assistant" }, { model: WidgetDomain, as: "domains" }],
  }));
});

app.delete("/api/widgets/:id", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;
  const deleted = await Widget.destroy({ where: { id: req.params.id } });
  if (!deleted) return res.status(404).json({ message: "Widget not found." });
  res.sendStatus(204);
});

app.post("/api/widgets/:id/regenerate", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;
  const widget = await Widget.findByPk(req.params.id);
  if (!widget) return res.status(404).json({ message: "Widget not found." });
  await widget.update({ publicId: `wd_${randomUUID().replaceAll("-", "")}` });
  res.json({ publicId: widget.publicId });
});

app.get("/api/widgets/:id/embed", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;
  const widget = await Widget.findByPk(req.params.id, { include: [{ model: Assistant, as: "assistant" }] });
  if (!widget) return res.status(404).json({ message: "Widget not found." });
  const origin = `${req.protocol}://${req.get("host")}`;
  const snippet = `<script\n  src="${origin}/widget/loader.js"\n  data-assistant-id="${widget.assistant.publicId}"\n  data-widget-id="${widget.publicId}"\n  async>\n</script>`;
  res.json({ snippet, publicId: widget.publicId, assistantId: widget.assistant.publicId });
});

function publicOrigin(req) {
  const origin = String(req.get("origin") || "").trim();
  if (!origin) return "";
  try {
    return new URL(origin).origin;
  } catch {
    return "";
  }
}

app.get("/api/public/widgets/:widgetId", async (req, res) => {
  if (!requireDatabase(res)) return;
  const widget = await Widget.findOne({
    where: { publicId: req.params.widgetId, active: true },
    include: [
      { model: Assistant, as: "assistant", where: { active: true } },
      { model: WidgetDomain, as: "domains" },
    ],
  });
  if (!widget) return res.status(404).json({ message: "Widget unavailable." });
  const origin = publicOrigin(req);
  if (origin && !isOriginAuthorized(origin, widget.domains || [])) {
    await SecurityLog.create({ eventType: "widget_origin_denied", severity: "warning", origin, details: { widgetId: widget.id } });
    return res.status(403).json({ message: "This widget is not authorized for this website." });
  }
  const plain = widget.get({ plain: true });
  const assistant = await Assistant.findByPk(widget.assistantId, {
    include: [{ model: AssistantConfiguration, as: "configuration" }],
  });
  res.set("Access-Control-Allow-Origin", origin || "*");
  res.set("Cache-Control", "no-store");
  res.json({
    publicId: widget.publicId,
    name: plain.name,
    title: plain.title,
    assistantName: assistant?.name || plain.title || "Virtual Assistant",
    welcomeMessage: plain.welcomeMessage,
    primaryColor: plain.primaryColor,
    secondaryColor: plain.secondaryColor,
    buttonColor: plain.buttonColor,
    position: plain.position,
    size: plain.size,
    avatarUrl: plain.avatarUrl,
    fontStyle: plain.fontStyle,
    initialOpen: plain.initialOpen,
    voiceEnabled: plain.voiceEnabled,
    mobileBehavior: plain.mobileBehavior,
  });
});

app.post("/api/public/widgets/:widgetId/sessions", async (req, res) => {
  if (!requireDatabase(res)) return;
  const widget = await Widget.findOne({
    where: { publicId: req.params.widgetId, active: true },
    include: [
      { model: Assistant, as: "assistant", where: { active: true } },
      { model: WidgetDomain, as: "domains" },
    ],
  });
  if (!widget) return res.status(404).json({ message: "Widget unavailable." });
  const origin = publicOrigin(req);
  if (!isOriginAuthorized(origin, widget.domains || [])) {
    await SecurityLog.create({ eventType: "widget_session_denied", severity: "warning", origin: origin || null, details: { widgetId: widget.id } });
    return res.status(403).json({ message: "This widget is not authorized for this website." });
  }
  const publicSessionId = `conv_${randomUUID().replaceAll("-", "")}`;
  const sessionToken = `sess_${randomUUID().replaceAll("-", "")}`;
  const assistant = await Assistant.findByPk(widget.assistantId, {
    include: [{ model: AssistantConfiguration, as: "configuration" }],
  });
  const conversationState = lockAssignedLanguage({}, assistant?.configuration);
  conversationState.voiceGreeting = await generateVoiceChatIntro(
    assistant?.configuration,
    assistant?.name,
  );
  conversationState.voiceRetryPrompt = await translateReply(
    "I couldn't hear that clearly. Please repeat your answer.",
    assistant?.configuration?.language,
    assistant?.configuration,
  );
  const conversation = await Conversation.create({
    publicSessionId,
    assistantId: widget.assistantId,
    widgetId: widget.id,
    kind: "text",
    originDomain: origin ? new URL(origin).hostname : null,
    intakeState: conversationState,
  });
  await VoiceSession.create({
    conversationId: conversation.id,
    sessionToken,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
  });
  res.set("Access-Control-Allow-Origin", origin);
  res.set("Cache-Control", "no-store");
  res.json({
    sessionToken,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    publicSessionId,
    voiceGreeting: conversationState.voiceGreeting,
    voiceRetryPrompt: conversationState.voiceRetryPrompt,
  });
});

async function findPublicSession(req) {
  const sessionToken = String(req.get("x-widget-session") || "").trim();
  if (!sessionToken) return null;
  const voiceSession = await VoiceSession.findOne({
    where: { sessionToken, status: "active" },
    include: [{ model: Conversation, as: "conversation" }],
  });
  if (!voiceSession || voiceSession.expiresAt <= new Date()) return null;
  return voiceSession;
}

app.post("/api/public/widgets/:widgetId/messages", async (req, res) => {
  if (!requireDatabase(res)) return;
  const widget = await Widget.findOne({
    where: { publicId: req.params.widgetId, active: true },
    include: [
      { model: Assistant, as: "assistant", where: { active: true } },
      { model: WidgetDomain, as: "domains" },
    ],
  });
  if (!widget) return res.status(404).json({ message: "Widget unavailable." });
  const origin = publicOrigin(req);
  if (!isOriginAuthorized(origin, widget.domains || [])) {
    return res.status(403).json({ message: "This widget is not authorized for this website." });
  }
  const voiceSession = await findPublicSession(req);
  if (!voiceSession?.conversation) {
    return res.status(401).json({ message: "A valid widget session is required." });
  }
  const content = String(req.body?.content || "").trim();
  const idempotencyKey = String(req.body?.idempotencyKey || "").trim();
  const fromVoice = req.body?.fromVoice === true;
  if (!content || content.length > 4000) {
    return res.status(400).json({ message: "Message content must be between 1 and 4000 characters." });
  }
  const conversation = voiceSession.conversation;
  const assistant = await Assistant.findByPk(widget.assistantId, {
    include: [{ model: AssistantConfiguration, as: "configuration" }],
  });
  const storedConversationState = lockAssignedLanguage(
    conversation.intakeState,
    assistant?.configuration,
  );
  if (!conversation.intakeState?.assignedLanguage) {
    await conversation.update({ intakeState: storedConversationState });
  }
  const configuration = conversationConfiguration(
    assistant?.configuration,
    storedConversationState,
  );
  if (idempotencyKey) {
    const existingUserMessage = await Message.findOne({
      where: { conversationId: conversation.id, role: "user", idempotencyKey },
    });
    if (existingUserMessage) {
      const existingReply = await Message.findOne({
        where: {
          conversationId: conversation.id,
          role: "assistant",
          createdAt: { [Op.gte]: existingUserMessage.createdAt },
        },
        order: [["createdAt", "ASC"]],
      });
      if (!existingReply) {
        return res.status(409).json({ message: "This message is still being processed. Please retry shortly." });
      }
      return res.json({
        message: existingReply.content,
        providerResponseId: existingReply.providerResponseId,
      });
    }
  }

  if (!openaiClient) {
    return res.status(503).json({ message: "OpenAI is not configured on the server." });
  }
  const instructions = [
    configuration?.instructions || "",
    assistantLanguageInstruction(configuration),
    configuration?.knowledgeBase ? `Knowledge base:\n${configuration.knowledgeBase}` : "",
  ].filter(Boolean).join("\n\n");
  const previousResponse = await Message.findOne({
    where: {
      conversationId: voiceSession.conversationId,
      role: "assistant",
      providerResponseId: { [Op.ne]: null },
    },
    order: [["createdAt", "DESC"]],
  });
  const started = Date.now();
  let providerResponse;
  try {
    providerResponse = await openaiClient.responses.create({
      model: configuration?.model || process.env.OPENAI_MODEL || "gpt-4o-mini",
      instructions: [
        instructions || "You are a helpful AI assistant.",
        ...(fromVoice ? [voiceAppointmentInstructions()] : []),
      ].join("\n\n"),
      input: content,
      ...(fromVoice ? { tools: APPOINTMENT_TOOLS } : {}),
      max_output_tokens: Math.min(Math.max(Number(configuration?.maxTokens || 1000), 1), 4096),
      temperature: Math.min(Math.max(Number(configuration?.temperature || 0.7), 0), 2),
      ...(previousResponse?.providerResponseId
        ? { previous_response_id: previousResponse.providerResponseId }
        : {}),
    });
    if (fromVoice) {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
        const toolCalls = (providerResponse.output || []).filter(
          (item) => item.type === "function_call",
        );
        if (!toolCalls.length) break;
        const outputs = [];
        for (const call of toolCalls) {
          const result = await runAppointmentTool(call.name, call.arguments, {});
          outputs.push({
            type: "function_call_output",
            call_id: call.call_id,
            output: JSON.stringify(result),
          });
        }
        providerResponse = await openaiClient.responses.create({
          model: configuration?.model || process.env.OPENAI_MODEL || "gpt-4o-mini",
          instructions: [
            instructions || "You are a helpful AI assistant.",
            voiceAppointmentInstructions(),
          ].join("\n\n"),
          tools: APPOINTMENT_TOOLS,
          max_output_tokens: Math.min(
            Math.max(Number(configuration?.maxTokens || 1000), 1),
            4096,
          ),
          temperature: Math.min(Math.max(Number(configuration?.temperature || 0.7), 0), 2),
          previous_response_id: providerResponse.id,
          input: outputs,
        });
      }
    }
  } catch (error) {
    await ApiLog.create({ provider: "openai", endpoint: "responses.create", statusCode: 502, latencyMs: Date.now() - started, error: error.message });
    await SecurityLog.create({ eventType: "openai_request_failed", severity: "error", origin, details: { widgetId: widget.id } });
    return res.status(502).json({ message: "The AI provider could not complete the request." });
  }
  let reply = providerResponse.output_text || "";
  if (!reply.trim()) {
    await ApiLog.create({
      provider: "openai",
      endpoint: "responses.create",
      statusCode: 502,
      latencyMs: Date.now() - started,
      error: "The AI provider returned an empty response.",
    });
    return res.status(502).json({ message: "The AI provider returned an empty response. Please try again." });
  }
  if (fromVoice) {
    try {
      reply = await translateReply(
        reply,
        configuredAssistantLanguage(configuration),
        configuration,
        true,
      );
    } catch (error) {
      await ApiLog.create({
        provider: "openai",
        endpoint: "responses.enforce_voice_language",
        statusCode: 502,
        latencyMs: Date.now() - started,
        error: error.message,
      });
      return res.status(502).json({ message: "I could not keep the reply in the assigned language. Please try again." });
    }
  }
  await Message.create({
    conversationId: voiceSession.conversationId,
    role: "user",
    content,
    idempotencyKey: idempotencyKey || null,
  });
  await Message.create({
    conversationId: voiceSession.conversationId,
    role: "assistant",
    content: reply,
    providerResponseId: providerResponse.id || null,
  });
  await UsageLog.create({
    assistantId: widget.assistantId,
    widgetId: widget.id,
    eventType: "text_message",
  });
  res.set("Access-Control-Allow-Origin", origin);
  res.set("Cache-Control", "no-store");
  res.json({ message: reply, providerResponseId: providerResponse.id || null });
});

app.post("/api/public/widgets/:widgetId/voice/session", async (req, res) => {
  if (!requireDatabase(res)) return;
  const widget = await Widget.findOne({
    where: { publicId: req.params.widgetId, active: true, voiceEnabled: true },
    include: [
      { model: Assistant, as: "assistant", where: { active: true } },
      { model: WidgetDomain, as: "domains" },
    ],
  });
  if (!widget) return res.status(404).json({ message: "Voice chat unavailable." });
  const origin = publicOrigin(req);
  if (!isOriginAuthorized(origin, widget.domains || [])) {
    return res.status(403).json({ message: "This widget is not authorized for this website." });
  }
  const voiceSession = await findPublicSession(req);
  if (!voiceSession) return res.status(401).json({ message: "A valid widget session is required." });
  if (!openaiClient) return res.status(503).json({ message: "OpenAI is not configured on the server." });
  const sdp = normalizeSdpOffer(req.body?.sdp);
  if (
    !sdp ||
    sdp.length > 100_000 ||
    !/^v=0(?:\r?\n)/.test(sdp) ||
    !/^m=audio\s/m.test(sdp) ||
    !/^m=application\s/m.test(sdp)
  ) {
    return res.status(400).json({ message: "A valid WebRTC offer is required." });
  }
  const started = Date.now();
  let stage = "prepare_conversation";
  try {
    const assistant = await Assistant.findByPk(widget.assistantId, {
      include: [{ model: AssistantConfiguration, as: "configuration" }],
    });
    const storedConversationState = lockAssignedLanguage(
      voiceSession.conversation.intakeState,
      assistant?.configuration,
    );
    if (!voiceSession.conversation.intakeState?.assignedLanguage) {
      await voiceSession.conversation.update({ intakeState: storedConversationState });
    }
    const configuration = conversationConfiguration(
      assistant?.configuration,
      storedConversationState,
    );
    const session = buildRealtimeVoiceSession(configuration);
    if (voiceSession.conversation.kind !== "voice") {
      await voiceSession.conversation.update({ kind: "voice" });
    }
    const voiceGreeting =
      voiceSession.conversation.intakeState?.voiceGreeting ||
      await generateVoiceChatIntro(configuration, assistant?.name);
    const existingVoiceIntro = await Message.findOne({
      where: {
        conversationId: voiceSession.conversationId,
        role: "assistant",
        content: voiceGreeting,
      },
      attributes: ["id"],
    });
    if (!existingVoiceIntro) {
      await Message.create({
        conversationId: voiceSession.conversationId,
        role: "assistant",
        content: voiceGreeting,
      });
    }
    stage = "openai.realtime.calls.create";
    const response = await openaiClient.realtime.calls.create({ sdp, session });
    stage = "read_openai_sdp_answer";
    const answerSdp = await response.text();
    if (!answerSdp.trim().startsWith("v=0")) {
      throw new Error("OpenAI returned an invalid SDP answer.");
    }
    stage = "persist_voice_session";
    await voiceSession.update({
      providerSessionId: null,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      endedAt: null,
    });
    await UsageLog.create({ assistantId: widget.assistantId, widgetId: widget.id, eventType: "voice_session" });
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Cache-Control", "no-store");
    res.status(201).json({ sdp: answerSdp, session, expiresAt: voiceSession.expiresAt });
  } catch (error) {
    const details = {
      stage,
      providerStatus: error?.status || null,
      providerCode: error?.code || null,
      providerRequestId: error?.request_id || null,
      message: error?.message || String(error),
    };
    console.error("Voice chat initialization failed:", details);
    await ApiLog.create({
      provider: "openai",
      endpoint: "realtime.calls.create",
      statusCode: 502,
      latencyMs: Date.now() - started,
      error: JSON.stringify(details),
    });
    res.status(502).json({ message: "Could not initialize voice chat." });
  }
});

app.post("/api/public/widgets/:widgetId/voice/end", async (req, res) => {
  if (!requireDatabase(res)) return;
  const voiceSession = await findPublicSession(req);
  if (!voiceSession) return res.status(401).json({ message: "A valid widget session is required." });
  await voiceSession.update({ providerSessionId: null, status: "ended", endedAt: new Date() });
  await voiceSession.conversation.update({ status: "ended" });
  res.sendStatus(204);
});

app.get("/widget/loader.js", (_req, res) => {
  res.type("application/javascript");
  res.set("Cache-Control", "public, max-age=300");
  res.sendFile(path.join(publicWidgetDir, "loader.js"));
});

const callSessions = new Map();
const MAX_SPEECH_RETRIES = 2;
const MAX_CALL_TURNS = 20;
const CALL_END_PATTERN = /\b(goodbye|bye|that'?s all|that is all|nothing else|no thanks|no thank you|hang ?up)\b/i;

function buildConversationTwiml(prompt, { baseUrl, retry, language = "en-US" }) {
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();
  const gather = response.gather({
    input: "speech",
    action: `${baseUrl}/api/voice/twilio/converse?retry=${retry}`,
    method: "POST",
    language,
    speechModel: "phone_call",
    speechTimeout: "auto",
    timeout: 5,
    bargeIn: true,
  });
  gather.say({ voice: "alice" }, prompt);
  return response.toString();
}

const MAX_TOOL_ROUNDS = 3;
export function voiceAppointmentInstructions() {
  return [
    "When a caller asks to schedule an appointment, use the appointment tools; do not claim a request is booked unless the booking tool succeeds.",
    "Ask for any missing details: clinic, appointment date, patient name, contact phone number, and visit reason. If multiple clinics are available, ask which clinic.",
    "Check the clinic's real availability before offering a time. Times returned by the calendar are in that clinic's local timezone.",
    "After the caller chooses an available time, read back the clinic, date, local time, patient name, phone number, and visit reason, then ask for explicit confirmation. Call book_appointment only after the caller clearly confirms those details.",
    "The calendar entry is a pending appointment request awaiting doctor approval. Tell the caller it is awaiting confirmation, not that it is fully confirmed.",
  ].join(" ");
}

const APPOINTMENT_TOOLS = [
  {
    type: "function",
    name: "check_appointment_availability",
    description:
      "Check the clinic's real appointment calendar for open times on a specific date. Always call this before offering or booking any time to the caller.",
    parameters: {
      type: "object",
      properties: {
        clinicName: { type: "string", description: "The clinic name as discussed with the caller." },
        date: { type: "string", description: "Date to check, formatted YYYY-MM-DD." },
      },
      required: ["clinicName", "date"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    type: "function",
    name: "book_appointment",
    description:
      "Reserve an appointment slot for the caller. Only call this after check_appointment_availability has confirmed the exact date and time are available.",
    parameters: {
      type: "object",
      properties: {
        clinicName: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        time: {
          type: "string",
          description: "HH:mm in 24-hour time; must be one of the times check_appointment_availability returned as available.",
        },
        patientName: { type: "string" },
        contactPhone: { type: "string" },
        visitType: {
          type: ["string", "null"],
          description: "Reason for the visit, or null if the caller did not give one.",
        },
        callerConfirmed: {
          type: "boolean",
          description:
            "True only after the caller explicitly confirms the read-back of the appointment details.",
        },
      },
      required: [
        "clinicName",
        "date",
        "time",
        "patientName",
        "contactPhone",
        "visitType",
        "callerConfirmed",
      ],
      additionalProperties: false,
    },
    strict: true,
  },
];

async function resolveClinicByName(clinicName) {
  const clinics = await Clinic.findAll({ where: { active: true } });
  const normalized = String(clinicName || "").trim().toLowerCase();
  const clinic =
    clinics.find((candidate) => candidate.name.toLowerCase() === normalized) ||
    (normalized && clinics.find((candidate) => candidate.name.toLowerCase().includes(normalized))) ||
    (clinics.length === 1 ? clinics[0] : null);
  return { clinic: clinic || null, clinicNames: clinics.map((candidate) => candidate.name) };
}

// Executes a model-requested appointment tool call against the real calendar.
// Always returns a plain object (never throws) so the result can be safely
// serialized back to the model as the tool's output.
async function runAppointmentTool(name, rawArguments, session) {
  let args;
  try {
    args = JSON.parse(rawArguments || "{}");
  } catch {
    return { error: "Could not read the tool arguments." };
  }

  if (name === "book_appointment" && args.callerConfirmed !== true) {
    return {
      booked: false,
      error: "The caller must explicitly confirm the appointment details before booking.",
    };
  }

  if (!pgReady) {
    return { error: "The appointment calendar is not available right now." };
  }

  const { clinic, clinicNames } = await resolveClinicByName(args.clinicName);
  if (!clinic) {
    return {
      error: clinicNames.length
        ? `Clinic not recognized. Available clinics: ${clinicNames.join(", ")}.`
        : "No clinics are configured for scheduling.",
    };
  }

  if (name === "check_appointment_availability") {
    try {
      const result = await listAvailableSlots(clinic.id, args.date);
      return result.availableTimes.length
        ? {
            available: true,
            clinic: result.clinic.name,
            date: result.date,
            timezone: result.clinic.timezone,
            availableTimes: result.availableTimes,
          }
        : {
            available: false,
            clinic: result.clinic.name,
            date: result.date,
            timezone: result.clinic.timezone,
            reason: result.reason || "No open times that day.",
          };
    } catch (error) {
      return { error: error.message };
    }
  }

  if (name === "book_appointment") {
    const startsAtISO = localDateTimeToISO(args.date, args.time, clinic.timezone);
    if (!startsAtISO) {
      return { error: "The date or time format was invalid. Use YYYY-MM-DD and HH:mm." };
    }
    try {
      const appointment = await bookAppointmentSlot(clinic.id, startsAtISO, {
        patientName: args.patientName,
        contactPhone: args.contactPhone,
        visitType: args.visitType,
        callId: session?.callId || null,
      });
      return {
        booked: true,
        clinic: clinic.name,
        date: args.date,
        time: args.time,
        timezone: clinic.timezone,
        status: appointment.status,
      };
    } catch (error) {
      return { booked: false, error: error.message };
    }
  }

  return { error: `Unknown tool "${name}".` };
}

function buildClosingTwiml(message) {
  const response = new twilio.twiml.VoiceResponse();
  response.say({ voice: "alice" }, message);
  response.hangup();
  return response.toString();
}

async function resolveTwilioWorkspace(req, res, next) {
  if (!pgReady) return next();
  try {
    const callId = String(req.body?.CallSid || req.body?.callId || "");
    const isIncomingCall = req.path.endsWith("/incoming");
    const call = callId && !isIncomingCall ? await Call.findByPk(callId) : null;
    let workspaceId = call?.workspaceId || null;
    if (!workspaceId) {
      const toDigits = String(req.body?.To || "").replace(/\D/g, "");
      if (toDigits) {
        const settings = await ReceptionistSetting.findAll({
          attributes: ["workspaceId", "mainLine"],
        });
        const matches = settings.filter((setting) => {
          const configuredDigits = String(setting.mainLine || "").replace(/\D/g, "");
          return configuredDigits && configuredDigits.slice(-10) === toDigits.slice(-10);
        });
        if (matches.length === 1) workspaceId = matches[0].workspaceId;
      }
    }
    if (!workspaceId && !WORKSPACES_ENABLED) {
      const workspace = await Workspace.findOne({ where: { slug: DEFAULT_WORKSPACE_SLUG } });
      workspaceId = workspace?.id || null;
    }
    if (!workspaceId) {
      res.type("text/xml");
      return res.status(404).send(buildClosingTwiml("This phone number is not configured."));
    }
    req.workspaceId = workspaceId;
    return runWithWorkspace(workspaceId, next);
  } catch (error) {
    return next(error);
  }
}

function publicBaseUrl(req) {
  const proto = String(req.get("x-forwarded-proto") || req.protocol).split(",")[0].trim();
  const host = String(req.get("x-forwarded-host") || req.get("host")).split(",")[0].trim();
  return `${proto}://${host}`;
}

app.get("/api/health", async (_req, res) => {
  res.json({
    status: "ok",
    database: pgReady ? "postgres" : "fallback",
    message: pgReady ? "Connected to PostgreSQL." : "Using demo data fallback.",
    twilio: "configured per workspace",
  });
});

app.get("/api/auth/config", (_req, res) => {
  res.json({ workspacesEnabled: WORKSPACES_ENABLED });
});

app.post("/api/workspaces/register", workspaceRegistrationLimiter, async (req, res) => {
  if (!WORKSPACES_ENABLED) {
    return res.status(404).json({ message: "Workspace registration is disabled." });
  }
  if (!requireDatabase(res)) return;

  const name = String(req.body?.workspaceName || "").trim();
  const fullName = String(req.body?.fullName || "").trim();
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 120);

  if (!name || name.length > 120 || !fullName || fullName.length > 120 ||
      !EMAIL_PATTERN.test(email) || password.length < 8 || !slug) {
    return res.status(400).json({
      message: "A workspace name, full name, valid email, and password of at least 8 characters are required.",
    });
  }

  try {
    const user = await sequelize.transaction(async (transaction) => {
      const workspace = await Workspace.create({ name, slug, active: true }, { transaction });
      const clinicName = `${name} Clinic`.slice(0, 120);
      await Clinic.create({ workspaceId: workspace.id, name: clinicName }, { transaction });
      await ReceptionistSetting.create({
        workspaceId: workspace.id,
        clinics: [clinicName],
      }, { transaction });
      const createdUser = await User.create({
        workspaceId: workspace.id,
        fullName,
        email,
        role: "admin",
        active: true,
        passwordHash: await hashPassword(password),
      }, { transaction });
      const membership = await WorkspaceMembership.create({
        workspaceId: workspace.id,
        userId: createdUser.id,
        role: "admin",
        active: true,
      }, { transaction });
      await workspace.update({ ownerUserId: createdUser.id }, { transaction });
      return { user: createdUser, workspace, membership };
    });
    return res.status(201).json({
      token: signToken(user.user, user.membership),
      user: await serializeSessionUser(user.user, user.membership),
    });
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      return res.status(409).json({
        message: error.fields?.slug
          ? "A workspace with a similar name already exists. Choose a different name."
          : "A user with that email already exists.",
      });
    }
    console.error("Could not register workspace:", error.message);
    return res.status(500).json({ message: "Could not create the workspace." });
  }
});

function requireDatabase(res) {
  if (!pgReady) {
    res.status(503).json({ message: "PostgreSQL is not connected." });
    return false;
  }
  return true;
}

async function serializeSessionUser(user, selectedMembership = null) {
  const memberships = pgReady ? await listUserWorkspaceMemberships(user.id) : [];
  const current = memberships.find(
    ({ membership }) =>
      Number(membership.workspaceId) ===
      Number(selectedMembership?.workspaceId ?? user.workspaceId),
  ) || memberships[0] || null;
  const workspace = current?.workspace || null;
  return {
    ...sanitizeUser(user),
    role: current?.membership.role || user.role,
    providerId: current?.membership.providerId ?? null,
    workspaceId: workspace?.id ?? null,
    workspace: workspace
      ? { id: workspace.id, name: workspace.name, slug: workspace.slug }
      : null,
    workspaces: memberships.map(({ membership, workspace: memberWorkspace }) => ({
      id: memberWorkspace.id,
      name: memberWorkspace.name,
      slug: memberWorkspace.slug,
      role: membership.role,
      isWorkspaceOwner: memberWorkspace.ownerUserId === user.id,
    })),
    isWorkspaceOwner: Boolean(workspace && workspace.ownerUserId === user.id),
    workspacesEnabled: WORKSPACES_ENABLED,
  };
}

async function listUserWorkspaceMemberships(userId) {
  let workspaceId;
  if (!WORKSPACES_ENABLED) {
    const defaultWorkspace = await Workspace.findOne({
      where: { slug: DEFAULT_WORKSPACE_SLUG, active: true },
    });
    if (!defaultWorkspace) return [];
    workspaceId = defaultWorkspace.id;
  }

  const where = { userId, active: true };
  if (workspaceId) where.workspaceId = workspaceId;
  const memberships = await WorkspaceMembership.findAll({
    where,
    hooks: false,
    order: [["createdAt", "ASC"]],
  });
  if (!memberships.length) return [];
  const workspaces = await Workspace.findAll({
    where: {
      id: { [Op.in]: memberships.map((membership) => membership.workspaceId) },
      active: true,
    },
  });
  const workspaceById = new Map(workspaces.map((workspace) => [workspace.id, workspace]));
  return memberships.flatMap((membership) => {
    const workspace = workspaceById.get(membership.workspaceId);
    return workspace ? [{ membership, workspace }] : [];
  });
}

async function selectUserWorkspaceMembership(user) {
  const memberships = await listUserWorkspaceMemberships(user.id);
  return memberships.find(
    ({ workspace }) => Number(workspace.id) === Number(user.workspaceId),
  ) || memberships[0] || null;
}

function serializeWorkspaceMember(user, membership, workspace) {
  return {
    ...sanitizeUser(user),
    workspaceId: membership.workspaceId,
    role: membership.role,
    active: Boolean(user.active && membership.active),
    providerId: membership.providerId,
    isWorkspaceOwner: workspace?.ownerUserId === user.id,
  };
}

async function publicWorkspaceScope(req, res, next) {
  if (!pgReady) return next();
  const slug = WORKSPACES_ENABLED
    ? String(req.query.workspace || "").trim().toLowerCase()
    : DEFAULT_WORKSPACE_SLUG;
  if (!slug) {
    return res.status(400).json({ message: "A workspace slug is required." });
  }
  try {
    const workspace = await Workspace.findOne({ where: { slug, active: true } });
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    req.workspaceId = workspace.id;
    return runWithWorkspace(workspace.id, next);
  } catch (error) {
    return next(error);
  }
}

// Returns the provider id for a doctor account, or undefined after sending a 400 response.
async function validDoctorProviderId(value, res) {
  const providerId = Number(value);
  const provider =
    Number.isInteger(providerId) && providerId > 0 ? await Provider.findByPk(providerId) : null;
  if (!provider) {
    res.status(400).json({ message: "A doctor account must be linked to an existing provider." });
    return undefined;
  }
  return provider.id;
}

registerClinicAvailabilityRoutes(app, {
  requireAuth,
  requireRole,
  requireDatabase,
  publicWorkspaceScope,
});

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

app.post("/api/auth/login", loginRateLimiter, async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!email || !password) {
    return res.status(400).json({ message: "Email and password are required." });
  }

  const user = await findUserForLogin(email, () => pgReady);
  if (!user || !user.active || !(await verifyPassword(password, user.passwordHash))) {
    return res.status(401).json({ message: "Invalid email or password." });
  }

  const selected = pgReady ? await selectUserWorkspaceMembership(user) : null;
  if (pgReady && !selected) {
    return res.status(401).json({ message: "Invalid or expired session." });
  }
  if (typeof user.update === "function") {
    await user.update({ lastLoginAt: new Date() });
  }
  res.json({
    token: signToken(user, selected?.membership),
    user: await serializeSessionUser(user, selected?.membership),
  });
});

app.get("/api/auth/google-config", (_req, res) => {
  res.json({ clientId: getGoogleClientId() || null });
});

app.post("/api/auth/google", async (req, res) => {
  if (!getGoogleClientId()) {
    return res.status(503).json({ message: "Google sign-in is not configured." });
  }
  if (!requireDatabase(res)) return;

  const credential = String(req.body?.credential || "");
  if (!credential) {
    return res.status(400).json({ message: "A Google credential is required." });
  }

  let account;
  try {
    account = await verifyGoogleCredential(credential);
  } catch (error) {
    return res.status(401).json({ message: error.message || "Google sign-in failed." });
  }

  let user = await User.findOne({ where: { email: account.email } });
  if (user && !user.active) {
    return res.status(401).json({ message: "This account is disabled." });
  }
  if (!user) {
    if (WORKSPACES_ENABLED) {
      return res.status(403).json({
        message: "Ask your workspace administrator to create an account before signing in.",
      });
    }
    const workspace = await Workspace.findOne({ where: { slug: DEFAULT_WORKSPACE_SLUG } });
    if (!workspace) {
      return res.status(503).json({ message: "The default workspace is unavailable." });
    }
    // Accounts created from Google sign-in get a random password nobody knows, so they can
    // only sign in with Google unless an admin sets a password.
    user = await User.create({
      workspaceId: workspace.id,
      fullName: account.name.slice(0, 120),
      email: account.email,
      passwordHash: await hashPassword(randomBytes(32).toString("hex")),
      role: "client",
      active: true,
    });
    await WorkspaceMembership.create({
      workspaceId: workspace.id,
      userId: user.id,
      role: "client",
      active: true,
    });
  }

  const selected = await selectUserWorkspaceMembership(user);
  if (!selected) {
    return res.status(403).json({
      message: "Ask a workspace administrator to add your account to an active workspace.",
    });
  }
  await user.update({ lastLoginAt: new Date() });
  res.json({
    token: signToken(user, selected.membership),
    user: await serializeSessionUser(user, selected.membership),
  });
});

app.get("/api/auth/me", requireAuth, async (req, res) => {
  res.json(await serializeSessionUser(req.user, req.membership));
});

app.post("/api/auth/workspace", requireAuth, async (req, res) => {
  if (!requireDatabase(res)) return;
  const workspaceId = Number(req.body?.workspaceId);
  if (!Number.isInteger(workspaceId) || workspaceId <= 0) {
    return res.status(400).json({ message: "Choose a valid workspace." });
  }

  const [membership, workspace] = await Promise.all([
    WorkspaceMembership.findOne({
      where: { userId: req.user.id, workspaceId, active: true },
      hooks: false,
    }),
    Workspace.findOne({ where: { id: workspaceId, active: true } }),
  ]);
  if (
    !membership ||
    !workspace ||
    (!WORKSPACES_ENABLED && workspace.slug !== DEFAULT_WORKSPACE_SLUG)
  ) {
    return res.status(403).json({ message: "You do not have access to that workspace." });
  }

  const user = { ...req.user, workspaceId: workspace.id, role: membership.role };
  return res.json({
    token: signToken(user, membership),
    user: await serializeSessionUser(user, membership),
  });
});

app.post("/api/auth/logout", requireAuth, async (_req, res) => {
  res.sendStatus(204);
});

app.get("/api/auth/users", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;
  const workspace = await Workspace.findByPk(req.workspaceId);
  const memberships = await WorkspaceMembership.findAll({
    order: [["createdAt", "ASC"]],
  });
  if (!memberships.length) return res.json([]);
  const users = await User.findAll({
    where: { id: { [Op.in]: memberships.map((membership) => membership.userId) } },
    order: [["createdAt", "ASC"]],
  });
  const usersById = new Map(users.map((user) => [user.id, user]));
  res.json(memberships.flatMap((membership) => {
    const user = usersById.get(membership.userId);
    return user ? [serializeWorkspaceMember(user, membership, workspace)] : [];
  }));
});

app.post("/api/auth/users", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;

  const fullName = String(req.body?.fullName || "").trim();
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const role = String(req.body?.role || "staff");

  if (!fullName || !EMAIL_PATTERN.test(email) || password.length < 8) {
    return res.status(400).json({
      message: "A full name, a valid email, and a password of at least 8 characters are required.",
    });
  }
  if (!ROLES.includes(role)) {
    return res.status(400).json({ message: `Role must be one of: ${ROLES.join(", ")}.` });
  }
  const providerId = role === "doctor" ? await validDoctorProviderId(req.body?.providerId, res) : null;
  if (role === "doctor" && providerId === undefined) return;

  try {
    const { user, membership } = await sequelize.transaction(async (transaction) => {
      const user = await User.create({
        workspaceId: req.workspaceId,
        fullName,
        email,
        role,
        passwordHash: await hashPassword(password),
      }, { transaction });
      const membership = await WorkspaceMembership.create({
        workspaceId: req.workspaceId,
        userId: user.id,
        role,
        providerId,
        active: true,
      }, { transaction });
      return { user, membership };
    });
    const workspace = await Workspace.findByPk(req.workspaceId);
    res.status(201).json(serializeWorkspaceMember(user, membership, workspace));
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      return res.status(409).json({ message: "A user with that email already exists." });
    }
    console.error("Could not create user:", error.message);
    res.status(500).json({ message: "Could not create the user." });
  }
});

app.post("/api/auth/workspace-members", requireAuth, requireRole("admin"), async (req, res) => {
  if (!WORKSPACES_ENABLED) {
    return res.status(404).json({ message: "Cross-workspace membership is disabled." });
  }
  if (!requireDatabase(res)) return;
  const email = String(req.body?.email || "").trim().toLowerCase();
  const role = String(req.body?.role || "staff");
  if (!EMAIL_PATTERN.test(email)) {
    return res.status(400).json({ message: "Enter a valid email address." });
  }
  if (!ROLES.includes(role)) {
    return res.status(400).json({ message: `Role must be one of: ${ROLES.join(", ")}.` });
  }

  const user = await User.findOne({ where: { email } });
  if (!user) {
    return res.status(404).json({ message: "No account exists for that email address." });
  }
  if (!user.active) {
    return res.status(409).json({ message: "That account is disabled." });
  }
  const existing = await WorkspaceMembership.findOne({
    where: { userId: user.id, workspaceId: req.workspaceId },
  });
  if (existing) {
    return res.status(409).json({ message: "That user already belongs to this workspace." });
  }

  const providerId = role === "doctor" ? await validDoctorProviderId(req.body?.providerId, res) : null;
  if (role === "doctor" && providerId === undefined) return;
  let membership;
  try {
    membership = await WorkspaceMembership.create({
      userId: user.id,
      role,
      providerId,
      active: true,
    });
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      return res.status(409).json({ message: "That user already belongs to this workspace." });
    }
    console.error("Could not add workspace membership:", error.message);
    return res.status(500).json({ message: "Could not add the account to this workspace." });
  }
  const workspace = await Workspace.findByPk(req.workspaceId);
  return res.status(201).json(serializeWorkspaceMember(user, membership, workspace));
});

app.patch("/api/auth/users/:id", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;

  const user = await User.findByPk(req.params.id);
  if (!user) {
    return res.status(404).json({ message: "User not found." });
  }
  const membership = await WorkspaceMembership.findOne({
    where: { userId: user.id, workspaceId: req.workspaceId },
  });
  if (!membership) {
    return res.status(404).json({ message: "User is not a member of this workspace." });
  }

  const workspace = await Workspace.findByPk(req.workspaceId);
  const isWorkspaceOwner = workspace?.ownerUserId === user.id;
  const userUpdates = {};
  const membershipUpdates = {};
  if (req.body?.fullName !== undefined) userUpdates.fullName = String(req.body.fullName).trim();
  if (req.body?.active !== undefined) {
    if (isWorkspaceOwner && !req.body.active) {
      return res.status(400).json({ message: "The workspace owner cannot be disabled." });
    }
    userUpdates.active = Boolean(req.body.active);
  }
  if (req.body?.role !== undefined) {
    if (!ROLES.includes(req.body.role)) {
      return res.status(400).json({ message: `Role must be one of: ${ROLES.join(", ")}.` });
    }
    if (user.id === req.user.id && req.body.role !== "admin") {
      return res.status(400).json({ message: "You cannot remove your own admin role." });
    }
    if (isWorkspaceOwner && req.body.role !== "admin") {
      return res.status(400).json({ message: "The workspace owner must remain an administrator." });
    }
    membershipUpdates.role = req.body.role;
    if (req.body.role !== "doctor") membershipUpdates.providerId = null;
  }
  if (req.body?.providerId !== undefined) {
    const role = membershipUpdates.role || membership.role;
    const providerId = role === "doctor" ? await validDoctorProviderId(req.body.providerId, res) : null;
    if (role === "doctor" && providerId === undefined) return;
    membershipUpdates.providerId = providerId;
  }
  if (req.body?.password) {
    if (String(req.body.password).length < 8) {
      return res.status(400).json({ message: "Password must be at least 8 characters." });
    }
    userUpdates.passwordHash = await hashPassword(req.body.password);
  }

  if (Object.keys(userUpdates).length) await user.update(userUpdates);
  if (Object.keys(membershipUpdates).length) await membership.update(membershipUpdates);
  res.json(serializeWorkspaceMember(user, membership, workspace));
});

app.delete("/api/auth/users/:id", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;

  const user = await User.findByPk(req.params.id);
  if (!user) {
    return res.status(404).json({ message: "User not found." });
  }
  if (user.id === req.user.id) {
    return res.status(400).json({ message: "You cannot remove yourself from this workspace." });
  }
  const workspace = await Workspace.findByPk(req.workspaceId);
  if (workspace?.ownerUserId === user.id) {
    return res.status(400).json({ message: "The workspace owner cannot be removed." });
  }

  const membership = await WorkspaceMembership.findOne({
    where: { userId: user.id, workspaceId: req.workspaceId },
  });
  if (!membership) {
    return res.status(404).json({ message: "User is not a member of this workspace." });
  }
  await membership.destroy();
  res.sendStatus(204);
});

app.get("/api/voice/twilio/status", requireAuth, requireRole(...STAFF_ROLES), async (req, res) => {
  const webhookUrl = `${publicBaseUrl(req)}/api/voice/twilio/incoming`;
  if (!pgReady) {
    return res.json({
      configured: false,
      accountSid: "",
      authTokenConfigured: false,
      phoneNumber: null,
      testToNumber: null,
      webhookUrl,
      error: "Connect PostgreSQL to configure workspace Twilio settings.",
    });
  }

  const settings = await ReceptionistSetting.findOne();
  const base = {
    accountSid: settings?.twilioAccountSid || "",
    authTokenConfigured: Boolean(settings?.twilioAuthTokenEncrypted),
    phoneNumber: toE164(settings?.mainLine) || null,
    testToNumber: toE164(settings?.twilioTestToNumber) || null,
    webhookUrl,
  };
  if (!settings?.twilioAccountSid || !settings.twilioAuthTokenEncrypted) {
    return res.json({
      ...base,
      configured: false,
      error: "Enter this workspace's Twilio Account SID and Auth Token below.",
    });
  }

  try {
    const client = createWorkspaceTwilioClient(settings);
    await client.api.accounts(settings.twilioAccountSid).fetch();
    return res.json({ ...base, configured: true });
  } catch (error) {
    return res.json({
      ...base,
      configured: false,
      error: error.message.includes("WORKSPACE_SECRETS_KEY")
        ? error.message
        : `Twilio rejected the workspace credentials: ${error.message}`,
    });
  }
});

app.put("/api/voice/twilio/settings", requireAuth, requireRole("admin"), async (req, res) => {
  if (!requireDatabase(res)) return;
  const updates = {};

  try {
    if (req.body?.accountSid !== undefined) {
      const accountSid = optionalText(req.body.accountSid, "Twilio Account SID", 64);
      if (accountSid && !/^[a-zA-Z0-9]{6,64}$/.test(accountSid)) {
        return res.status(400).json({ message: "Enter a valid Twilio Account SID." });
      }
      updates.twilioAccountSid = accountSid;
    }

    if (req.body?.testToNumber !== undefined) {
      const testToNumber = optionalText(req.body.testToNumber, "Test destination", 40);
      if (testToNumber && !PHONE_PATTERN.test(testToNumber)) {
        return res.status(400).json({ message: "Test destination is not a valid phone number." });
      }
      updates.twilioTestToNumber = testToNumber;
    }
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }

  if (req.body?.authToken !== undefined) {
    const authToken = String(req.body.authToken || "");
    if (authToken.length > 256) {
      return res.status(400).json({ message: "Twilio Auth Token is too long." });
    }
    if (authToken) {
      try {
        updates.twilioAuthTokenEncrypted = encryptWorkspaceSecret(authToken);
      } catch (error) {
        return res.status(503).json({ message: error.message });
      }
    }
  }

  if (req.body?.clearAuthToken !== undefined) {
    if (typeof req.body.clearAuthToken !== "boolean") {
      return res.status(400).json({ message: "clearAuthToken must be true or false." });
    }
    if (req.body.clearAuthToken) updates.twilioAuthTokenEncrypted = "";
  }

  try {
    const settings = await getWorkspaceSettingsRow();
    await settings.update(updates);
    res.json({
      accountSid: settings.twilioAccountSid,
      authTokenConfigured: Boolean(settings.twilioAuthTokenEncrypted),
      phoneNumber: toE164(settings.mainLine) || null,
      testToNumber: toE164(settings.twilioTestToNumber) || null,
      webhookUrl: `${publicBaseUrl(req)}/api/voice/twilio/incoming`,
    });
  } catch (error) {
    console.error("Could not save workspace Twilio settings:", error.message);
    res.status(500).json({ message: "Could not save workspace Twilio settings." });
  }
});

async function generateAiGreeting(from, configuration = {}) {
  const intro =
    "Hello! My name is Vanessa, and I’m your Virtual Assistant. Before we begin, I’d like to let you know that this call may be recorded for quality assurance and training purposes. How may I assist you today?";
  const fallback = intro;

  if (!openaiClient) {
    return translateReply(
      fallback,
      configuredAssistantLanguage(configuration),
      configuration,
      true,
    );
  }

  try {
    const completion = await openaiClient.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      input: [
        {
          role: "system",
          content:
            process.env.OPENAI_SYSTEM_PROMPT ||
            "You are a calm clinic receptionist. Be warm, brief, and helpful.",
        },
        {
          role: "user",
          content:
            `Use this required introduction for a caller from ${from}, preserving its meaning and all required details: "${intro}" ` +
            "Keep the assistant's name Vanessa, the Virtual Assistant identity, the recording notice, and the closing question. " +
            `Communicate only in language code "${configuredAssistantLanguage(configuration)}". ` +
            "Do not add claims or questions. Return only the introduction.",
        },
      ],
    });

    return completion.output_text?.trim() || fallback;
  } catch (error) {
    console.warn("OpenAI greeting generation failed:", error.message);
    return fallback;
  }
}

app.get("/api/receptionist/questions", requireAuth, requireRole(...STAFF_ROLES), async (_req, res) => {
  receptionistQuestions = await readReceptionistQuestions();
  res.json(receptionistQuestions);
});

app.post("/api/receptionist/questions", requireAuth, requireRole(...STAFF_ROLES), async (req, res) => {
  const incoming = Array.isArray(req.body)
    ? req.body
    : Array.isArray(req.body?.questions)
      ? req.body.questions
      : [];

  try {
    receptionistQuestions = await saveReceptionistQuestions(incoming);
    res.json(receptionistQuestions);
  } catch (error) {
    res
      .status(400)
      .json({
        message: error.message || "Invalid receptionist question list.",
      });
  }
});

app.post("/api/voice/twilio/incoming", resolveTwilioWorkspace, async (req, res) => {
  const from = req.body?.From || "Unknown caller";
  const callId = req.body?.CallSid || `call-${Date.now()}`;
  const settings = await readReceptionistSettings();

  res.type("text/xml");

  if (!settings.enabled) {
    const message =
      "Thank you for calling. Our AI receptionist is currently unavailable. Please try again later.";
    await insertInboundCall({
      id: callId,
      from,
      outcome: "Unavailable",
      kind: "missed",
      message,
      summary:
        "Call received while the AI receptionist was disabled. No conversation was captured.",
    });
    return res.send(buildClosingTwiml(message));
  }

  if (!isWithinBusinessHours(settings, new Date())) {
    const message = `Thank you for calling. Our clinics are currently closed. Business hours are Monday to Friday, ${settings.hoursStart} to ${settings.hoursEnd}. Please call back during business hours.`;
    await insertInboundCall({
      id: callId,
      from,
      outcome: "After hours",
      kind: "missed",
      message,
      summary:
        "Call received outside business hours. No conversation was captured.",
    });
    return res.send(buildClosingTwiml(message));
  }

  const receptionistConfiguration = await readReceptionistConfiguration();
  const message = await generateAiGreeting(from, receptionistConfiguration);
  await insertInboundCall({
    id: callId,
    from,
    outcome: "Call in progress",
    kind: "handled",
    message,
    summary: "Incoming call answered by the AI receptionist.",
    summaryGeneratedBy: "in_progress",
  });

  const baseUrl = publicBaseUrl(req);
  const session = {
    callId,
    from,
    startedAt: Date.now(),
    transcript: [["AI receptionist", message]],
    baseUrl,
    previousResponseId: null,
    turns: 0,
    assignedLanguage: configuredAssistantLanguage(receptionistConfiguration),
    receptionistConfiguration,
  };
  callSessions.set(callId, session);
  await saveCallProgress(callId, session);
  res.send(buildConversationTwiml(message, {
    baseUrl,
    retry: 0,
    language: twilioSpeechLanguage(receptionistConfiguration),
  }));
});

// Drives a free-form AI conversation for the call, following the assistant's VMA
// script and instructions instead of a fixed step-by-step questionnaire.
async function readReceptionistInstructions() {
  try {
    const assistant = await Assistant.findOne({
      where: { active: true },
      include: [{ model: AssistantConfiguration, as: "configuration" }],
      order: [["createdAt", "ASC"]],
    });
    return assistant?.configuration?.instructions || "";
  } catch (error) {
    console.warn("Could not read receptionist instructions:", error.message);
    return "";
  }
}

async function readReceptionistConfiguration() {
  try {
    const assistant = await Assistant.findOne({
      where: { active: true },
      include: [{ model: AssistantConfiguration, as: "configuration" }],
      order: [["createdAt", "ASC"]],
    });
    return assistant?.configuration?.get
      ? assistant.configuration.get({ plain: true })
      : { ...(assistant?.configuration || {}) };
  } catch (error) {
    console.warn("Could not read receptionist assistant configuration:", error.message);
    return {};
  }
}

app.post("/api/voice/twilio/converse", resolveTwilioWorkspace, async (req, res) => {
  const callId = req.body?.CallSid;
  const session = callSessions.get(callId);
  res.type("text/xml");

  if (!session) {
    return res.send(
      buildClosingTwiml(
        "Sorry, we lost track of this call. Please call back and we will be glad to help.",
      ),
    );
  }

  const retry = Number(req.query.retry) || 0;
  const speech = String(req.body?.SpeechResult || "").trim();
  const speechConfidence = Number(req.body?.Confidence);
  console.info("Twilio speech result", {
    callId,
    retry,
    speech,
    confidence: Number.isFinite(speechConfidence) ? speechConfidence : null,
  });
  const lastPrompt =
    session.transcript[session.transcript.length - 1]?.[1] ||
    "Could you repeat that, please?";

  if (!speech && retry < MAX_SPEECH_RETRIES) {
    return res.send(
      buildConversationTwiml(lastPrompt, {
        baseUrl: session.baseUrl,
        retry: retry + 1,
        language: twilioSpeechLanguage(session.receptionistConfiguration),
      }),
    );
  }

  if (!speech) {
    callSessions.delete(callId);
    await finalizeAiCall(callId, session, { outcome: "Call ended early" });
    return res.send(
      buildClosingTwiml(
        "I'm having trouble hearing you. Please call back, and our care team will be glad to help. Goodbye.",
      ),
    );
  }

  session.transcript.push(["Caller", speech]);

  if (CALL_END_PATTERN.test(speech) || session.turns >= MAX_CALL_TURNS) {
    callSessions.delete(callId);
    await finalizeAiCall(callId, session, { outcome: "Call completed" });
    return res.send(
      buildClosingTwiml("Thank you for calling. Have a great day. Goodbye."),
    );
  }

  if (!openaiClient) {
    callSessions.delete(callId);
    await finalizeAiCall(callId, session, { outcome: "Call ended early" });
    return res.send(
      buildClosingTwiml(
        "I'm sorry, I'm unable to continue right now. Our care team will follow up with you. Goodbye.",
      ),
    );
  }

  let reply;
  const instructions = [
    await readReceptionistInstructions(),
    voiceAppointmentInstructions(),
  ].filter(Boolean).join("\n\n");
  try {
    let response = await openaiClient.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      instructions,
      input: speech,
      tools: APPOINTMENT_TOOLS,
      max_output_tokens: 600,
      temperature: 0.7,
      ...(session.previousResponseId
        ? { previous_response_id: session.previousResponseId }
        : {}),
    });

    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      const toolCalls = (response.output || []).filter((item) => item.type === "function_call");
      if (!toolCalls.length) break;
      const outputs = [];
      for (const call of toolCalls) {
        const result = await runAppointmentTool(call.name, call.arguments, session);
        outputs.push({
          type: "function_call_output",
          call_id: call.call_id,
          output: JSON.stringify(result),
        });
      }
      response = await openaiClient.responses.create({
        model: process.env.OPENAI_MODEL || "gpt-4o-mini",
        instructions,
        tools: APPOINTMENT_TOOLS,
        max_output_tokens: 600,
        temperature: 0.7,
        previous_response_id: response.id,
        input: outputs,
      });
    }

    reply = response.output_text?.trim();
    session.previousResponseId = response.id || session.previousResponseId;
  } catch (error) {
    console.warn("OpenAI call conversation failed:", error.message);
  }
  if (!reply) {
    reply = "I'm sorry, could you say that again?";
    reply = await translateReply(
      reply,
      session.assignedLanguage,
      session.receptionistConfiguration,
      true,
    );
  }

  session.turns += 1;
  session.transcript.push(["AI receptionist", reply]);
  await saveCallProgress(callId, session);
  res.send(buildConversationTwiml(reply, {
    baseUrl: session.baseUrl,
    retry: 0,
    language: twilioSpeechLanguage(session.receptionistConfiguration),
  }));
});

app.post("/api/voice/twilio/status", resolveTwilioWorkspace, async (req, res) => {
  const { CallSid, CallStatus, CallDuration } = req.body || {};

  if (CallStatus === "completed" && CallSid) {
    const session = callSessions.get(CallSid);
    if (session) {
      callSessions.delete(CallSid);
      await finalizeAiCall(CallSid, session, {
        outcome: "Call ended early",
        duration: CallDuration,
      });
    } else if (pgReady && CallDuration) {
      await Call.update(
        { duration: formatDuration(CallDuration) },
        { where: { id: CallSid } },
      );
    }
  }

  res.sendStatus(204);
});

app.get("/api/receptionist/settings", requireAuth, requireRole(...STAFF_ROLES), async (_req, res) => {
  res.json(await readReceptionistSettings());
});

app.put("/api/receptionist/settings", requireAuth, requireRole(...STAFF_ROLES), async (req, res) => {
  let next;
  try {
    next = mergeSettingsPatch(await readReceptionistSettings(), req.body || {});
  } catch (error) {
    return res.status(400).json({ message: error.message });
  }

  if (!pgReady) {
    return res
      .status(503)
      .json({ message: "PostgreSQL is not connected. Settings were not saved." });
  }

  try {
    await saveReceptionistSettings(next);
    res.json(next);
  } catch (error) {
    console.error("Could not save receptionist settings:", error.message);
    res.status(500).json({ message: "Could not save receptionist settings." });
  }
});

app.post("/api/voice/twilio/call", requireAuth, requireRole(...STAFF_ROLES), async (req, res) => {
  if (!pgReady) {
    return res.status(503).json({ message: "Connect PostgreSQL to configure workspace Twilio settings." });
  }

  const settings = await ReceptionistSetting.findOne();
  let client;
  try {
    client = settings ? createWorkspaceTwilioClient(settings) : null;
  } catch (error) {
    return res.status(503).json({ message: error.message });
  }
  if (!client) {
    return res.status(400).json({ message: "Configure this workspace's Twilio Account SID and Auth Token first." });
  }
  const { to, message, questions } = req.body || {};
  const destination = toE164(to || settings.twilioTestToNumber);
  const from = toE164(settings.mainLine);
  const configuredQuestions =
    Array.isArray(questions) && questions.length
      ? questions
      : receptionistQuestions;
  const questionPrompt = buildQuestionPromptList(configuredQuestions);
  const speechMessage = questionPrompt
    ? `${message || "Thank you for calling. A team member will assist you shortly."} The AI receptionist will ask: ${questionPrompt}.`
    : message ||
      "Thank you for calling. A team member will assist you shortly.";

  if (!destination || !from) {
    return res.status(400).json({
      message: "Set this workspace's main Twilio phone number and test destination before placing a test call.",
    });
  }

  try {
    const call = await client.calls.create({
      to: destination,
      from,
      twiml: `<Response><Say voice="alice">${speechMessage.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</Say><Pause length="1" /><Say voice="alice">You are now being connected to our clinic care team.</Say></Response>`,
    });

    res.status(201).json({
      ok: true,
      sid: call.sid,
      status: call.status,
      to: destination,
      from,
    });
  } catch (error) {
    res.status(500).json({
      message: error.message,
      details: error.code ? { code: error.code } : undefined,
    });
  }
});

function formatDuration(seconds) {
  const total = Number(seconds);
  if (!Number.isFinite(total) || total < 0) {
    return "—";
  }
  const minutes = Math.floor(total / 60);
  const remaining = Math.floor(total % 60);
  return `${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`;
}

function optionalText(value, name, max) {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value !== "string") {
    throw new Error(`${name} must be text.`);
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new Error(`${name} must be ${max} characters or fewer.`);
  }
  return trimmed;
}

function mergeSettingsPatch(current, body) {
  const next = { ...current };

  for (const field of ["enabled", "open24Hours"]) {
    if (field in body) {
      if (typeof body[field] !== "boolean") {
        throw new Error(`${field} must be true or false.`);
      }
      next[field] = body[field];
    }
  }

  if ("hoursStart" in body || "hoursEnd" in body) {
    const start = "hoursStart" in body ? body.hoursStart : current.hoursStart;
    const end = "hoursEnd" in body ? body.hoursEnd : current.hoursEnd;
    if (typeof start !== "string" || !TIME_PATTERN.test(start)) {
      throw new Error("Business hours start must be a time such as 08:00.");
    }
    if (typeof end !== "string" || !TIME_PATTERN.test(end)) {
      throw new Error("Business hours end must be a time such as 17:00.");
    }
    if (start >= end) {
      throw new Error("Business hours must end after they start.");
    }
    next.hoursStart = start;
    next.hoursEnd = end;
  }

  if ("telephonyProvider" in body) {
    if (!["", "twilio", "other"].includes(body.telephonyProvider)) {
      throw new Error("Unknown telephony provider.");
    }
    next.telephonyProvider = body.telephonyProvider;
  }

  if ("speechProvider" in body) {
    const speech = optionalText(body.speechProvider, "Speech provider", 40);
    next.speechProvider = speech || "Not connected";
  }

  if ("mainLine" in body) {
    const line = optionalText(body.mainLine, "Main line", 32);
    if (!PHONE_PATTERN.test(line)) {
      throw new Error("Main line may only contain digits, spaces, +, ( ), - and '.'.");
    }
    next.mainLine = line;
  }

  if ("clinics" in body) {
    if (!Array.isArray(body.clinics)) {
      throw new Error("Clinics must be a list.");
    }
    const clinics = body.clinics
      .map((clinic) => optionalText(clinic, "Clinic name", 80))
      .filter(Boolean);
    if (clinics.length === 0 || clinics.length > 10) {
      throw new Error("Provide between 1 and 10 clinic names.");
    }
    next.clinics = clinics;
  }

  return next;
}

async function readReceptionistSettings() {
  const row = pgReady ? await getWorkspaceSettingsRow() : null;
  if (!row) {
    return { ...defaultSettings, clinics: [...defaultClinics] };
  }

  return {
    enabled: row.enabled,
    recordingEnabled: false,
    hoursStart: row.hoursStart,
    hoursEnd: row.hoursEnd,
    open24Hours: row.open24Hours,
    telephonyProvider: row.telephonyProvider,
    speechProvider: row.speechProvider,
    mainLine: row.mainLine,
    clinics: row.clinics,
  };
}

async function saveReceptionistSettings(settings) {
  const row = await getWorkspaceSettingsRow();
  await row.update(settings);
}

async function getWorkspaceSettingsRow() {
  const [row] = await ReceptionistSetting.findOrCreate({
    where: { workspaceId: getWorkspaceId() },
    defaults: { clinics: defaultClinics },
  });
  return row;
}

function createWorkspaceTwilioClient(settings) {
  if (!settings?.twilioAccountSid || !settings.twilioAuthTokenEncrypted) return null;
  const authToken = decryptWorkspaceSecret(settings.twilioAuthTokenEncrypted);
  return twilio(settings.twilioAccountSid, authToken);
}

function isWithinBusinessHours(settings, now) {
  if (settings.open24Hours) {
    return true;
  }

  const day = now.getDay();
  if (day === 0 || day === 6) {
    return false;
  }

  const toMinutes = (time) => {
    const [hours, minutes] = time.split(":").map(Number);
    return hours * 60 + minutes;
  };
  const current = now.getHours() * 60 + now.getMinutes();
  return (
    current >= toMinutes(settings.hoursStart) &&
    current < toMinutes(settings.hoursEnd)
  );
}

function buildTemplateSummary(session) {
  const transcriptText = session.transcript
    .map(([speaker, text]) => `${speaker}: ${text}`)
    .join("\n");
  return `Caller: ${session.from}\n\nConversation:\n${transcriptText}`;
}

async function generateCallSummary(session) {
  const template = buildTemplateSummary(session);
  if (!openaiClient) {
    return { text: template, generatedBy: "template" };
  }

  const transcriptText = session.transcript
    .map(([speaker, text]) => `${speaker}: ${text}`)
    .join("\n");
  try {
    const completion = await openaiClient.responses.create({
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      input: [
        {
          role: "system",
          content:
            "You summarize clinic receptionist phone calls for the care team. Write a short structured summary using these labelled lines: Caller, Reason, Follow-up. Write 'not given' for unknown items. Do not give medical advice.",
        },
        {
          role: "user",
          content: `Transcript:\n${transcriptText}`,
        },
      ],
    });
    const text = completion.output_text?.trim();
    return text
      ? { text, generatedBy: "openai" }
      : { text: template, generatedBy: "template" };
  } catch (error) {
    console.warn("OpenAI call summary failed:", error.message);
    return { text: template, generatedBy: "template" };
  }
}

async function upsertCallTranscript(callId, lines) {
  await CallTranscript.upsert({ callId, entries: lines, workspaceId: getWorkspaceId() });
}

async function upsertCallSummary(callId, summary, generatedBy) {
  await AiSummary.upsert({
    workspaceId: getWorkspaceId(),
    callId,
    summary,
    generatedBy,
    generatedAt: new Date(),
  });
}

async function saveCallProgress(callId, session) {
  if (!pgReady) {
    return;
  }

  await upsertCallTranscript(callId, session.transcript);
  await Call.update(
    {
      duration: formatDuration(
        Math.round((Date.now() - session.startedAt) / 1000),
      ),
    },
    { where: { id: callId } },
  );
}

async function finalizeAiCall(callId, session, { outcome, duration }) {
  if (!pgReady) {
    console.warn("PostgreSQL is not connected. The AI call was not saved.");
    return;
  }

  const { text, generatedBy } = await generateCallSummary(session);
  await saveCallProgress(callId, session);
  const update = { outcome };
  if (duration) {
    update.duration = formatDuration(duration);
  }
  await Call.update(update, { where: { id: callId } });
  await upsertCallSummary(callId, text, generatedBy);
}

async function insertInboundCall({
  id,
  from,
  outcome,
  kind,
  message,
  summary,
  summaryGeneratedBy = "system",
}) {
  if (!pgReady) {
    return;
  }

  const digits = String(from).replace(/\D/g, "");
  await Call.findOrCreate({
    where: { id },
    defaults: {
      caller: `Caller ··· ${digits.slice(-4) || "unknown"}`,
      clinic: "Not yet selected",
      reason: "General inquiry",
      outcome,
      kind,
      duration: "—",
      title: `Conversation transcript · ${id}`,
    },
  });
  await upsertCallTranscript(id, [["AI receptionist", message]]);
  await upsertCallSummary(id, summary, summaryGeneratedBy);
}

async function readOrders() {
  if (!pgReady) {
    return fallbackOrders;
  }

  const rows = await Order.findAll({ order: [["createdAt", "DESC"]] });
  return rows.map((row) => ({
    id: row.id,
    initials: row.initials,
    name: row.name,
    date: row.date,
    amount: row.amount,
    status: row.status,
  }));
}

async function readCalls() {
  if (!pgReady) {
    return fallbackCalls;
  }

  const [rows, transcripts, summaries, voiceSessions] = await Promise.all([
    Call.findAll({ order: [["createdAt", "DESC"]] }),
    CallTranscript.findAll(),
    AiSummary.findAll(),
    VoiceSession.findAll({
      where: { endedAt: { [Op.ne]: null } },
      include: [
        {
          model: Conversation,
          as: "conversation",
          include: [
            { model: Message, as: "messages" },
            { model: Widget, as: "widget", attributes: ["name", "title"] },
          ],
        },
      ],
      order: [["endedAt", "DESC"]],
    }),
  ]);
  const entriesByCall = new Map(transcripts.map((t) => [t.callId, t.entries]));
  const summaryByCall = new Map(summaries.map((s) => [s.callId, s.summary]));
  const phoneCalls = rows.map((row) => ({
    id: row.id,
    caller: row.caller,
    clinic: row.clinic,
    reason: row.reason,
    outcome: row.outcome,
    kind: row.kind,
    duration: row.duration,
    createdAt: row.createdAt,
    title: row.title,
    lines: entriesByCall.get(row.id) || [],
    summary: summaryByCall.get(row.id) || "",
    recordingUrl: null,
  }));
  const voiceCalls = voiceSessions
    .filter((session) => session.conversation)
    .map((session) => {
      const conversation = session.conversation;
      const messages = [...(conversation.messages || [])].sort(
        (left, right) => left.createdAt - right.createdAt,
      );
      const durationSeconds = Math.max(
        0,
        Math.round((new Date(session.endedAt) - new Date(conversation.createdAt)) / 1000),
      );
      return {
        id: `voice-${session.id}`,
        caller: "Website voice caller",
        clinic: conversation.widget?.name || "AI widget",
        reason: "Website voice conversation",
        outcome: "Completed",
        kind: "handled",
        duration: formatDuration(durationSeconds),
        createdAt: session.endedAt,
        title: `Voice conversation · ${conversation.widget?.title || conversation.publicSessionId}`,
        lines: messages.map((message) => [
          message.role === "user" ? "Caller" : "AI assistant",
          message.content,
        ]),
        summary: messages.length
          ? "Voice widget conversation. Review the transcript before clinical use."
          : "No transcribed speech was saved for this voice session.",
        recordingUrl: null,
      };
    });
  return [...voiceCalls, ...phoneCalls].sort(
    (left, right) => new Date(right.createdAt || 0) - new Date(left.createdAt || 0),
  );
}

async function readReceptionistQuestions() {
  return pgReady ? readQuestions() : receptionistQuestions;
}

async function saveReceptionistQuestions(nextQuestions) {
  const sanitizedQuestions = Array.isArray(nextQuestions)
    ? nextQuestions
        .filter(
          (question) => question && question.prompt && question.prompt.trim(),
        )
        .map((question, index) => ({
          id: question.id ?? index + 1,
          code: question.code || undefined,
          section: question.section || undefined,
          prompt: question.prompt.trim(),
          type: question.type || "text",
          required: Boolean(question.required),
          options: Array.isArray(question.options) ? question.options : undefined,
          showIf: question.showIf || undefined,
        }))
    : [];

  if (!sanitizedQuestions.length) {
    throw new Error("At least one receptionist question is required.");
  }

  if (!pgReady) {
    receptionistQuestions = sanitizedQuestions;
    return receptionistQuestions;
  }

  receptionistQuestions = await writeQuestions(sanitizedQuestions);
  return receptionistQuestions;
}

app.get("/api/orders", requireAuth, requireRole(...STAFF_ROLES), async (_req, res) => {
  res.json(await readOrders());
});

app.get("/api/calls", requireAuth, requireRole(...STAFF_ROLES), async (_req, res) => {
  try {
    res.json(await readCalls());
  } catch (error) {
    console.error("Could not load calls from the database.", error);
    res.status(500).json({ message: "Could not load calls from the database." });
  }
});

app.post("/api/voice/calls/incoming", resolveTwilioWorkspace, async (req, res) => {
  const payload = req.body || {};
  const call = {
    id: `call-${Date.now()}`,
    caller: payload.caller || "Caller ··· unknown",
    clinic: payload.clinic || "Downtown",
    reason: payload.reason || "General inquiry",
    outcome: payload.outcome || "Completed",
    kind: "handled",
    duration: payload.duration || "00:45",
    title: `Conversation transcript · ${payload.id || "Call request"}`,
    lines: [
      [
        "AI receptionist",
        payload.message ||
          "Thank you for calling. A clinic representative will be with you shortly.",
      ],
      ["Caller", payload.caller || "I need to speak with a team member."],
    ],
    summary:
      payload.summary ||
      "Incoming call accepted and routed to the clinic workflow.",
  };

  if (pgReady) {
    await Call.create({
      id: call.id,
      caller: call.caller,
      clinic: call.clinic,
      reason: call.reason,
      outcome: call.outcome,
      kind: call.kind,
      duration: call.duration,
      title: call.title,
    });
    await upsertCallTranscript(call.id, call.lines);
    await upsertCallSummary(call.id, call.summary, "system");
  }

  res.status(201).json(call);
});

app.post("/api/voice/calls/:callId/transfer", requireAuth, requireRole(...STAFF_ROLES), async (req, res) => {
  const { destination = "front-desk" } = req.body || {};
  res.json({
    ok: true,
    callId: req.params.callId,
    destination,
    status: "transferred",
  });
});

app.get("/api/voice/calls/:callId/transcript", requireAuth, requireRole(...STAFF_ROLES), async (req, res) => {
  const call = (await readCalls()).find(
    (entry) => entry.id === req.params.callId,
  );

  if (!call) {
    return res.status(404).json({ message: "Call not found." });
  }

  res.json(call);
});

app.use(async (error, req, res, _next) => {
  await persistErrorLog({
    source: "application",
    level: "error",
    message: error?.message || "Unexpected application error.",
    method: req.method,
    path: req.originalUrl?.split("?")[0] || req.url,
    statusCode: Number(error?.status) >= 400 && Number(error?.status) < 600 ? Number(error.status) : 500,
    stack: error?.stack ? String(error.stack).slice(0, 8000) : null,
  }, req.workspaceId);
  res.status(Number(error?.status) >= 400 && Number(error?.status) < 600 ? Number(error.status) : 500)
    .json({ message: error?.publicMessage || "An unexpected error occurred." });
});

// Serves the built React app in production; nginx/the reverse proxy forwards all
// non-API traffic here. Not used in local dev, where Vite serves the client directly.
if (IS_PRODUCTION) {
  app.use(express.static(distDir));
  app.get(/^(?!\/api\/).*/, (_req, res) => {
    res.sendFile(path.join(distDir, "index.html"));
  });
}

export {
  app,
  buildConversationTwiml,
  buildRealtimeVoiceSession,
  cloneConversationState,
  conversationConfiguration,
  lockAssignedLanguage,
  normalizeSdpOffer,
  runAppointmentTool,
  twilioSpeechLanguage,
  validateTimeRange,
};

if (process.env.NODE_ENV !== "test") {
  validateAuthEnvironment();
  await initializeDatabase();
  app.listen(PORT, () => {
    console.log(`Express API running on http://localhost:${PORT}`);
  });
}
