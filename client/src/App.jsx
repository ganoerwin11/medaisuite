import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  Bot,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareText,
  Moon,
  ShoppingBag,
  Phone,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Sun,
  UsersRound,
  X,
} from "lucide-react";
import { TelephonyProviderAdapter } from "./telephony/TelephonyProviderAdapter.js";
import { useAuth } from "./auth/AuthContext.jsx";
import { Login } from "./auth/Login.jsx";
import { UserManagement } from "./auth/UserManagement.jsx";
import { WorkspaceSwitcher } from "./auth/WorkspaceSwitcher.jsx";
import { VoiceWidgetManager } from "./VoiceWidgetManager.jsx";
import { AvailabilityCalendar } from "./calendar/AvailabilityCalendar.jsx";
import { ClientPortal } from "./calendar/ClientPortal.jsx";

const navigation = [
  {
    label: "Dashboard",
    icon: LayoutDashboard,
    view: "overview",
  },
  {
    label: "AI Workspace",
    icon: Bot,
    view: "ai-workspace",
    badge: "AI",
  },
  {
    label: "Availability Calendar",
    icon: CalendarDays,
    view: "calendar",
  },
  {
    label: "Question Setup",
    icon: MessageSquareText,
    view: "setup",
  },
];

const capabilities = [
  {
    icon: Phone,
    title: "AI-powered call answering",
    detail: "Natural conversations, FAQs, and clinic information",
  },
  {
    icon: CalendarDays,
    title: "Appointment management",
    detail: "Schedule, cancel, or reschedule visits",
  },
  {
    icon: Stethoscope,
    title: "Patient & provider lookup",
    detail: "Collect caller details and check doctor availability",
  },
  {
    icon: ArrowRight,
    title: "Human handoff & escalation",
    detail: "Transfer complex requests and urgent concerns to staff",
  },
  {
    icon: MessageSquareText,
    title: "Transcripts & call summaries",
    detail: "Review conversation notes and outcomes",
  },
  {
    icon: ShieldCheck,
    title: "Consent-aware call records",
    detail: "Recording controls and retention policy configuration",
  },
];

const defaultReceptionistQuestions = [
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

const defaultReceptionistSettings = {
  enabled: false,
  hoursStart: "08:00",
  hoursEnd: "17:00",
  open24Hours: false,
  telephonyProvider: "",
  speechProvider: "Not connected",
  mainLine: "",
  clinics: ["Sample Clinic", "Satellite Clinic"],
};

function LoadingScreen() {
  return (
    <div className="login-screen">
      <div className="login-card glass">
        <span className="brand-mark" aria-hidden="true">
          <Activity />
        </span>
        <p className="login-subtitle">Loading your workspace…</p>
      </div>
    </div>
  );
}

function DashboardContentSkeleton() {
  return (
    <div
      className="content dashboard-skeleton"
      role="status"
      aria-label="Loading workspace content"
      aria-busy="true"
    >
      <div className="dashboard-skeleton-heading" aria-hidden="true">
        <div className="skeleton-shimmer skeleton-heading-line" />
        <div className="skeleton-shimmer skeleton-copy-line" />
      </div>
      <div className="dashboard-skeleton-metrics" aria-hidden="true">
        {Array.from({ length: 4 }, (_, index) => (
          <div className="glass dashboard-skeleton-card" key={index}>
            <div className="skeleton-shimmer skeleton-line skeleton-line-medium" />
            <div className="skeleton-shimmer skeleton-metric-value" />
            <div className="skeleton-shimmer skeleton-line skeleton-line-short" />
          </div>
        ))}
      </div>
      <div className="dashboard-skeleton-panels" aria-hidden="true">
        <div className="glass dashboard-skeleton-card">
          <div className="skeleton-shimmer skeleton-line skeleton-line-medium" />
          <div className="skeleton-shimmer skeleton-chart-area" />
        </div>
        <div className="glass dashboard-skeleton-card">
          <div className="skeleton-shimmer skeleton-line skeleton-line-short" />
          <div className="skeleton-shimmer skeleton-chart-area" />
        </div>
      </div>
      <div className="glass dashboard-skeleton-activity" aria-hidden="true">
        <div className="skeleton-shimmer skeleton-line skeleton-line-medium" />
        {Array.from({ length: 4 }, (_, index) => (
          <div className="skeleton-shimmer skeleton-activity-row" key={index} />
        ))}
      </div>
    </div>
  );
}

function App() {
  const { status, user } = useAuth();
  if (status === "loading") return <LoadingScreen />;
  if (status !== "signedIn") return <Login />;
  if (user?.role === "client") {
    return <ClientPortal key={user.workspace?.id || "default"} />;
  }
  return <Dashboard key={user.workspace?.id || "default"} />;
}

function Dashboard() {
  const { user, logout, apiFetch } = useAuth();
  const [view, setView] = useState("overview");
  const [activeNav, setActiveNav] = useState("Dashboard");
  const [dashboardDataLoading, setDashboardDataLoading] = useState(true);
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [questionsLoading, setQuestionsLoading] = useState(true);
  const [darkMode, setDarkMode] = useState(false);
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState("Month");
  const [callFilter, setCallFilter] = useState("all");
  const [settings, setSettings] = useState(defaultReceptionistSettings);
  const provider = settings.telephonyProvider;
  const [twilioStatus, setTwilioStatus] = useState({ configured: false });
  const [twilioSettings, setTwilioSettings] = useState({
    accountSid: "",
    authToken: "",
    testToNumber: "",
  });
  const [twilioSaving, setTwilioSaving] = useState(false);
  const [customQuestions, setCustomQuestions] = useState(() => {
    try {
      const savedQuestions = localStorage.getItem("receptionistQuestions");
      if (!savedQuestions) {
        return defaultReceptionistQuestions;
      }

      const parsed = JSON.parse(savedQuestions);
      return Array.isArray(parsed) && parsed.length
        ? parsed
        : defaultReceptionistQuestions;
    } catch (error) {
      return defaultReceptionistQuestions;
    }
  });
  const [orders, setOrders] = useState([]);
  const [calls, setCalls] = useState([]);
  const [callsLoadError, setCallsLoadError] = useState("");
  const [dashboardDataError, setDashboardDataError] = useState("");
  const [errorLogs, setErrorLogs] = useState([]);
  const [errorLogsLoadError, setErrorLogsLoadError] = useState("");
  const [errorLogsLoading, setErrorLogsLoading] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState("");
  const initialContentLoading =
    dashboardDataLoading || settingsLoading || questionsLoading;

  useEffect(() => {
    async function loadDashboardData() {
      try {
        const [ordersResponse, callsResponse, twilioStatusResponse] =
          await Promise.all([
            apiFetch("/api/orders"),
            apiFetch("/api/calls"),
            apiFetch("/api/voice/twilio/status"),
          ]);

        const failures = [];
        if (ordersResponse.ok) {
          const nextOrders = await ordersResponse.json();
          if (Array.isArray(nextOrders)) setOrders(nextOrders);
          else failures.push("orders");
        } else {
          failures.push("orders");
        }

        if (callsResponse.ok) {
          const nextCalls = await callsResponse.json();
          if (Array.isArray(nextCalls)) {
            setCalls(nextCalls);
            setCallsLoadError("");
          } else {
            failures.push("calls");
            setCallsLoadError("Calls could not be loaded from the database.");
          }
        } else {
          failures.push("calls");
          setCallsLoadError("Calls could not be loaded from the database.");
        }

        if (twilioStatusResponse.ok) {
          const nextTwilioStatus = await twilioStatusResponse.json();
          setTwilioStatus(nextTwilioStatus);
          setTwilioSettings((current) => ({
            ...current,
            accountSid: nextTwilioStatus.accountSid || "",
            testToNumber: nextTwilioStatus.testToNumber || "",
            authToken: "",
          }));
          if (nextTwilioStatus.configured) {
            setToast(
              "Twilio is connected and ready for inbound voice routing.",
            );
          }
        }
        setDashboardDataError(
          failures.length
            ? `Could not load ${failures.join(" and ")} from the database.`
            : "",
        );
      } catch (error) {
        console.error("Could not load dashboard data.", error);
        setCallsLoadError("Calls could not be loaded. Please try again.");
        setDashboardDataError(
          "Dashboard data could not be loaded. Please try again.",
        );
      } finally {
        setDashboardDataLoading(false);
      }
    }

    loadDashboardData();
    const refreshCalls = window.setInterval(async () => {
      try {
        const response = await apiFetch("/api/calls");
        if (!response.ok) {
          setCallsLoadError("Calls could not be loaded from the database.");
          return;
        }
        const nextCalls = await response.json();
        if (Array.isArray(nextCalls)) {
          setCalls(nextCalls);
          setCallsLoadError("");
        } else {
          setCallsLoadError("Calls could not be loaded from the database.");
        }
      } catch (error) {
        console.warn("Could not refresh calls for the dashboard.", error);
        setCallsLoadError("Calls could not be loaded. Please try again.");
      }
    }, 15000);
    return () => window.clearInterval(refreshCalls);
  }, []);

  const telephonyAdapter = useMemo(
    () => new TelephonyProviderAdapter(provider || "unconfigured", apiFetch),
    [provider, apiFetch],
  );
  const navItems = useMemo(
    () =>
      user?.role === "admin"
        ? [
            ...navigation,
            { label: "User Management", icon: UsersRound, view: "users" },
            { label: "Error Logs", icon: AlertTriangle, view: "error-logs" },
          ]
        : navigation,
    [user],
  );
  const filteredOrders = useMemo(
    () =>
      orders.filter((order) =>
        `${order.id} ${order.name} ${order.status}`
          .toLowerCase()
          .includes(search.toLowerCase()),
      ),
    [search],
  );
  const filteredCalls = useMemo(
    () =>
      calls.filter((call) => {
        const matchesFilter = callFilter === "all" || call.kind === callFilter;
        const matchesSearch =
          `${call.caller} ${call.clinic} ${call.reason} ${call.outcome}`
            .toLowerCase()
            .includes(search.toLowerCase());
        return matchesFilter && matchesSearch;
      }),
    [calls, callFilter, search],
  );

  useEffect(() => {
    document.body.classList.toggle("dark-mode", darkMode);
    return () => document.body.classList.remove("dark-mode");
  }, [darkMode]);

  useEffect(() => {
    document.title = `${activeNav} · MedAI Suite`;
  }, [activeNav]);

  useEffect(() => {
    localStorage.setItem(
      "receptionistQuestions",
      JSON.stringify(customQuestions),
    );
  }, [customQuestions]);

  useEffect(() => {
    async function loadSavedQuestions() {
      try {
        const response = await apiFetch("/api/receptionist/questions");
        if (!response.ok) {
          return;
        }

        const savedQuestions = await response.json();
        if (Array.isArray(savedQuestions) && savedQuestions.length) {
          setCustomQuestions(savedQuestions);
        }
      } catch (error) {
        console.warn("Could not load saved receptionist questions.", error);
      } finally {
        setQuestionsLoading(false);
      }
    }

    loadSavedQuestions();
  }, []);

  useEffect(() => {
    if (view !== "error-logs" || user?.role !== "admin") return;
    async function loadErrorLogs() {
      setErrorLogsLoading(true);
      try {
        const response = await apiFetch("/api/error-logs");
        if (!response.ok) throw new Error("Could not load error logs.");
        const logs = await response.json();
        setErrorLogs(Array.isArray(logs) ? logs : []);
        setErrorLogsLoadError("");
      } catch (error) {
        setErrorLogsLoadError(error.message || "Could not load error logs.");
      } finally {
        setErrorLogsLoading(false);
      }
    }
    loadErrorLogs();
  }, [view, user?.role, apiFetch]);

  useEffect(() => {
    async function loadReceptionistSettings() {
      try {
        const response = await apiFetch("/api/receptionist/settings");
        if (response.ok) {
          setSettings(await response.json());
        }
      } catch (error) {
        console.warn("Could not load receptionist settings.", error);
      } finally {
        setSettingsLoading(false);
      }
    }

    loadReceptionistSettings();
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timeout = window.setTimeout(() => setToast(""), 2600);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  function navigate(item) {
    setActiveNav(item.label);
    setView(item.view);
    setMobileMenuOpen(false);
    if (item.anchor) {
      window.setTimeout(
        () =>
          document
            .getElementById(item.anchor)
            ?.scrollIntoView({ behavior: "smooth" }),
        0,
      );
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  async function handleProviderChange(nextProvider) {
    if (!(await saveSettings({ telephonyProvider: nextProvider }))) {
      return;
    }

    if (!nextProvider) {
      setToast("Telephony provider selection cleared.");
      return;
    }

    if (nextProvider === "twilio") {
      try {
        const response = await apiFetch("/api/voice/twilio/status");
        const status = response.ok ? await response.json() : null;
        if (status) {
          setTwilioStatus(status);
          setTwilioSettings((current) => ({
            ...current,
            accountSid: status.accountSid || "",
            testToNumber: status.testToNumber || "",
          }));
        }
        if (status?.configured) {
          setToast("Twilio is connected and ready for inbound voice routing.");
          return;
        }

        setToast(
          status?.error
            ? `Twilio is not connected. ${status.error}`
            : "Twilio is selected, but the backend could not confirm the provider status. Check that the server is running.",
        );
        return;
      } catch (error) {
        setToast(
          "Twilio selected, but the backend could not be reached. Check that the server is running.",
        );
        return;
      }
    }

    setToast(
      `${nextProvider === "twilio" ? "Twilio" : "Other provider"} selected. Connect your secure voice backend to enable calling.`,
    );
  }

  async function saveTwilioSettings() {
    setTwilioSaving(true);
    try {
      const response = await apiFetch("/api/voice/twilio/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(twilioSettings),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || "Could not save Twilio settings.");
      setTwilioSettings((current) => ({ ...current, authToken: "" }));

      const statusResponse = await apiFetch("/api/voice/twilio/status");
      const status = await statusResponse.json().catch(() => ({}));
      if (statusResponse.ok) {
        setTwilioStatus(status);
        setTwilioSettings((current) => ({
          ...current,
          accountSid: status.accountSid || "",
          testToNumber: status.testToNumber || "",
        }));
      }
      setToast(status.configured
        ? "Workspace Twilio settings saved and connected."
        : `Workspace Twilio settings saved. ${status.error || ""}`);
    } catch (error) {
      setToast(error.message || "Could not save workspace Twilio settings.");
    } finally {
      setTwilioSaving(false);
    }
  }

  async function saveSettings(patch) {
    try {
      const response = await apiFetch("/api/receptionist/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(
          result.message || "Could not save receptionist settings.",
        );
      }

      setSettings(result);
      return true;
    } catch (error) {
      setToast(error.message || "Could not save receptionist settings.");
      return false;
    }
  }

  function updateSettingDraft(field, value) {
    setSettings((current) => ({ ...current, [field]: value }));
  }

  function updateClinic(index, value) {
    setSettings((current) => ({
      ...current,
      clinics: current.clinics.map((name, i) => (i === index ? value : name)),
    }));
  }

  function addClinic() {
    setSettings((current) => ({
      ...current,
      clinics: [...current.clinics, ""],
    }));
  }

  function removeClinic(index) {
    setSettings((current) => ({
      ...current,
      clinics: current.clinics.filter((_, i) => i !== index),
    }));
  }

  async function saveClinics() {
    if (await saveSettings({ clinics: settings.clinics })) {
      setToast(
        "Clinic list saved. Callers will be asked which clinic they want.",
      );
    }
  }

  function buildQuestionPromptList(questions = customQuestions) {
    if (!Array.isArray(questions) || questions.length === 0) {
      return "";
    }

    return questions
      .filter((question) => question && question.prompt?.trim())
      .map(
        (question, index) =>
          `${index + 1}. ${question.prompt}${question.required ? " (required)" : ""}`,
      )
      .join(" ");
  }

  async function saveQuestionSetup(nextQuestions = customQuestions) {
    const questionsToSave = nextQuestions.filter(
      (question) => question?.prompt?.trim(),
    );
    if (questionsToSave.length === 0) {
      setToast("Add at least one question with text before saving.");
      return;
    }

    try {
      const response = await apiFetch("/api/receptionist/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questions: questionsToSave }),
      });

      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(
          result.message || "Unable to save the receptionist setup.",
        );
      }

      const savedQuestions = await response.json();
      setCustomQuestions(savedQuestions);
      setToast("Question setup saved for the AI receptionist.");
    } catch (error) {
      setToast(error.message || "Could not save the receptionist setup.");
    }
  }

  function addCustomQuestion() {
    setCustomQuestions((current) => [
      ...current,
      {
        id: Date.now(),
        prompt: "New question",
        type: "text",
        required: true,
      },
    ]);
  }

  function updateCustomQuestion(id, field, value) {
    setCustomQuestions((current) =>
      current.map((question) =>
        question.id === id ? { ...question, [field]: value } : question,
      ),
    );
  }

  function removeCustomQuestion(id) {
    setCustomQuestions((current) =>
      current.filter((question) => question.id !== id),
    );
  }

  async function handleTestReceptionist() {
    if (!provider) {
      setToast("Select a telephony provider before testing the receptionist.");
      return;
    }

    if (provider !== "twilio") {
      setToast(
        "Demo only: live voice tests require a connected backend, phone number, and speech services.",
      );
      return;
    }

    const questionPrompt = buildQuestionPromptList();
    const clinicNames = settings.clinics.join(" or ");
    const fullMessage = questionPrompt
      ? `Hello. This is the AI receptionist for ${clinicNames}. I will ask the caller the following questions: ${questionPrompt}. We are testing the live Twilio voice connection.`
      : `Hello. This is the AI receptionist for ${clinicNames}. We are testing the live Twilio voice connection.`;

    try {
      const response = await apiFetch("/api/voice/twilio/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: fullMessage,
          questions: customQuestions,
        }),
      });

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.message || "Unable to place the test call.");
      }

      setToast(`Twilio test call created successfully. SID: ${result.sid}`);
    } catch (error) {
      setToast(error.message || "The Twilio test call could not be placed.");
    }
  }

  const receptionistPage = (
    <Receptionist
      providerAdapter={telephonyAdapter}
      provider={provider}
      settings={settings}
      twilioConfigured={twilioStatus.configured}
      twilioStatus={twilioStatus}
      twilioSettings={twilioSettings}
      twilioSaving={twilioSaving}
      canManageTwilio={user?.role === "admin"}
      onTwilioSettingChange={(field, value) =>
        setTwilioSettings((current) => ({ ...current, [field]: value }))
      }
      onSaveTwilioSettings={saveTwilioSettings}
      onProviderChange={handleProviderChange}
      onSpeechProviderChange={(value) =>
        saveSettings({ speechProvider: value })
      }
      onSettingChange={updateSettingDraft}
      onSettingSave={saveSettings}
      onClinicChange={updateClinic}
      onClinicAdd={addClinic}
      onClinicRemove={removeClinic}
      onClinicsSave={saveClinics}
      onEnabledChange={(event) =>
        saveSettings({ enabled: event.target.checked })
      }
      onTest={handleTestReceptionist}
      onToast={setToast}
    />
  );

  return (
    <div className="app">
      <Sidebar
        activeNav={activeNav}
        mobileMenuOpen={mobileMenuOpen}
        onNavigate={navigate}
        onClose={() => setMobileMenuOpen(false)}
        navigation={navItems}
        user={user}
        onLogout={logout}
      />
      {mobileMenuOpen && (
        <button
          className="overlay visible"
          aria-label="Close navigation"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      <main className="main">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="icon-button mobile-menu"
              aria-label="Open navigation"
              onClick={() => setMobileMenuOpen(true)}
            >
              <Menu />
            </button>
            <div>
              <div className="page-heading">{activeNav}</div>
              <div className="breadcrumb">
                Workspace <span>/</span>{" "}
                <span>{activeNav}</span>
              </div>
            </div>
          </div>
          <div className="topbar-right">
            <label className="search" aria-label="Search orders and calls">
              <Search />
              <input
                type="search"
                placeholder="Search anything..."
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              {search && (
                <button
                  className="search-clear"
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearch("")}
                >
                  <X />
                </button>
              )}
            </label>
            <button
              className="icon-button"
              aria-label="Notifications"
              onClick={() => setToast("You're all caught up on notifications.")}
            >
              <span className="notification-dot" />
              <Activity />
            </button>
            <button
              className="icon-button"
              aria-label={
                darkMode
                  ? "Switch to light appearance"
                  : "Switch to dark appearance"
              }
              onClick={() => setDarkMode((current) => !current)}
            >
              {darkMode ? <Sun /> : <Moon />}
            </button>
          </div>
        </header>

        {initialContentLoading ? (
          <DashboardContentSkeleton />
        ) : view === "overview" ? (
          <Overview
            period={period}
            onPeriodChange={setPeriod}
            orders={filteredOrders}
            calls={calls}
            visibleCalls={filteredCalls}
            callsLoadError={callsLoadError}
            callFilter={callFilter}
            onCallFilter={setCallFilter}
            dataError={dashboardDataError}
          />
        ) : view === "users" ? (
          <UserManagement onToast={setToast} />
        ) : view === "error-logs" ? (
          <ErrorLogs
            logs={errorLogs}
            loadError={errorLogsLoadError}
            loading={errorLogsLoading}
            onRefresh={async () => {
              setErrorLogsLoading(true);
              try {
                const response = await apiFetch("/api/error-logs");
                if (!response.ok) throw new Error("Could not refresh error logs.");
                const logs = await response.json();
                setErrorLogs(Array.isArray(logs) ? logs : []);
                setErrorLogsLoadError("");
              } catch (error) {
                setErrorLogsLoadError(error.message || "Could not refresh error logs.");
              } finally {
                setErrorLogsLoading(false);
              }
            }}
          />
        ) : view === "setup" ? (
          <QuestionSetup
            questions={customQuestions}
            onAddQuestion={addCustomQuestion}
            onUpdateQuestion={updateCustomQuestion}
            onRemoveQuestion={removeCustomQuestion}
            onSave={() => saveQuestionSetup(customQuestions)}
            onToast={setToast}
          />
        ) : view === "ai-workspace" ? (
          <div className="content ai-workspace-content">
            {receptionistPage}
            <VoiceWidgetManager onToast={setToast} />
          </div>
        ) : view === "calendar" ? (
          <AvailabilityCalendar onToast={setToast} />
        ) : (
          <div className="content">{receptionistPage}</div>
        )}
      </main>
      {toast && (
        <div className="toast visible" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}

function ErrorLogs({ logs, loadError, loading, onRefresh }) {
  return (
    <div className="content error-logs-content">
      <section className="panel table-panel error-logs-panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Application error logs</h2>
            <p className="panel-subtitle">HTTP and application failures, newest first</p>
          </div>
          <button className="subtle-button" type="button" onClick={onRefresh}>
            Refresh
          </button>
        </div>
        {loading ? (
          <div
            className="error-logs-skeleton"
            role="status"
            aria-label="Loading error logs"
            aria-busy="true"
          >
            {Array.from({ length: 5 }, (_, index) => (
              <div className="skeleton-shimmer error-logs-skeleton-row" key={index} />
            ))}
          </div>
        ) : loadError ? (
          <p className="error-logs-empty error" role="alert">{loadError}</p>
        ) : logs.length === 0 ? (
          <p className="error-logs-empty">No application errors have been recorded.</p>
        ) : (
          <div className="table-scroll">
            <table className="error-logs-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Level</th>
                  <th>Request</th>
                  <th>Status</th>
                  <th>Message</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log, index) => (
                  <tr key={log.id || `${log.createdAt || log.created_at || index}-${index}`}>
                    <td>
                      {log.createdAt || log.created_at
                        ? new Date(log.createdAt || log.created_at).toLocaleString()
                        : "Recently"}
                    </td>
                    <td><span className="error-level">{log.level || "error"}</span></td>
                    <td>{[log.method, log.path].filter(Boolean).join(" ") || log.source || "-"}</td>
                    <td>{log.statusCode || "-"}</td>
                    <td className="error-message">{log.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Sidebar({ activeNav, mobileMenuOpen, onNavigate, onClose, navigation, user, onLogout }) {
  const initials = (user?.fullName || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "?";

  return (
    <aside
      className={`sidebar${mobileMenuOpen ? " open" : ""}`}
      aria-label="Main navigation"
    >
      <a
        className="brand"
        href="#"
        onClick={(event) => event.preventDefault()}
        aria-label="MedAI Suite home"
      >
        <span className="brand-mark" aria-hidden="true">
          <Activity />
        </span>
        <span className="brand-copy">
          <span className="brand-name">
            MedAI<span className="brand-light">Suite</span>
          </span>
          <span className="brand-subtitle">Clinic platform</span>
        </span>
      </a>
      <p className="nav-label">Workspace</p>
      <ul className="nav-list">
        {navigation.map((item) => (
          <NavItem
            key={item.label}
            item={item}
            active={activeNav === item.label}
            onClick={() => onNavigate(item)}
          />
        ))}
      </ul>
      <div className="sidebar-spacer" />
      <div className="help-card">
        <strong>Need a hand?</strong>
        <p>
          Our support team is here to help you get the most out of MedAI Suite.
        </p>
        <a href="mailto:support@sampleclinic.com">Visit help center &rarr;</a>
      </div>
      <WorkspaceSwitcher className="sidebar-workspace-switcher" />
      <div className="profile">
        <div className="avatar" aria-hidden="true">
          {initials}
        </div>
        <div>
          <div className="profile-name">{user?.fullName || "Signed in"}</div>
          <div className="profile-role">
            {user?.isWorkspaceOwner ? "Workspace owner" : user?.role === "admin" ? "Workspace admin" : "Clinic staff"}
          </div>
          {user?.workspacesEnabled && user.workspace?.name && (
            <div className="profile-role">{user.workspace.name}</div>
          )}
        </div>
        <button className="profile-more" aria-label="Log out" onClick={onLogout}>
          <LogOut />
        </button>
      </div>
      <button
        className="sidebar-close"
        aria-label="Close navigation"
        onClick={onClose}
      >
        <X />
      </button>
    </aside>
  );
}

function NavItem({ item, active, onClick }) {
  const Icon = item.icon;
  return (
    <li>
      <button
        className={`nav-link${active ? " active" : ""}`}
        aria-current={active ? "page" : undefined}
        onClick={onClick}
      >
        <span className="nav-icon">
          <Icon />
        </span>
        {item.label}
        {item.badge && (
          <span
            className={`nav-badge${item.badge === "AI" ? " ai-badge" : ""}`}
          >
            {item.badge}
          </span>
        )}
      </button>
    </li>
  );
}

const currencyFormatter = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});

function parseOrderAmount(amount) {
  const parsedAmount = Number.parseFloat(String(amount ?? "").replace(/[^0-9.-]/g, ""));
  return Number.isFinite(parsedAmount) ? parsedAmount : 0;
}

function formatCompactCurrency(amount) {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(amount);
}

function getRevenueChartData(orders, period) {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  let start;
  let bucketCount;

  if (period === "Week") {
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    bucketCount = 7;
  } else if (period === "Year") {
    start = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    bucketCount = 12;
  } else {
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
    bucketCount = 5;
  }

  const values = Array(bucketCount).fill(0);
  for (const order of orders) {
    if (String(order.status).toLowerCase() !== "paid") continue;
    const date = new Date(order.date || order.createdAt);
    if (!Number.isFinite(date.getTime()) || date < start || date > end) continue;

    const bucketIndex =
      period === "Week"
        ? Math.floor((new Date(date.getFullYear(), date.getMonth(), date.getDate()) - start) / 86400000)
        : period === "Year"
          ? (date.getFullYear() - start.getFullYear()) * 12 + date.getMonth() - start.getMonth()
          : Math.min(bucketCount - 1, Math.floor((date - start) / (6 * 86400000)));
    if (bucketIndex >= 0 && bucketIndex < bucketCount) {
      values[bucketIndex] += parseOrderAmount(order.amount);
    }
  }

  const labels = values.map((_, index) => {
    const date = new Date(start);
    if (period === "Week") {
      date.setDate(start.getDate() + index);
      return date.toLocaleDateString(undefined, { weekday: "short" });
    }
    if (period === "Year") {
      date.setMonth(start.getMonth() + index);
      return date.toLocaleDateString(undefined, { month: "short" });
    }
    date.setDate(start.getDate() + index * 6);
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  });

  const maxValue = Math.max(...values);
  const scaleMax = maxValue || 1;
  const points = values.map((value, index) => ({
    x: 42 + (608 * index) / Math.max(1, bucketCount - 1),
    y: 154 - (value / scaleMax) * 130,
  }));
  const linePath = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`)
    .join(" ");
  const areaPath = `${linePath} L${points[points.length - 1].x} 154 L42 154 Z`;
  const revenue = values.reduce((total, value) => total + value, 0);

  return { labels, points, linePath, areaPath, revenue, maxValue };
}

function formatActivityDate(value) {
  if (!value) return "Saved record";
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString()
    : "Saved record";
}

function Overview({
  period,
  onPeriodChange,
  orders,
  calls,
  visibleCalls,
  callsLoadError,
  callFilter,
  onCallFilter,
  dataError,
}) {
  const paidOrders = orders.filter(
    (order) => String(order.status).toLowerCase() === "paid",
  );
  const totalRevenue = paidOrders.reduce(
    (total, order) => total + parseOrderAmount(order.amount),
    0,
  );
  const handledCalls = calls.filter((call) => call.kind === "handled").length;
  const escalatedCalls = calls.filter((call) => call.kind === "escalated").length;
  const missedCalls = calls.filter((call) => call.kind === "missed").length;
  const otherCalls = Math.max(
    0,
    calls.length - handledCalls - escalatedCalls - missedCalls,
  );
  const callOutcomes = [
    { name: "Handled", count: handledCalls, color: "purple" },
    { name: "Escalated", count: escalatedCalls, color: "blue" },
    { name: "Missed", count: missedCalls, color: "green" },
    { name: "Other", count: otherCalls, color: "orange" },
  ];
  const circumference = 2 * Math.PI * 50;
  let consumedCircumference = 0;
  const chartData = getRevenueChartData(orders, period);
  const rangeLabel =
    period === "Week"
      ? "Last 7 days"
      : period === "Year"
        ? "Last 12 months"
        : "Last 30 days";
  const gridLines = [24, 67, 110, 153];
  const chartScaleMax = chartData.maxValue || 0;

  return (
    <div className="content" id="dashboardView">
      <section className="welcome-row">
        <div>
          <h1>
            Dashboard <Sparkles className="greeting-sparkle" />
          </h1>
          <p className="welcome-copy">
            A live overview of orders and calls saved in your workspace.
          </p>
        </div>
        <div className="date-control" aria-label={`Chart range: ${rangeLabel}`}>
          <CalendarDays />
          {rangeLabel}
          <ChevronDown />
        </div>
      </section>
      {dataError && (
        <p className="dashboard-data-error" role="alert">
          {dataError}
        </p>
      )}
      <section className="metric-grid" aria-label="Database metrics">
        <Metric
          label="Paid revenue"
          value={currencyFormatter.format(totalRevenue)}
          note={`${paidOrders.length} paid orders`}
          icon={Activity}
          tone="purple"
        />
        <Metric
          label="Total orders"
          value={orders.length.toLocaleString()}
          note="Saved orders"
          icon={ShoppingBag}
          tone="blue"
        />
        <Metric
          label="Calls received"
          value={calls.length.toLocaleString()}
          note="Saved call records"
          icon={Phone}
          tone="green"
        />
        <Metric
          label="Calls handled"
          value={handledCalls.toLocaleString()}
          note={calls.length ? `${Math.round((handledCalls / calls.length) * 100)}% of calls` : "No call records"}
          icon={Check}
          tone="orange"
        />
      </section>
      <section className="chart-grid" id="analytics">
        <article className="panel glass">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Revenue overview</h2>
              <p className="panel-subtitle">
                Paid orders recorded during this period
              </p>
            </div>
            <div
              className="period-tabs"
              role="group"
              aria-label="Revenue chart period"
            >
              {["Week", "Month", "Year"].map((item) => (
                <button
                  key={item}
                  className={period === item ? "selected" : ""}
                  onClick={() => onPeriodChange(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
          <div className="revenue-summary">
            <strong>{currencyFormatter.format(chartData.revenue)}</strong>
            <span>{rangeLabel}</span>
          </div>
          <div
            className="chart-wrap"
            role="img"
            aria-label={`Paid revenue for ${rangeLabel.toLowerCase()}: ${currencyFormatter.format(chartData.revenue)}`}
          >
            <svg viewBox="0 0 660 200" preserveAspectRatio="none">
              <defs>
                <linearGradient id="areaFill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="#8175f3" stopOpacity=".2" />
                  <stop offset="100%" stopColor="#8175f3" stopOpacity="0" />
                </linearGradient>
              </defs>
              {gridLines.map((y) => (
                <line
                  key={y}
                  className="chart-grid-line"
                  x1="42"
                  y1={y}
                  x2="650"
                  y2={y}
                />
              ))}
              {gridLines.map((y) => (
                <text key={`label-${y}`} className="chart-label" x="0" y={y + 3}>
                  {formatCompactCurrency(
                    (chartScaleMax * (153 - y)) / 130,
                  )}
                </text>
              ))}
              <path d={chartData.areaPath} fill="url(#areaFill)" />
              <path
                d={chartData.linePath}
                fill="none"
                stroke="#7668ed"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {chartData.points.map((point, index) => (
                <circle
                  key={`point-${index}`}
                  cx={point.x}
                  cy={point.y}
                  r="3"
                  fill="#7668ed"
                  stroke="white"
                  strokeWidth="2"
                />
              ))}
              {chartData.labels.map((label, index) => (
                <text
                  key={`${label}-${index}`}
                  className="chart-label"
                  x={chartData.points[index].x}
                  y="179"
                  textAnchor="middle"
                >
                  {label}
                </text>
              ))}
            </svg>
          </div>
        </article>
        <article className="panel glass">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Call outcomes</h2>
              <p className="panel-subtitle">Breakdown of saved call records</p>
            </div>
          </div>
          <div className="traffic-content">
            <div
              className="donut"
              role="img"
              aria-label={`${calls.length} saved calls by outcome`}
            >
              <svg viewBox="0 0 120 120" aria-hidden="true">
                <circle className="track" cx="60" cy="60" r="50" />
                {callOutcomes.map((outcome, index) => {
                  const segmentLength =
                    calls.length > 0
                      ? (outcome.count / calls.length) * circumference
                      : 0;
                  const segment = (
                    <circle
                      key={outcome.name}
                      className={`segment-${String.fromCharCode(97 + index)}`}
                      cx="60"
                      cy="60"
                      r="50"
                      strokeDasharray={`${segmentLength} ${circumference}`}
                      strokeDashoffset={-consumedCircumference}
                    />
                  );
                  consumedCircumference += segmentLength;
                  return segment;
                })}
              </svg>
              <div className="donut-center">
                <strong>{calls.length.toLocaleString()}</strong>
                <span>Calls</span>
              </div>
            </div>
            <div className="legend">
              {callOutcomes.map((outcome) => (
                <Legend
                  key={outcome.name}
                  color={outcome.color}
                  name={outcome.name}
                  value={`${outcome.count} (${calls.length ? Math.round((outcome.count / calls.length) * 100) : 0}%)`}
                />
              ))}
            </div>
          </div>
        </article>
      </section>
      <section className="lower-grid">
        <RecentCalls
          calls={visibleCalls}
          callsLoadError={callsLoadError}
          callFilter={callFilter}
          onCallFilter={onCallFilter}
        />
      </section>
    </div>
  );
}

function Metric({ label, value, note, icon: Icon, tone }) {
  return (
    <article className="metric-card glass">
      <div className="metric-top">
        <span>{label}</span>
        <span className={`metric-icon ${tone}`}>
          <Icon />
        </span>
      </div>
      <div className="metric-value">{value}</div>
      <div className="metric-bottom">{note}</div>
    </article>
  );
}

function Legend({ color, name, value }) {
  return (
    <div className="legend-item">
      <span className={`legend-dot ${color}`} />
      <span>
        {name}
        <strong>{value}</strong>
      </span>
    </div>
  );
}

function RecentCalls({ calls, callsLoadError, callFilter, onCallFilter }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [summaryCall, setSummaryCall] = useState(null);
  const pageCount = Math.max(1, Math.ceil(calls.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageCalls = calls.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );
  const firstVisibleCall = calls.length
    ? (currentPage - 1) * pageSize + 1
    : 0;
  const lastVisibleCall = Math.min(currentPage * pageSize, calls.length);

  useEffect(() => {
    if (!summaryCall) return undefined;
    function handleKeyDown(event) {
      if (event.key === "Escape") setSummaryCall(null);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [summaryCall]);

  return (
    <>
      <article className="panel glass calls-panel">
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Recent calls</h2>
            <p className="panel-subtitle">
              Latest call activity saved in the database
            </p>
          </div>
          <div className="call-filters" role="group" aria-label="Filter calls">
            {[
              ["all", "All calls"],
              ["escalated", "Escalated"],
              ["missed", "Missed"],
            ].map(([value, label]) => (
              <button
                key={value}
                className={callFilter === value ? "selected" : ""}
                onClick={() => {
                  onCallFilter(value);
                  setPage(1);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="table-scroll">
          <table className="call-table">
            <thead>
              <tr>
                <th>Caller</th>
                <th>Date</th>
                <th>Clinic</th>
                <th>Reason</th>
                <th>Outcome</th>
                <th>Duration</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {pageCalls.map((call) => (
                <tr key={call.id}>
                  <td>{call.caller}</td>
                  <td>
                    {call.createdAt
                      ? new Date(call.createdAt).toLocaleString()
                      : "—"}
                  </td>
                  <td>{call.clinic}</td>
                  <td>{call.reason}</td>
                  <td>
                    <Status status={call.outcome} />
                  </td>
                  <td>{call.duration}</td>
                  <td>
                    <button
                      className="text-button"
                      onClick={() => setSummaryCall(call)}
                    >
                      View summary
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {callsLoadError ? (
            <p className="empty-state" role="alert">
              {callsLoadError}
            </p>
          ) : calls.length === 0 ? (
            <p className="empty-state">No matching calls.</p>
          ) : null}
        </div>
        <div className="call-pagination">
          <label className="call-page-size">
            <span>Rows per page</span>
            <select
              aria-label="Calls per page"
              value={pageSize}
              onChange={(event) => {
                setPageSize(Number(event.target.value));
                setPage(1);
              }}
            >
              {[10, 20, 50, 100].map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
          <span className="call-page-range">
            {firstVisibleCall}–{lastVisibleCall} of {calls.length}
          </span>
          <div className="call-page-controls" aria-label="Call list pages">
            <button
              type="button"
              className="call-page-button"
              aria-label="Previous page"
              disabled={currentPage === 1}
              onClick={() => setPage(currentPage - 1)}
            >
              Previous
            </button>
            <span>
              Page {currentPage} of {pageCount}
            </span>
            <button
              type="button"
              className="call-page-button"
              aria-label="Next page"
              disabled={currentPage === pageCount}
              onClick={() => setPage(currentPage + 1)}
            >
              Next
            </button>
          </div>
        </div>
      </article>
      {summaryCall && (
        <div
          className="call-summary-overlay"
          onClick={(event) => {
            if (event.target === event.currentTarget) setSummaryCall(null);
          }}
        >
          <section
            className="call-summary-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="call-summary-title"
          >
            <div className="call-summary-header">
              <div>
                <p className="call-summary-eyebrow">Call summary</p>
                <h2 id="call-summary-title">
                  {summaryCall.title || summaryCall.caller || "Call details"}
                </h2>
              </div>
              <button
                type="button"
                className="call-summary-close"
                aria-label="Close call summary"
                onClick={() => setSummaryCall(null)}
              >
                <X />
              </button>
            </div>
            <div className="call-summary-content">
              {summaryCall.lines?.length > 0 && (
                <div>
                  <h3>Transcript</h3>
                  {summaryCall.lines.map(([speaker, text], index) => (
                    <p
                      className="transcript-line"
                      key={`${summaryCall.id}-${index}`}
                    >
                      <strong>{speaker}:</strong> {text}
                    </p>
                  ))}
                </div>
              )}
              <div>
                <h3>Summary</h3>
                <div className="summary-box">
                  {summaryCall.summary ||
                    "No summary is available for this call."}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function Status({ status }) {
  const className = status.toLowerCase();
  return <span className={`status ${className}`}>{status}</span>;
}

function ActivityItem({
  icon: Icon,
  title,
  text,
  time,
  mint = false,
  amber = false,
}) {
  return (
    <div className="activity-item">
      <span
        className={`activity-symbol${mint ? " mint" : ""}${amber ? " amber" : ""}`}
      >
        <Icon />
      </span>
      <div className="activity-copy">
        <strong>{title}</strong>
        <br />
        {text}
        <div className="activity-time">{time}</div>
      </div>
    </div>
  );
}

function QuestionSetup({
  questions,
  onAddQuestion,
  onUpdateQuestion,
  onRemoveQuestion,
  onSave,
  onToast,
}) {
  return (
    <div className="content setup-page">
      <section className="module-panel glass setup-panel">
        <div className="panel-head">
          <div>
            <h1>Question Setup</h1>
            <p className="panel-subtitle">
              Add the questions the AI receptionist should ask each caller.
            </p>
          </div>
          <button
            className="primary-button"
            type="button"
            onClick={onAddQuestion}
          >
            <PlusIcon /> Add question
          </button>
        </div>

        <div className="question-editor">
          {questions.length === 0 ? (
            <div className="empty-state setup-empty">No questions yet.</div>
          ) : (
            questions.map((question) => (
              <div className="question-row" key={question.id}>
                <div className="question-fields">
                  <label>
                    <span>Question</span>
                    <input
                      type="text"
                      value={question.prompt}
                      onChange={(event) =>
                        onUpdateQuestion(
                          question.id,
                          "prompt",
                          event.target.value,
                        )
                      }
                      placeholder="What is your full name?"
                    />
                  </label>
                  <label>
                    <span>Type</span>
                    <select
                      value={question.type}
                      onChange={(event) =>
                        onUpdateQuestion(
                          question.id,
                          "type",
                          event.target.value,
                        )
                      }
                    >
                      <option value="text">Text</option>
                      <option value="tel">Phone</option>
                      <option value="number">Number</option>
                      <option value="date">Date</option>
                      <option value="textarea">Long answer</option>
                      <option value="yesno">Yes / No</option>
                      <option value="choice">Choice</option>
                      <option value="scale">Scale (1-10)</option>
                    </select>
                  </label>
                  <label className="checkbox-field">
                    <input
                      type="checkbox"
                      checked={question.required}
                      onChange={(event) =>
                        onUpdateQuestion(
                          question.id,
                          "required",
                          event.target.checked,
                        )
                      }
                    />
                    <span>Required</span>
                  </label>
                </div>
                <button
                  type="button"
                  className="text-button remove-button"
                  onClick={() => onRemoveQuestion(question.id)}
                >
                  Remove
                </button>
              </div>
            ))
          )}
        </div>

        <div className="setup-footer">
          <div className="setup-summary">
            <strong>{questions.length}</strong>
            <span>questions configured</span>
          </div>
          <button className="secondary-button" type="button" onClick={onSave}>
            Save setup
          </button>
        </div>
      </section>
    </div>
  );
}

function PlusIcon() {
  return <span aria-hidden="true">＋</span>;
}

function Receptionist({
  providerAdapter,
  provider,
  settings,
  twilioConfigured,
  twilioStatus,
  twilioSettings,
  twilioSaving,
  canManageTwilio,
  onProviderChange,
  onTwilioSettingChange,
  onSaveTwilioSettings,
  onSpeechProviderChange,
  onSettingChange,
  onSettingSave,
  onClinicChange,
  onClinicAdd,
  onClinicRemove,
  onClinicsSave,
  onEnabledChange,
  onTest,
  onToast,
}) {
  const providerName =
    provider === "twilio"
      ? "Twilio"
      : provider === "other"
        ? "Other provider"
        : "Demo";
  const statusLabel = !settings.enabled
    ? provider
      ? `${providerName} selected · receptionist off`
      : "Demo · not connected"
    : provider === "twilio" && twilioConfigured
      ? "Connected"
      : provider === "twilio"
        ? "Enabled · Twilio not configured"
        : "Enabled · select a telephony provider";

  async function copyWebhookUrl() {
    if (!twilioStatus.webhookUrl) {
      onToast("The webhook URL is not available.");
      return;
    }
    try {
      await navigator.clipboard.writeText(twilioStatus.webhookUrl);
      onToast("Twilio webhook URL copied.");
    } catch {
      onToast("Could not copy automatically. Select and copy the webhook URL.");
    }
  }

  return (
    <div data-provider-adapter={providerAdapter.provider}>
      <section className="module-intro">
        <div>
          <h1>AI Voice Receptionist</h1>
          <p>
            This flow handles incoming caller-to-AI receptionist calls only,
            answering patient calls, collecting intake details, and routing
            urgent or complex conversations to your care team.
          </p>
        </div>
        <div className="module-actions">
          <div
            className={`receptionist-status${statusLabel === "Connected" ? " connected" : ""}`}
          >
            <span className="status-pulse" />
            <span>{statusLabel}</span>
          </div>
          <button className="primary-button" onClick={onTest}>
            <Phone />
            Test receptionist
          </button>
        </div>
      </section>
      <section className="voice-metrics" aria-label="Receptionist call metrics">
        <VoiceMetric
          label="Calls handled today"
          value="—"
          note="No call analytics connected"
        />
        <VoiceMetric
          label="Avg. response time"
          value="—"
          note="No call analytics connected"
        />
        <VoiceMetric
          label="Appointments managed"
          value="—"
          note="No scheduling system connected"
        />
        <VoiceMetric
          label="Staff escalations"
          value="—"
          note="No call analytics connected"
        />
      </section>
      <section className="module-columns">
        <article className="module-panel glass">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Receptionist capabilities</h2>
              <p className="panel-subtitle">
                Voice workflows available to callers
              </p>
            </div>
            <span className="call-type">Voice AI</span>
          </div>
          <div className="capability-grid">
            {capabilities.map(({ icon: Icon, title, detail }) => (
              <div className="capability" key={title}>
                <span className="capability-icon">
                  <Icon />
                </span>
                <div>
                  <strong>{title}</strong>
                  <span>{detail}</span>
                </div>
              </div>
            ))}
          </div>
        </article>
        <article className="module-panel glass">
          <div className="panel-head">
            <div>
              <h2 className="panel-title">Configuration</h2>
              <p className="panel-subtitle">
                Connect providers and manage call routing
              </p>
            </div>
          </div>
          <div className="config-list">
            <ConfigRow
              title="Telephony provider"
              detail="Provider adapter · credentials stay server-side"
            >
              <select
                aria-label="Telephony provider"
                value={provider}
                onChange={(event) => onProviderChange(event.target.value)}
              >
                <option value="">Not connected</option>
                <option value="twilio">Twilio</option>
                <option value="other">Other provider</option>
              </select>
            </ConfigRow>
            {provider === "twilio" && canManageTwilio && (
              <>
                <ConfigRow
                  title="Twilio Account SID"
                  detail="Stored for this workspace"
                >
                  <input
                    aria-label="Twilio Account SID"
                    type="text"
                    autoComplete="off"
                    value={twilioSettings.accountSid}
                    onChange={(event) => onTwilioSettingChange("accountSid", event.target.value)}
                    placeholder="AC…"
                  />
                </ConfigRow>
                <ConfigRow
                  title="Twilio Auth Token"
                  detail={twilioStatus.authTokenConfigured
                    ? "Saved encrypted; leave blank to keep the current token"
                    : "Encrypted before it is stored"}
                >
                  <input
                    aria-label="Twilio Auth Token"
                    type="password"
                    autoComplete="new-password"
                    value={twilioSettings.authToken}
                    onChange={(event) => onTwilioSettingChange("authToken", event.target.value)}
                    placeholder={twilioStatus.authTokenConfigured ? "Saved" : "Enter Auth Token"}
                  />
                </ConfigRow>
                <ConfigRow
                  title="Test destination"
                  detail="Number used by the Test receptionist action"
                >
                  <input
                    aria-label="Twilio test destination"
                    type="tel"
                    value={twilioSettings.testToNumber}
                    onChange={(event) => onTwilioSettingChange("testToNumber", event.target.value)}
                    placeholder="+15551234567"
                  />
                </ConfigRow>
                <ConfigRow
                  title="Inbound webhook URL"
                  detail="Copy this URL into the Twilio phone number's Voice configuration"
                >
                  <div className="twilio-webhook-control">
                    <input aria-label="Twilio inbound webhook URL" readOnly value={twilioStatus.webhookUrl || ""} />
                    <button type="button" className="text-button" onClick={copyWebhookUrl}>
                      Copy
                    </button>
                  </div>
                </ConfigRow>
                {twilioStatus.error && (
                  <p className="login-error" role="status">{twilioStatus.error}</p>
                )}
                <div className="config-actions">
                  <button
                    type="button"
                    className="primary-button"
                    onClick={onSaveTwilioSettings}
                    disabled={twilioSaving}
                  >
                    {twilioSaving ? "Saving…" : "Save Twilio settings"}
                  </button>
                </div>
              </>
            )}
            <ConfigRow
              title="Speech services"
              detail="Speech-to-text & text-to-speech"
            >
              <select
                aria-label="Speech services"
                value={settings.speechProvider}
                onChange={(event) => {
                  onSpeechProviderChange(event.target.value);
                  if (event.target.value !== "Not connected")
                    onToast(
                      `${event.target.value} selected. Connect it through your secure backend.`,
                    );
                }}
              >
                <option>Not connected</option>
                <option>OpenAI</option>
                <option>Other provider</option>
              </select>
            </ConfigRow>
            <ConfigRow
              title="AI conversation model"
              detail="OpenAI integration status"
            >
              <span className="call-type">Not connected</span>
            </ConfigRow>
            <ConfigRow
              title="Clinics"
              detail="Callers choose one of these on the shared main line"
            >
              <div className="clinic-editor">
                {settings.clinics.map((name, index) => (
                  <span className="clinic-entry" key={index}>
                    <input
                      aria-label={`Clinic ${index + 1} name`}
                      type="text"
                      value={name}
                      onChange={(event) =>
                        onClinicChange(index, event.target.value)
                      }
                    />
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => onClinicRemove(index)}
                      disabled={settings.clinics.length === 1}
                    >
                      Remove
                    </button>
                  </span>
                ))}
                <span className="clinic-actions">
                  <button
                    type="button"
                    className="text-button"
                    onClick={onClinicAdd}
                    disabled={settings.clinics.length >= 10}
                  >
                    + Add clinic
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={onClinicsSave}
                  >
                    Save clinics
                  </button>
                </span>
              </div>
            </ConfigRow>
            <ConfigRow
              title="Shared main line / Twilio number"
              detail="Used as the inbound line and outbound caller ID"
            >
              <input
                aria-label="Shared main line"
                type="tel"
                value={settings.mainLine}
                placeholder="Enter number"
                onChange={(event) =>
                  onSettingChange("mainLine", event.target.value)
                }
                onBlur={() => onSettingSave({ mainLine: settings.mainLine })}
              />
            </ConfigRow>
            <ConfigRow
              title="Business hours"
              detail={
                settings.open24Hours
                  ? "Open 24 hours, every day"
                  : "Mon–Fri · local clinic time"
              }
            >
              <span className="hours-inputs">
                {!settings.open24Hours && (
                  <>
                <input
                  aria-label="Business hours start"
                  type="time"
                  value={settings.hoursStart}
                  onChange={(event) =>
                    onSettingChange("hoursStart", event.target.value)
                  }
                  onBlur={() =>
                    onSettingSave({
                      hoursStart: settings.hoursStart,
                      hoursEnd: settings.hoursEnd,
                    })
                  }
                />
                <span>–</span>
                <input
                  aria-label="Business hours end"
                  type="time"
                  value={settings.hoursEnd}
                  onChange={(event) =>
                    onSettingChange("hoursEnd", event.target.value)
                  }
                  onBlur={() =>
                    onSettingSave({
                      hoursStart: settings.hoursStart,
                      hoursEnd: settings.hoursEnd,
                    })
                  }
                />
                  </>
                )}
                <Toggle
                  label="Open 24 hours"
                  checked={settings.open24Hours}
                  onChange={(event) =>
                    onSettingSave({ open24Hours: event.target.checked })
                  }
                />
                <span className="hours-24-label">24 hours</span>
              </span>
            </ConfigRow>
            <ConfigRow
              title="Enable receptionist"
              detail="Requires a configured telephony connection"
            >
              <Toggle
                label="Enable receptionist"
                checked={settings.enabled}
                onChange={onEnabledChange}
              />
            </ConfigRow>
            <ConfigRow title="Conversation transcripts" detail="Voice audio is never stored">
              <span className="call-type">Text transcript only</span>
            </ConfigRow>
          </div>
          <div className="compliance-note">
            <ShieldCheck />
            <span>
              Call recording and transcript retention must follow patient
              consent requirements and applicable privacy laws. Confirm your
              clinic policy before enabling storage. Emergency guidance is not a
              substitute for emergency services.
            </span>
          </div>
        </article>
      </section>
    </div>
  );
}

function VoiceMetric({ label, value, note }) {
  return (
    <article className="voice-metric glass">
      <div className="voice-metric-label">{label}</div>
      <div className="voice-metric-value">{value}</div>
      <div className="voice-metric-note">{note}</div>
    </article>
  );
}

function ConfigRow({ title, detail, children }) {
  return (
    <div className="config-row">
      <div>
        <strong>{title}</strong>
        <small>{detail}</small>
      </div>
      {children}
    </div>
  );
}

function Toggle({ label, checked, onChange }) {
  return (
    <label className="toggle" aria-label={label}>
      <input type="checkbox" checked={checked} onChange={onChange} />
      <span className="toggle-track" />
    </label>
  );
}

export default App;
