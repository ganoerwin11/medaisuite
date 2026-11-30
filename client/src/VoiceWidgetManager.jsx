import { useEffect, useState } from "react";
import { Bot, Check, Code2, Globe2, Plus, RefreshCw, Sparkles } from "lucide-react";
import { useAuth } from "./auth/AuthContext.jsx";

const LANGUAGE_OPTIONS = [
  ["en", "English"],
  ["es", "Spanish"],
  ["fil", "Filipino"],
  ["fr", "French"],
  ["de", "German"],
  ["it", "Italian"],
  ["pt", "Portuguese"],
  ["zh", "Chinese"],
  ["ja", "Japanese"],
  ["ko", "Korean"],
  ["hi", "Hindi"],
  ["ar", "Arabic"],
  ["vi", "Vietnamese"],
];
const VOICE_OPTIONS = ["alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse"];
const EMPTY_ASSISTANT_DRAFT = {
  name: "",
  description: "",
  active: true,
  model: "gpt-4o-mini",
  voice: "alloy",
  language: "en",
  intakeEnabled: true,
  instructions: "",
};

export function VoiceWidgetManager({ onToast }) {
  const { apiFetch } = useAuth();
  const [assistants, setAssistants] = useState([]);
  const [widgets, setWidgets] = useState([]);
  const [assistantName, setAssistantName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [language, setLanguage] = useState("en");
  const [selectedAssistantId, setSelectedAssistantId] = useState("");
  const [widgetName, setWidgetName] = useState("");
  const [domains, setDomains] = useState("");
  const [embed, setEmbed] = useState("");
  const [intakeEnabled, setIntakeEnabled] = useState(true);
  const [savingInstructions, setSavingInstructions] = useState(false);
  const [assistantDraft, setAssistantDraft] = useState(EMPTY_ASSISTANT_DRAFT);
  const [defaultInstructions, setDefaultInstructions] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  async function load() {
    setLoading(true);
    setLoadError("");
    try {
      const [assistantResponse, widgetResponse, defaultInstructionsResponse] = await Promise.all([
        apiFetch("/api/assistants"),
        apiFetch("/api/widgets"),
        apiFetch("/api/assistants/default-instructions"),
      ]);
      const failedResponse = [assistantResponse, widgetResponse, defaultInstructionsResponse].find(
        (response) => !response.ok,
      );
      if (failedResponse) {
        const body = await failedResponse.json().catch(() => ({}));
        if (failedResponse.status === 503) {
          throw new Error("PostgreSQL is not connected. Check the server database configuration.");
        }
        throw new Error(body.message || "Could not load assistants and widgets.");
      }

      const nextAssistants = await assistantResponse.json();
      const defaults = await defaultInstructionsResponse.json();
      setDefaultInstructions(defaults.instructions || "");
      setAssistants(nextAssistants.map((assistant) => ({
        ...assistant,
        configuration: {
          ...assistant.configuration,
          instructions: assistant.configuration?.instructions || defaults.instructions || "",
        },
      })));
      setWidgets(await widgetResponse.json());
      setInstructions((current) => current || defaults.instructions || "");
      const selected = nextAssistants.find(
        (assistant) => String(assistant.id) === selectedAssistantId,
      ) || nextAssistants[0];
      if (selected) {
        setSelectedAssistantId(String(selected.id));
        setAssistantDraft({
          name: selected.name || "",
          description: selected.description || "",
          active: selected.active !== false,
          model: selected.configuration?.model || "gpt-4o-mini",
          voice: selected.configuration?.voice || "alloy",
          language: selected.configuration?.language || "en",
          intakeEnabled: selected.configuration?.intakeEnabled !== false,
          instructions: selected.configuration?.instructions || defaults.instructions || "",
        });
      }
    } catch (error) {
      setLoadError(error.message || "Could not load assistants and widgets.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function createAssistant(event) {
    event.preventDefault();
    const response = await apiFetch("/api/assistants", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: assistantName,
        description: "",
        configuration: { instructions, welcomeMessage: "How can I help you today?", intakeEnabled, language },
      }),
    });
    const body = await response.json();
    if (!response.ok) return onToast(body.message || "Could not create assistant.");
    setAssistantName("");
    const defaultResponse = await apiFetch("/api/assistants/default-instructions");
    const defaults = defaultResponse.ok ? await defaultResponse.json() : {};
    setInstructions(defaults.instructions || "");
    setSelectedAssistantId(String(body.id));
    onToast("Assistant created.");
    await load();
  }

  async function createWidget(event) {
    event.preventDefault();
    const response = await apiFetch("/api/widgets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        assistantId: selectedAssistantId,
        name: widgetName,
        title: widgetName,
        welcomeMessage: "How can I help you today?",
        domains: domains.split(",").map((domain) => domain.trim()).filter(Boolean),
      }),
    });
    const body = await response.json();
    if (!response.ok) return onToast(body.message || "Could not create widget.");
    setWidgetName("");
    setDomains("");
    onToast("Widget created.");
    await load();
  }

  async function showEmbed(widget) {
    const response = await apiFetch(`/api/widgets/${widget.id}/embed`);
    const body = await response.json();
    if (response.ok) setEmbed(body.snippet);
  }

  async function toggleWidget(widget) {
    await apiFetch(`/api/widgets/${widget.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !widget.active }),
    });
    await load();
  }

  function selectAssistant(assistant) {
    setSelectedAssistantId(String(assistant.id));
    setAssistantDraft({
      name: assistant.name || "",
      description: assistant.description || "",
      active: assistant.active !== false,
      model: assistant.configuration?.model || "gpt-4o-mini",
      voice: assistant.configuration?.voice || "alloy",
      language: assistant.configuration?.language || "en",
      intakeEnabled: assistant.configuration?.intakeEnabled !== false,
      instructions: assistant.configuration?.instructions || defaultInstructions,
    });
  }

  function updateAssistantDraft(field, value) {
    setAssistantDraft((current) => ({ ...current, [field]: value }));
  }

  async function saveAssistant(assistant) {
    if (!assistantDraft.name.trim()) {
      onToast("Assistant name is required.");
      return;
    }
    setSavingInstructions(true);
    try {
      const response = await apiFetch(`/api/assistants/${assistant.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: assistantDraft.name,
          description: assistantDraft.description,
          active: assistantDraft.active,
          configuration: {
            model: assistantDraft.model,
            voice: assistantDraft.voice,
            language: assistantDraft.language,
            intakeEnabled: assistantDraft.intakeEnabled,
            instructions: assistantDraft.instructions,
          },
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(body.message || "Could not save assistant instructions.");
      }
      setAssistants((current) =>
        current.map((item) => (item.id === assistant.id ? body : item)),
      );
      onToast(`${body.name || assistant.name} updated.`);
      selectAssistant(body);
    } catch (error) {
      onToast(error.message || "Could not save assistant instructions.");
      await load();
    } finally {
      setSavingInstructions(false);
    }
  }

  if (loading) {
    return (
      <section className="assistant-page" aria-live="polite">
        <div className="assistant-loading">
          <span className="assistant-loading-indicator" />
          <span>Loading your assistants and widgets...</span>
        </div>
      </section>
    );
  }

  return (
    <section className="assistant-page">
      <header className="assistant-page-header">
        <div className="assistant-page-heading">
          <div className="assistant-page-mark"><Bot aria-hidden="true" /></div>
          <div>
            <div className="assistant-eyebrow"><Sparkles aria-hidden="true" /> AI WORKSPACE</div>
            <h1>AI Assistants &amp; Widgets</h1>
            <p>Create assistants and publish them as secure, embeddable website widgets.</p>
          </div>
        </div>
        <div className={`assistant-connection${loadError ? " has-error" : ""}`}>
          <span className="assistant-connection-dot" />
          {loadError ? "Data connection needs attention" : "PostgreSQL connected"}
        </div>
      </header>

      {loadError && (
        <div className="assistant-error" role="alert">
          <span>{loadError}</span>
          <button className="assistant-secondary-button" type="button" onClick={load}>
            <RefreshCw aria-hidden="true" /> Retry
          </button>
        </div>
      )}

      <div className="assistant-summary-grid">
        <article className="assistant-summary-card">
          <span className="assistant-summary-icon"><Bot aria-hidden="true" /></span>
          <div><span className="assistant-summary-label">Assistants</span><strong>{assistants.length}</strong></div>
          <small>{assistants.filter((assistant) => assistant.active).length} active</small>
        </article>
        <article className="assistant-summary-card">
          <span className="assistant-summary-icon widget"><Code2 aria-hidden="true" /></span>
          <div><span className="assistant-summary-label">Website widgets</span><strong>{widgets.length}</strong></div>
          <small>{widgets.filter((widget) => widget.active).length} live</small>
        </article>
        <article className="assistant-summary-card assistant-summary-note">
          <span className="assistant-summary-icon domains"><Globe2 aria-hidden="true" /></span>
          <div><span className="assistant-summary-label">Ready to publish</span><strong>{widgets.filter((widget) => widget.active).length}</strong></div>
          <small>Active embeds</small>
        </article>
      </div>

      <div className="assistant-create-grid">
        <section className="assistant-panel">
          <div className="assistant-panel-heading">
            <span className="assistant-panel-icon"><Bot aria-hidden="true" /></span>
            <div><h2>Create an assistant</h2><p>Set a name and instructions for your AI.</p></div>
          </div>
          <form className="assistant-form" onSubmit={createAssistant}>
            <label className="assistant-field">
              <span>Assistant name</span>
              <input value={assistantName} onChange={(event) => setAssistantName(event.target.value)} placeholder="e.g. Clinic Concierge" required />
            </label>
            <label className="assistant-field">
              <span>Language</span>
              <select value={language} onChange={(event) => setLanguage(event.target.value)}>
                {LANGUAGE_OPTIONS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </select>
              <small>Assigned response language for both voice and text chat. The assistant will not switch languages.</small>
            </label>
            <label className="assistant-field">
              <span>Instructions <small>Optional</small></span>
              <textarea value={instructions} onChange={(event) => setInstructions(event.target.value)} placeholder="Describe how your assistant should respond..." rows={4} />
            </label>
            <label className="assistant-checkbox">
              <input type="checkbox" checked={intakeEnabled} onChange={(event) => setIntakeEnabled(event.target.checked)} />
              <span className="assistant-checkbox-mark"><Check aria-hidden="true" /></span>
              <span><strong>Enable patient intake</strong><small>Allow the assistant to collect intake details.</small></span>
            </label>
            <button className="assistant-primary-button" type="submit"><Plus aria-hidden="true" /> Create assistant</button>
          </form>
        </section>

        <section className="assistant-panel">
          <div className="assistant-panel-heading">
            <span className="assistant-panel-icon widget"><Code2 aria-hidden="true" /></span>
            <div><h2>Publish a widget</h2><p>Connect an assistant to your website.</p></div>
          </div>
          <form className="assistant-form" onSubmit={createWidget}>
            <label className="assistant-field">
              <span>Assistant</span>
              <select value={selectedAssistantId} onChange={(event) => setSelectedAssistantId(event.target.value)} required disabled={assistants.length === 0}>
                <option value="">Select an assistant</option>
                {assistants.map((assistant) => <option key={assistant.id} value={assistant.id}>{assistant.name}</option>)}
              </select>
            </label>
            <label className="assistant-field">
              <span>Widget name</span>
              <input value={widgetName} onChange={(event) => setWidgetName(event.target.value)} placeholder="e.g. Website support" required />
            </label>
            <label className="assistant-field">
              <span>Authorized domains <small>Optional</small></span>
              <input value={domains} onChange={(event) => setDomains(event.target.value)} placeholder="example.com, clinic.org" />
              <small>Only these domains will be allowed to embed the widget.</small>
            </label>
            <button className="assistant-primary-button" type="submit" disabled={assistants.length === 0}>
              <Plus aria-hidden="true" /> Create widget
            </button>
            {assistants.length === 0 && <p className="assistant-form-hint">Create an assistant first to publish a widget.</p>}
          </form>
        </section>
      </div>

      <section className="assistant-panel assistant-list-panel">
        <div className="assistant-list-heading">
          <div><h2>Your assistants</h2><p>Manage the assistants connected to your workspace.</p></div>
          <span className="assistant-count">{assistants.length} total</span>
        </div>
        {assistants.length === 0 ? (
          <div className="assistant-empty-state">
            <span className="assistant-empty-icon"><Bot aria-hidden="true" /></span>
            <strong>No assistants yet</strong>
            <p>Create your first assistant above to get started.</p>
          </div>
        ) : (
          <div className="assistant-table-wrap">
            <table className="assistant-table">
              <thead><tr><th>Assistant</th><th>Model</th><th>Language</th><th>Status</th></tr></thead>
              <tbody>{assistants.map((assistant) => (
                <tr key={assistant.id} className={String(assistant.id) === selectedAssistantId ? "is-selected" : ""}>
                  <td>
                    <button className="assistant-name-button" type="button" aria-pressed={String(assistant.id) === selectedAssistantId} onClick={() => selectAssistant(assistant)}>
                      <span className="assistant-row-icon"><Bot aria-hidden="true" /></span>
                      <span>{assistant.name}</span>
                    </button>
                  </td>
                  <td><span className="assistant-model">{assistant.configuration?.model || "gpt-4o-mini"}</span></td>
                  <td>
                    <span className="assistant-model">
                      {LANGUAGE_OPTIONS.find(([code]) => code === (assistant.configuration?.language || "en"))?.[1] || "English"}
                    </span>
                  </td>
                  <td><span className={`assistant-status${assistant.active ? " is-active" : ""}`}>{assistant.active ? "Active" : "Inactive"}</span></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {(() => {
          const selectedAssistant = assistants.find(
            (assistant) => String(assistant.id) === selectedAssistantId,
          );
          if (!selectedAssistant) return null;
          return (
            <div className="assistant-instructions-editor">
              <div className="assistant-list-heading">
                <div><h2>Manage {selectedAssistant.name}</h2><p>Update settings and save this assistant's VMA script.</p></div>
              </div>
              <div className="assistant-manage-grid">
                <label className="assistant-field">
                  <span>Assistant name</span>
                  <input value={assistantDraft.name} onChange={(event) => updateAssistantDraft("name", event.target.value)} />
                </label>
                <label className="assistant-field">
                  <span>Description</span>
                  <input value={assistantDraft.description} onChange={(event) => updateAssistantDraft("description", event.target.value)} />
                </label>
                <label className="assistant-field">
                  <span>Language</span>
                  <select value={assistantDraft.language} onChange={(event) => updateAssistantDraft("language", event.target.value)}>
                    {LANGUAGE_OPTIONS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                  </select>
                </label>
                <label className="assistant-field">
                  <span>Model</span>
                  <input value={assistantDraft.model} onChange={(event) => updateAssistantDraft("model", event.target.value)} />
                </label>
                <label className="assistant-field">
                  <span>Voice</span>
                  <select value={assistantDraft.voice} onChange={(event) => updateAssistantDraft("voice", event.target.value)}>
                    {VOICE_OPTIONS.map((voice) => <option key={voice} value={voice}>{voice}</option>)}
                  </select>
                </label>
                <label className="assistant-checkbox assistant-manage-checkbox">
                  <input type="checkbox" checked={assistantDraft.active} onChange={(event) => updateAssistantDraft("active", event.target.checked)} />
                  <span className="assistant-checkbox-mark"><Check aria-hidden="true" /></span>
                  <span><strong>Assistant active</strong><small>Allow assigned widgets to use this assistant.</small></span>
                </label>
                <label className="assistant-checkbox assistant-manage-checkbox">
                  <input type="checkbox" checked={assistantDraft.intakeEnabled} onChange={(event) => updateAssistantDraft("intakeEnabled", event.target.checked)} />
                  <span className="assistant-checkbox-mark"><Check aria-hidden="true" /></span>
                  <span><strong>Patient intake</strong><small>Run the configured questionnaire in this assistant.</small></span>
                </label>
              </div>
              <label className="assistant-field">
                <span>VMA instructions and script</span>
                <textarea
                  rows={18}
                  value={assistantDraft.instructions}
                  onChange={(event) => updateAssistantDraft("instructions", event.target.value)}
                />
              </label>
              <div className="assistant-manage-actions">
                <button className="assistant-secondary-button" type="button" onClick={() => selectAssistant(selectedAssistant)}>Reset changes</button>
                <button className="assistant-primary-button" type="button" disabled={savingInstructions} onClick={() => saveAssistant(selectedAssistant)}>
                  {savingInstructions ? "Saving..." : "Save assistant"}
                </button>
              </div>
            </div>
          );
        })()}
      </section>

      <section className="assistant-panel assistant-list-panel">
        <div className="assistant-list-heading">
          <div><h2>Your widgets</h2><p>Manage embeds and the domains allowed to use them.</p></div>
          <span className="assistant-count">{widgets.length} total</span>
        </div>
        {widgets.length === 0 ? (
          <div className="assistant-empty-state">
            <span className="assistant-empty-icon widget"><Code2 aria-hidden="true" /></span>
            <strong>No widgets yet</strong>
            <p>Create a widget after setting up an assistant.</p>
          </div>
        ) : (
          <div className="assistant-table-wrap">
            <table className="assistant-table">
              <thead><tr><th>Widget</th><th>Public ID</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>{widgets.map((widget) => (
                <tr key={widget.id}>
                  <td><span className="assistant-widget-name"><Code2 aria-hidden="true" />{widget.name}</span></td>
                  <td><code className="assistant-public-id">{widget.publicId}</code></td>
                  <td><span className={`assistant-status${widget.active ? " is-active" : ""}`}>{widget.active ? "Active" : "Disabled"}</span></td>
                  <td>
                    <div className="assistant-row-actions">
                      <button className="assistant-table-action" type="button" onClick={() => showEmbed(widget)}><Code2 aria-hidden="true" /> Embed</button>
                      <button className="assistant-table-action secondary" type="button" onClick={() => toggleWidget(widget)}>{widget.active ? "Disable" : "Enable"}</button>
                    </div>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {embed && (
          <label className="assistant-embed">
            <span>Embed code <small>Copy this snippet into your website.</small></span>
            <textarea readOnly value={embed} rows={5} aria-label="Widget embed code" />
          </label>
        )}
      </section>
    </section>
  );
}
