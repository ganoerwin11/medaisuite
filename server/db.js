import { DataTypes, Op, Sequelize } from "sequelize";
import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

const DB_NAME = process.env.DB_NAME || "medai_suite";
const dbOptions = {
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 5432),
  username: process.env.DB_USER || "postgres",
  password: process.env.DB_PASSWORD || "",
  dialect: "postgres",
  logging: false,
};

export const sequelize = new Sequelize(DB_NAME, null, null, {
  ...dbOptions,
  define: { underscored: true, timestamps: true },
});

const workspaceContext = new AsyncLocalStorage();
export function workspacesEnabled(env = process.env) {
  return String(env.WORKSPACES_ENABLED || "").toLowerCase() === "true";
}
export const WORKSPACES_ENABLED = workspacesEnabled();
export const DEFAULT_WORKSPACE_SLUG = "default";

export function getWorkspaceId() {
  return workspaceContext.getStore()?.workspaceId ?? null;
}

export function runWithWorkspace(workspaceId, callback) {
  const id = Number(workspaceId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error("A valid workspace ID is required for this operation.");
  }
  return workspaceContext.run({ workspaceId: id }, callback);
}

sequelize.addHook("beforeDefine", (attributes, options) => {
  if (options.tableName !== "workspaces") {
    attributes.workspaceId = {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: "workspaces", key: "id" },
      onDelete: options.tableName === "users" ? "RESTRICT" : "CASCADE",
    };
  }
});

export const Workspace = sequelize.define(
  "Workspace",
  {
    name: { type: DataTypes.STRING(120), allowNull: false },
    slug: { type: DataTypes.STRING(120), allowNull: false, unique: true },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    ownerUserId: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "workspaces" },
);

const money = { type: DataTypes.STRING(20), allowNull: false };

export const Order = sequelize.define(
  "Order",
  {
    id: { type: DataTypes.STRING(64), primaryKey: true },
    initials: { type: DataTypes.STRING(8), allowNull: false },
    name: { type: DataTypes.STRING(120), allowNull: false },
    date: { type: DataTypes.STRING(80), allowNull: false },
    amount: money,
    status: { type: DataTypes.STRING(32), allowNull: false },
  },
  { tableName: "orders" },
);

export const ReceptionistSetting = sequelize.define(
  "ReceptionistSetting",
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    recordingEnabled: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    hoursStart: {
      type: DataTypes.STRING(5),
      allowNull: false,
      defaultValue: "08:00",
    },
    hoursEnd: {
      type: DataTypes.STRING(5),
      allowNull: false,
      defaultValue: "17:00",
    },
    open24Hours: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    telephonyProvider: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: "",
    },
    speechProvider: {
      type: DataTypes.STRING(40),
      allowNull: false,
      defaultValue: "Not connected",
    },
    mainLine: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "" },
    twilioAccountSid: { type: DataTypes.STRING(64), allowNull: false, defaultValue: "" },
    twilioAuthTokenEncrypted: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    twilioTestToNumber: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "" },
    clinics: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  },
  { tableName: "receptionist_settings" },
);

export const Question = sequelize.define(
  "Question",
  {
    code: { type: DataTypes.STRING(8), allowNull: true },
    section: { type: DataTypes.STRING(80), allowNull: true },
    prompt: { type: DataTypes.TEXT, allowNull: false },
    type: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "text" },
    required: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    options: { type: DataTypes.JSONB, allowNull: true },
    showIf: { type: DataTypes.JSONB, allowNull: true },
    sortOrder: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  { tableName: "questionnaire_questions" },
);

export const Call = sequelize.define(
  "Call",
  {
    id: { type: DataTypes.STRING(64), primaryKey: true },
    caller: { type: DataTypes.STRING(120), allowNull: false },
    clinic: { type: DataTypes.STRING(80), allowNull: false },
    reason: { type: DataTypes.STRING(160), allowNull: false },
    outcome: { type: DataTypes.STRING(40), allowNull: false },
    kind: { type: DataTypes.STRING(40), allowNull: false },
    duration: { type: DataTypes.STRING(20), allowNull: false },
    durationSeconds: { type: DataTypes.INTEGER, allowNull: true },
    title: { type: DataTypes.STRING(160), allowNull: false },
    recordingUrl: { type: DataTypes.TEXT, allowNull: true },
    recordingConsent: { type: DataTypes.BOOLEAN, allowNull: true },
    dataConsent: { type: DataTypes.BOOLEAN, allowNull: true },
    startedAt: { type: DataTypes.DATE, allowNull: true },
    endedAt: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: "calls" },
);

export const CallTranscript = sequelize.define(
  "CallTranscript",
  {
    callId: {
      type: DataTypes.STRING(64),
      primaryKey: true,
    },
    entries: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
  },
  { tableName: "call_transcripts" },
);

export const Patient = sequelize.define(
  "Patient",
  {
    patientNumber: { type: DataTypes.STRING(20), allowNull: true },
    firstName: { type: DataTypes.STRING(80), allowNull: false, defaultValue: "" },
    lastName: { type: DataTypes.STRING(80), allowNull: false, defaultValue: "" },
    dateOfBirth: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "" },
    phone: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "" },
    phoneKey: { type: DataTypes.STRING(10), allowNull: true, index: true },
    email: { type: DataTypes.STRING(160), allowNull: false, defaultValue: "" },
    address: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    preferredLanguage: {
      type: DataTypes.STRING(60),
      allowNull: false,
      defaultValue: "",
    },
    patientType: {
      type: DataTypes.STRING(40),
      allowNull: false,
      defaultValue: "New patient",
    },
  },
  { tableName: "patients" },
);

export const IntakeRecord = sequelize.define(
  "IntakeRecord",
  {
    callId: { type: DataTypes.STRING(64), allowNull: true },
    source: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "manual" },
    contactPhone: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "" },
    visitType: { type: DataTypes.STRING(80), allowNull: false, defaultValue: "" },
    chiefComplaint: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    symptoms: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    symptomOnset: { type: DataTypes.STRING(200), allowNull: false, defaultValue: "" },
    symptomSeverity: { type: DataTypes.INTEGER, allowNull: true },
    preferredDoctor: { type: DataTypes.STRING(160), allowNull: false, defaultValue: "" },
    preferredAppointment: {
      type: DataTypes.STRING(200),
      allowNull: false,
      defaultValue: "",
    },
    additionalNotes: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    priority: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "Routine" },
    intakeStatus: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: "Completed",
    },
    confirmedByCaller: { type: DataTypes.BOOLEAN, allowNull: true },
  },
  { tableName: "intake_records" },
);

export const QuestionnaireAnswer = sequelize.define(
  "QuestionnaireAnswer",
  {
    callId: { type: DataTypes.STRING(64), allowNull: true },
    questionCode: { type: DataTypes.STRING(16), allowNull: false },
    question: { type: DataTypes.TEXT, allowNull: false },
    answer: { type: DataTypes.JSONB, allowNull: false },
    answeredAt: { type: DataTypes.DATE, allowNull: false },
    verified: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { tableName: "questionnaire_answers" },
);

export const AiSummary = sequelize.define(
  "AiSummary",
  {
    callId: { type: DataTypes.STRING(64), allowNull: false, unique: true },
    structured: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    summary: { type: DataTypes.TEXT, allowNull: false },
    priority: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "Routine" },
    generatedBy: { type: DataTypes.STRING(20), allowNull: false },
    generatedAt: { type: DataTypes.DATE, allowNull: false },
  },
  { tableName: "ai_summaries" },
);

export const User = sequelize.define(
  "User",
  {
    fullName: { type: DataTypes.STRING(120), allowNull: false },
    email: { type: DataTypes.STRING(160), allowNull: false, unique: true },
    passwordHash: { type: DataTypes.STRING(120), allowNull: false },
    role: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "staff" },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    lastLoginAt: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: "users" },
);

export const Clinic = sequelize.define(
  "Clinic",
  {
    name: { type: DataTypes.STRING(120), allowNull: false },
    location: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    contactPhone: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "" },
    contactEmail: { type: DataTypes.STRING(160), allowNull: false, defaultValue: "" },
    timezone: {
      type: DataTypes.STRING(80),
      allowNull: false,
      defaultValue: "UTC",
    },
    appointmentDuration: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 30,
    },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "clinics" },
);

export const ClinicSchedule = sequelize.define(
  "ClinicSchedule",
  {
    dayOfWeek: { type: DataTypes.INTEGER, allowNull: false },
    openingTime: { type: DataTypes.STRING(5), allowNull: false },
    closingTime: { type: DataTypes.STRING(5), allowNull: false },
    breakStart: { type: DataTypes.STRING(5), allowNull: true },
    breakEnd: { type: DataTypes.STRING(5), allowNull: true },
    isOpen: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    appointmentDuration: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: "clinic_schedules",
    indexes: [
      {
        unique: true,
        fields: ["clinic_id", "day_of_week"],
      },
    ],
  },
);

export const ClinicClosure = sequelize.define(
  "ClinicClosure",
  {
    date: { type: DataTypes.DATEONLY, allowNull: false },
    reason: { type: DataTypes.STRING(200), allowNull: false, defaultValue: "" },
    type: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: "closure",
    },
    startTime: { type: DataTypes.STRING(5), allowNull: true },
    endTime: { type: DataTypes.STRING(5), allowNull: true },
  },
  {
    tableName: "clinic_closures",
    indexes: [{ fields: ["clinic_id", "date"] }],
  },
);

// Informational calendar entries (meetings, training, notes). They do not block bookings.
export const CalendarEvent = sequelize.define(
  "CalendarEvent",
  {
    title: { type: DataTypes.STRING(160), allowNull: false },
    date: { type: DataTypes.DATEONLY, allowNull: false },
    startTime: { type: DataTypes.STRING(5), allowNull: true },
    endTime: { type: DataTypes.STRING(5), allowNull: true },
    notes: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
  },
  {
    tableName: "calendar_events",
    indexes: [{ fields: ["clinic_id", "date"] }],
  },
);

export const Provider = sequelize.define(
  "Provider",
  {
    name: { type: DataTypes.STRING(120), allowNull: false },
    specialty: { type: DataTypes.STRING(120), allowNull: false, defaultValue: "" },
  },
  { tableName: "providers" },
);

export const WorkspaceMembership = sequelize.define(
  "WorkspaceMembership",
  {
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "users", key: "id" },
      onDelete: "CASCADE",
    },
    role: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "staff" },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    providerId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: "providers", key: "id" },
      onDelete: "SET NULL",
    },
  },
  {
    tableName: "workspace_memberships",
    indexes: [{ unique: true, fields: ["workspace_id", "user_id"] }],
  },
);

// A doctor's working hours on one weekday. A doctor with no rows uses the clinic's hours.
export const ProviderSchedule = sequelize.define(
  "ProviderSchedule",
  {
    dayOfWeek: { type: DataTypes.INTEGER, allowNull: false },
    startTime: { type: DataTypes.STRING(5), allowNull: false },
    endTime: { type: DataTypes.STRING(5), allowNull: false },
  },
  {
    tableName: "provider_schedules",
    indexes: [{ unique: true, fields: ["provider_id", "day_of_week"] }],
  },
);

export const AvailabilitySlot = sequelize.define(
  "AvailabilitySlot",
  {
    startsAt: { type: DataTypes.DATE, allowNull: false },
    endsAt: { type: DataTypes.DATE, allowNull: false },
    status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "open" },
  },
  { tableName: "availability_slots" },
);

export const Appointment = sequelize.define(
  "Appointment",
  {
    callId: { type: DataTypes.STRING(64), allowNull: true },
    startsAt: { type: DataTypes.DATE, allowNull: true },
    endsAt: { type: DataTypes.DATE, allowNull: true },
    visitType: { type: DataTypes.STRING(80), allowNull: false, defaultValue: "" },
    requestedTime: { type: DataTypes.STRING(200), allowNull: false, defaultValue: "" },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "Requested" },
    patientName: { type: DataTypes.STRING(160), allowNull: false, defaultValue: "" },
    contactPhone: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "" },
    notes: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    decidedAt: { type: DataTypes.DATE, allowNull: true },
    decisionNote: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    userId: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: "appointments" },
);

export const Assistant = sequelize.define(
  "Assistant",
  {
    publicId: { type: DataTypes.STRING(64), allowNull: false, unique: true, defaultValue: () => `as_${randomUUID().replaceAll("-", "")}` },
    name: { type: DataTypes.STRING(120), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "assistants" },
);

export const AssistantConfiguration = sequelize.define(
  "AssistantConfiguration",
  {
    instructions: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    welcomeMessage: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    model: { type: DataTypes.STRING(80), allowNull: false, defaultValue: "gpt-4o-mini" },
    voice: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "alloy" },
    language: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "en" },
    temperature: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0.7 },
    maxTokens: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1000 },
    knowledgeBase: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    tools: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    conversationLimit: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 50 },
    usageLimit: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1000 },
    intakeEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "assistant_configurations" },
);

export const Widget = sequelize.define(
  "Widget",
  {
    publicId: { type: DataTypes.STRING(64), allowNull: false, unique: true },
    name: { type: DataTypes.STRING(120), allowNull: false },
    title: { type: DataTypes.STRING(160), allowNull: false },
    welcomeMessage: { type: DataTypes.TEXT, allowNull: false, defaultValue: "" },
    primaryColor: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "#7c3aed" },
    secondaryColor: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "#f5f3ff" },
    buttonColor: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "#7c3aed" },
    position: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "bottom-right" },
    size: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "medium" },
    avatarUrl: { type: DataTypes.TEXT, allowNull: true },
    fontStyle: { type: DataTypes.STRING(80), allowNull: false, defaultValue: "Inter, sans-serif" },
    initialOpen: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    voiceEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    textEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    mobileBehavior: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "responsive" },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "widgets" },
);

export const WidgetDomain = sequelize.define(
  "WidgetDomain",
  {
    domain: { type: DataTypes.STRING(253), allowNull: false },
    active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  { tableName: "widget_domains" },
);

export const Conversation = sequelize.define(
  "Conversation",
  {
    publicSessionId: { type: DataTypes.STRING(64), allowNull: false, unique: true },
    kind: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "text" },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "active" },
    originDomain: { type: DataTypes.STRING(253), allowNull: true },
    startedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    endedAt: { type: DataTypes.DATE, allowNull: true },
    intakeState: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
  },
  { tableName: "conversations" },
);

export const Message = sequelize.define(
  "Message",
  {
    idempotencyKey: { type: DataTypes.STRING(128), allowNull: true, unique: true },
    role: { type: DataTypes.STRING(20), allowNull: false },
    content: { type: DataTypes.TEXT, allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "completed" },
    providerResponseId: { type: DataTypes.STRING(128), allowNull: true },
  },
  { tableName: "messages" },
);

export const VoiceSession = sequelize.define(
  "VoiceSession",
  {
    sessionToken: { type: DataTypes.STRING(128), allowNull: false, unique: true },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "active" },
    expiresAt: { type: DataTypes.DATE, allowNull: false },
    providerSessionId: { type: DataTypes.STRING(128), allowNull: true },
    endedAt: { type: DataTypes.DATE, allowNull: true },
  },
  { tableName: "voice_sessions" },
);

export const UsageLog = sequelize.define(
  "UsageLog",
  {
    eventType: { type: DataTypes.STRING(40), allowNull: false },
    quantity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    estimatedCostUsd: { type: DataTypes.DECIMAL(12, 6), allowNull: true },
    metadata: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
  },
  { tableName: "usage_logs" },
);

export const ApiLog = sequelize.define(
  "ApiLog",
  {
    provider: { type: DataTypes.STRING(40), allowNull: false },
    endpoint: { type: DataTypes.STRING(160), allowNull: false },
    statusCode: { type: DataTypes.INTEGER, allowNull: true },
    latencyMs: { type: DataTypes.INTEGER, allowNull: true },
    error: { type: DataTypes.TEXT, allowNull: true },
  },
  { tableName: "api_logs" },
);

export const ErrorLog = sequelize.define(
  "ErrorLog",
  {
    source: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "application" },
    level: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "error" },
    message: { type: DataTypes.TEXT, allowNull: false },
    method: { type: DataTypes.STRING(12), allowNull: true },
    path: { type: DataTypes.STRING(255), allowNull: true },
    statusCode: { type: DataTypes.INTEGER, allowNull: true },
    stack: { type: DataTypes.TEXT, allowNull: true },
    metadata: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
  },
  { tableName: "error_logs" },
);

export const SecurityLog = sequelize.define(
  "SecurityLog",
  {
    eventType: { type: DataTypes.STRING(80), allowNull: false },
    severity: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "info" },
    origin: { type: DataTypes.STRING(253), allowNull: true },
    ipAddress: { type: DataTypes.STRING(80), allowNull: true },
    details: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
  },
  { tableName: "security_logs" },
);

Patient.hasMany(IntakeRecord, { foreignKey: "patientId" });
IntakeRecord.belongsTo(Patient, { foreignKey: "patientId" });
IntakeRecord.hasMany(QuestionnaireAnswer, { foreignKey: "intakeId" });
QuestionnaireAnswer.belongsTo(IntakeRecord, { foreignKey: "intakeId" });
Patient.hasMany(Appointment, { foreignKey: "patientId" });
Appointment.belongsTo(Patient, { foreignKey: "patientId" });
Provider.hasMany(AvailabilitySlot, { foreignKey: "providerId" });
AvailabilitySlot.belongsTo(Provider, { foreignKey: "providerId" });
Provider.hasMany(Appointment, { foreignKey: "providerId" });
Appointment.belongsTo(Provider, { foreignKey: "providerId" });
Provider.hasMany(User, { foreignKey: "providerId", onDelete: "SET NULL" });
User.hasMany(Appointment, { foreignKey: "userId", onDelete: "SET NULL" });
Appointment.belongsTo(User, { foreignKey: "userId" });
AvailabilitySlot.hasOne(Appointment, { foreignKey: "slotId" });
Appointment.belongsTo(AvailabilitySlot, { foreignKey: "slotId" });
Clinic.hasMany(Provider, { foreignKey: "clinicId", onDelete: "CASCADE" });
Provider.belongsTo(Clinic, { foreignKey: "clinicId" });
Clinic.hasMany(Appointment, { foreignKey: "clinicId", onDelete: "CASCADE" });
Appointment.belongsTo(Clinic, { foreignKey: "clinicId" });
Clinic.hasMany(ClinicSchedule, {
  foreignKey: "clinicId",
  as: "schedules",
  onDelete: "CASCADE",
});
ClinicSchedule.belongsTo(Clinic, { foreignKey: "clinicId", as: "clinic" });
Clinic.hasMany(ClinicClosure, {
  foreignKey: "clinicId",
  as: "closures",
  onDelete: "CASCADE",
});
ClinicClosure.belongsTo(Clinic, { foreignKey: "clinicId", as: "clinic" });
Clinic.hasMany(CalendarEvent, { foreignKey: "clinicId", as: "events", onDelete: "CASCADE" });
CalendarEvent.belongsTo(Clinic, { foreignKey: "clinicId", as: "clinic" });
CalendarEvent.belongsTo(Provider, { foreignKey: "providerId", as: "provider" });
Provider.hasMany(ProviderSchedule, { foreignKey: "providerId", as: "schedules", onDelete: "CASCADE" });
ProviderSchedule.belongsTo(Provider, { foreignKey: "providerId", as: "provider" });
Call.belongsTo(Patient, { foreignKey: "patientId" });

Assistant.hasOne(AssistantConfiguration, { foreignKey: "assistantId", as: "configuration", onDelete: "CASCADE" });
AssistantConfiguration.belongsTo(Assistant, { foreignKey: "assistantId", as: "assistant" });
Assistant.hasMany(Widget, { foreignKey: "assistantId", as: "widgets", onDelete: "CASCADE" });
Widget.belongsTo(Assistant, { foreignKey: "assistantId", as: "assistant" });
Widget.hasMany(WidgetDomain, { foreignKey: "widgetId", as: "domains", onDelete: "CASCADE" });
WidgetDomain.belongsTo(Widget, { foreignKey: "widgetId", as: "widget" });
Assistant.hasMany(Conversation, { foreignKey: "assistantId", as: "conversations", onDelete: "CASCADE" });
Conversation.belongsTo(Assistant, { foreignKey: "assistantId", as: "assistant" });
Widget.hasMany(Conversation, { foreignKey: "widgetId", as: "conversations", onDelete: "SET NULL" });
Conversation.belongsTo(Widget, { foreignKey: "widgetId", as: "widget" });
Conversation.hasMany(Message, { foreignKey: "conversationId", as: "messages", onDelete: "CASCADE" });
Message.belongsTo(Conversation, { foreignKey: "conversationId", as: "conversation" });
Conversation.hasMany(VoiceSession, { foreignKey: "conversationId", as: "voiceSessions", onDelete: "CASCADE" });
VoiceSession.belongsTo(Conversation, { foreignKey: "conversationId", as: "conversation" });
Assistant.hasMany(UsageLog, { foreignKey: "assistantId", as: "usageLogs", onDelete: "SET NULL" });
UsageLog.belongsTo(Assistant, { foreignKey: "assistantId", as: "assistant" });
Widget.hasMany(UsageLog, { foreignKey: "widgetId", as: "usageLogs", onDelete: "SET NULL" });
UsageLog.belongsTo(Widget, { foreignKey: "widgetId", as: "widget" });
User.belongsTo(Workspace, { foreignKey: "workspaceId", as: "workspace", onDelete: "RESTRICT" });
Workspace.hasMany(WorkspaceMembership, { foreignKey: "workspaceId", as: "memberships", onDelete: "CASCADE" });
WorkspaceMembership.belongsTo(Workspace, { foreignKey: "workspaceId", as: "workspace" });
User.hasMany(WorkspaceMembership, { foreignKey: "userId", as: "workspaceMemberships", onDelete: "CASCADE" });
WorkspaceMembership.belongsTo(User, { foreignKey: "userId", as: "user", onDelete: "CASCADE" });
WorkspaceMembership.belongsTo(Provider, { foreignKey: "providerId", as: "provider", onDelete: "SET NULL" });

for (const model of Object.values(sequelize.models)) {
  if (model === User || !model.rawAttributes.workspaceId) continue;

  const applyWorkspaceFilter = (options) => {
    const workspaceId = getWorkspaceId();
    if (workspaceId == null) return;
    options.where = { ...(options.where || {}), workspaceId };
  };
  model.addHook("beforeFind", applyWorkspaceFilter);
  model.addHook("beforeCount", applyWorkspaceFilter);
  model.addHook("beforeBulkUpdate", (options) => {
    applyWorkspaceFilter(options);
    const workspaceId = getWorkspaceId();
    if (workspaceId != null) options.attributes.workspaceId = workspaceId;
  });
  model.addHook("beforeBulkDestroy", applyWorkspaceFilter);
  model.addHook("beforeCreate", (instance) => {
    const workspaceId = getWorkspaceId();
    if (workspaceId != null) instance.workspaceId = workspaceId;
  });
  model.addHook("beforeBulkCreate", (instances) => {
    const workspaceId = getWorkspaceId();
    if (workspaceId != null) {
      for (const instance of instances) instance.workspaceId = workspaceId;
    }
  });
  model.addHook("beforeUpsert", (values) => {
    const workspaceId = getWorkspaceId();
    if (workspaceId != null) values.workspaceId = workspaceId;
  });
  model.addHook("beforeUpdate", (instance) => {
    const workspaceId = getWorkspaceId();
    if (workspaceId != null && Number(instance.workspaceId) !== workspaceId) {
      throw new Error("A record cannot be moved to another workspace.");
    }
  });
  model.addHook("beforeDestroy", (instance) => {
    const workspaceId = getWorkspaceId();
    if (workspaceId != null && Number(instance.workspaceId) !== workspaceId) {
      throw new Error("A record cannot be deleted from another workspace.");
    }
  });
}

async function ensureDatabaseExists() {
  const admin = new Sequelize("postgres", null, null, {
    ...dbOptions,
    logging: false,
  });
  try {
    const [rows] = await admin.query(
      "SELECT 1 FROM pg_database WHERE datname = :name",
      { replacements: { name: DB_NAME } },
    );
    if (rows.length === 0) {
      await admin.query(`CREATE DATABASE "${DB_NAME}"`);
    }
  } finally {
    await admin.close();
  }
}

export async function connectAndSync() {
  await ensureDatabaseExists();
  await sequelize.authenticate();
  await sequelize.sync();
  const tenantModels = Object.values(sequelize.models).filter(
    (model) => model.rawAttributes.workspaceId,
  );
  for (const model of tenantModels) {
    const table = `"${model.getTableName()}"`;
    await sequelize.query(
      `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS "workspace_id" INTEGER`,
    );
  }
  const [workspace] = await Workspace.findOrCreate({
    where: { slug: DEFAULT_WORKSPACE_SLUG },
    defaults: {
      name: String(process.env.WORKSPACE_NAME || "Default Workspace").trim().slice(0, 120),
      slug: DEFAULT_WORKSPACE_SLUG,
    },
  });
  for (const model of tenantModels) {
    const tableName = String(model.getTableName());
    const table = `"${tableName}"`;
    await sequelize.query(
      `UPDATE ${table} SET "workspace_id" = :workspaceId WHERE "workspace_id" IS NULL`,
      { replacements: { workspaceId: workspace.id } },
    );
    const indexName = `${tableName}_workspace_id_idx`;
    await sequelize.query(`CREATE INDEX IF NOT EXISTS "${indexName}" ON ${table} ("workspace_id")`);
    const constraintName = `${tableName}_workspace_id_fkey`;
    const onDelete = model === User ? "RESTRICT" : "CASCADE";
    await sequelize.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = '${constraintName}'
        ) THEN
          ALTER TABLE ${table}
            ADD CONSTRAINT "${constraintName}"
            FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE ${onDelete};
        END IF;
      END $$;
    `);
    await sequelize.query(
      `ALTER TABLE ${table} ALTER COLUMN "workspace_id" SET NOT NULL`,
    );
  }
  await sequelize.query(`
    ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_workspace_id_fkey";
    ALTER TABLE "users"
      ADD CONSTRAINT "users_workspace_id_fkey"
      FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE RESTRICT;
  `);
  await sequelize.query(`
    CREATE SEQUENCE IF NOT EXISTS "receptionist_settings_id_seq";
    ALTER TABLE "receptionist_settings"
      ADD COLUMN IF NOT EXISTS "twilio_account_sid" VARCHAR(64) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS "twilio_auth_token_encrypted" TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS "twilio_test_to_number" VARCHAR(40) NOT NULL DEFAULT '';
  `);
  await sequelize.query(`
    ALTER TABLE "receptionist_settings"
      ALTER COLUMN "id" SET DEFAULT nextval('receptionist_settings_id_seq');
  `);
  await sequelize.query(`
    SELECT setval(
      'receptionist_settings_id_seq',
      GREATEST(COALESCE((SELECT MAX("id") FROM "receptionist_settings"), 0), 1),
      COALESCE((SELECT MAX("id") FROM "receptionist_settings"), 0) > 0
    );
  `);
  await sequelize.query('ALTER TABLE "clinics" DROP CONSTRAINT IF EXISTS "clinics_name_key"');
  await sequelize.query('ALTER TABLE "patients" DROP CONSTRAINT IF EXISTS "patients_patient_number_key"');
  await sequelize.query('ALTER TABLE "questionnaire_questions" DROP CONSTRAINT IF EXISTS "questionnaire_questions_code_key"');
  await sequelize.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS "receptionist_settings_workspace_id"
      ON "receptionist_settings" ("workspace_id");
    CREATE UNIQUE INDEX IF NOT EXISTS "clinics_workspace_id_name"
      ON "clinics" ("workspace_id", "name");
    CREATE UNIQUE INDEX IF NOT EXISTS "patients_workspace_id_patient_number"
      ON "patients" ("workspace_id", "patient_number");
    CREATE UNIQUE INDEX IF NOT EXISTS "questionnaire_questions_workspace_id_code"
      ON "questionnaire_questions" ("workspace_id", "code");
  `);
  await sequelize.query(`
    ALTER TABLE "appointments"
      ADD COLUMN IF NOT EXISTS "clinic_id" INTEGER REFERENCES "clinics"("id") ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS "ends_at" TIMESTAMP WITH TIME ZONE,
      ADD COLUMN IF NOT EXISTS "patient_name" VARCHAR(160) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS "contact_phone" VARCHAR(40) NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS "notes" TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS "provider_id" INTEGER REFERENCES "providers"("id") ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS "decided_at" TIMESTAMP WITH TIME ZONE,
      ADD COLUMN IF NOT EXISTS "decision_note" TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS "user_id" INTEGER REFERENCES "users"("id") ON DELETE SET NULL;
    ALTER TABLE "providers"
      ADD COLUMN IF NOT EXISTS "clinic_id" INTEGER REFERENCES "clinics"("id") ON DELETE CASCADE;
    ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "provider_id" INTEGER REFERENCES "providers"("id") ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS "appointments_clinic_id_starts_at"
      ON "appointments" ("clinic_id", "starts_at");
  `);
  await sequelize.query(`
    INSERT INTO "workspace_memberships"
      ("workspace_id", "user_id", "role", "active", "provider_id", "created_at", "updated_at")
    SELECT "workspace_id", "id", "role", TRUE, "provider_id", NOW(), NOW()
    FROM "users"
    ON CONFLICT ("workspace_id", "user_id") DO NOTHING;
  `);
  await sequelize.query('DROP TABLE IF EXISTS "voice_recordings"');
  await sequelize.query(
    'UPDATE "receptionist_settings" SET "recording_enabled" = FALSE WHERE "recording_enabled" = TRUE',
  );
  await sequelize.query(
    'UPDATE "calls" SET "recording_url" = NULL, "recording_consent" = NULL WHERE "recording_url" IS NOT NULL OR "recording_consent" IS NOT NULL',
  );
}

export function phoneDigits(value) {
  return String(value || "").replace(/\D/g, "");
}

export function phoneMatch(value) {
  const digits = phoneDigits(value);
  return digits.length >= 7 ? digits.slice(-10) : null;
}

export { Op };
