(function () {
  "use strict";
  var script = document.currentScript;
  if (!script) return;

  var widgetId = script.getAttribute("data-widget-id");
  var assistantId = script.getAttribute("data-assistant-id");
  if (!widgetId) return;

  var baseUrl = script.src ? new URL(script.src).origin : window.location.origin;
  var host = document.createElement("div");
  host.id = "ai-widget-host-" + widgetId;
  host.setAttribute("data-assistant-id", assistantId || "");
  document.documentElement.appendChild(host);

  var shadow = host.attachShadow({ mode: "closed" });
  var style = document.createElement("style");
  style.textContent = [
    ":host{all:initial}.ai-widget,.ai-widget *{box-sizing:border-box;font-family:Arial,sans-serif}",
    ".ai-widget{position:fixed;z-index:2147483000;color:#1f2937;font-size:14px}",
    ".ai-widget.bottom-left{left:20px;bottom:20px}.ai-widget.bottom-right{right:20px;bottom:20px}",
    ".ai-button{width:56px;height:56px;border:0;border-radius:50%;color:#fff;font-size:16px;font-weight:700;box-shadow:0 8px 28px #0003;cursor:pointer}",
    ".ai-panel{display:flex;flex-direction:column;width:360px;height:520px;max-height:calc(100vh - 100px);background:#fff;border:1px solid #dfe3ea;border-radius:16px;overflow:hidden;box-shadow:0 18px 50px #0003}",
    ".ai-header{min-height:54px;padding:12px 15px;color:#fff;display:flex;justify-content:space-between;align-items:center;gap:12px}",
    ".ai-header strong{font-size:15px;line-height:1.3}.ai-header button{width:30px;height:30px;border:0;border-radius:8px;background:#ffffff20;color:inherit;cursor:pointer;font-size:20px}",
    ".ai-tabs{display:flex;padding:8px 10px 0;gap:6px;background:#f8f9fc;border-bottom:1px solid #e5e7eb}.ai-tab{flex:1;border:0;border-bottom:2px solid transparent;padding:8px;border-radius:8px 8px 0 0;background:transparent;color:#667085;font-size:12px;font-weight:700;cursor:pointer}.ai-tab[aria-selected=true]{color:var(--ai-primary);border-bottom-color:var(--ai-primary);background:#fff}",
    ".ai-messages{flex:1;overflow:auto;padding:14px;background:#f8f9fc}",
    ".ai-message{max-width:84%;margin:8px 0;padding:10px 12px;border-radius:13px;font-size:13px;line-height:1.45;overflow-wrap:anywhere;white-space:pre-wrap}",
    ".ai-message.ai-live{opacity:.7;border:1px dashed #b8b3ff}",
    ".ai-message.user{margin-left:auto;background:#ecebff;color:#37336b}.ai-message.assistant{background:#fff;border:1px solid #e8ebf2;color:#3f4a5e;box-shadow:0 2px 6px #1f29370a}",
    ".ai-status{min-height:18px;margin:0;padding:3px 12px;color:#667085;background:#f8f9fc;font-size:11px;line-height:1.4}",
    ".ai-status.error{color:#b42318}.ai-voice-note{margin:0;padding:0 12px 8px;color:#7a8495;background:#f8f9fc;font-size:10px}",
    ".ai-form{display:flex;gap:8px;padding:10px;border-top:1px solid #e5e7eb;background:#fff}",
    ".ai-form input{flex:1;min-width:0;height:40px;border:1px solid #d1d5db;border-radius:10px;padding:0 11px;font-size:13px;outline:none}",
    ".ai-form input:focus{border-color:#8b7cf6;box-shadow:0 0 0 3px #8b7cf622}.ai-form button,.ai-voice{min-height:38px;border:0;border-radius:10px;color:#fff;padding:0 13px;font-size:12px;font-weight:700;cursor:pointer}",
    ".ai-form button:disabled,.ai-voice:disabled{opacity:.55;cursor:wait}.ai-voice-row{display:flex;align-items:center;gap:8px;padding:0 10px 10px;background:#fff}",
    ".ai-voice{background:#344054}.ai-voice[aria-pressed=true]{background:#b42318}.ai-voice-note{line-height:1.4}",
    ".ai-audio{display:none}.ai-widget [hidden]{display:none!important}",
    ".ai-mode-note{margin:0;padding:12px;color:#667085;background:#fff;font-size:11px;line-height:1.5}",
    "@media(max-width:480px){.ai-panel{position:fixed;inset:0;width:100vw;height:100dvh;max-height:none;border:0;border-radius:0}.ai-widget.bottom-left,.ai-widget.bottom-right{left:0;right:0;bottom:0}}",
  ].join("");
  shadow.appendChild(style);

  var root = document.createElement("div");
  shadow.appendChild(root);

  fetch(baseUrl + "/api/public/widgets/" + encodeURIComponent(widgetId), {
    headers: { Accept: "application/json" },
  })
    .then(readResponse)
    .then(function (result) {
      if (!result.response.ok) {
        throw new Error(result.body.message || "Widget unavailable.");
      }

      var config = result.body;
      var position = config.position === "bottom-left" ? "bottom-left" : "bottom-right";
      root.innerHTML =
        '<div class="ai-widget ' + position + '">' +
        '<button class="ai-button" aria-label="Open chat" style="background:' + config.buttonColor + '">Chat</button>' +
        '<section class="ai-panel" aria-label="' + escapeHtml(config.title) + '" ' + (config.initialOpen ? "" : "hidden") + '>' +
        '<header class="ai-header" style="background:' + config.primaryColor + '"><strong>' + escapeHtml(config.title) + '</strong><button class="ai-close" type="button" aria-label="Close chat">×</button></header>' +
        '<div class="ai-tabs" role="tablist" aria-label="Conversation mode">' +
          (config.textEnabled ? '<button class="ai-tab ai-chat-tab" type="button" role="tab" aria-selected="true">Chat</button>' : "") +
          (config.voiceEnabled ? '<button class="ai-tab ai-voice-tab" type="button" role="tab" aria-selected="' + (!config.textEnabled ? "true" : "false") + '">Voice chat</button>' : "") +
        "</div>" +
        '<div class="ai-messages" role="log" aria-live="polite"><div class="ai-message assistant">' + escapeHtml(config.welcomeMessage || "How can I help?") + "</div></div>" +
        '<p class="ai-status" role="status" aria-live="polite"></p>' +
        (config.voiceEnabled
          ? '<p class="ai-voice-note">' +
            (config.recordingEnabled
              ? "Voice chat is recorded only after you consent. The recording and transcript are available to the care team."
              : "Voice chat can also be used for intake. Details are saved only after you consent and confirm.") +
            "</p>"
          : "") +
        (config.textEnabled
          ? '<form class="ai-form"><input aria-label="Message" maxlength="4000" placeholder="Type a message..." required><button type="submit" style="background:' + config.primaryColor + '">Send</button></form>'
          : "") +
        (config.voiceEnabled
          ? '<div class="ai-voice-row"><button class="ai-voice" type="button" aria-pressed="false">Start voice chat</button></div>'
          : "") +
        '<p class="ai-mode-note" hidden></p>' +
        '<audio class="ai-audio" autoplay playsinline></audio>' +
        "</section></div>";

      var panel = root.querySelector(".ai-panel");
      var openButton = root.querySelector(".ai-button");
      var closeButton = root.querySelector(".ai-close");
      var messages = root.querySelector(".ai-messages");
      var status = root.querySelector(".ai-status");
      var form = root.querySelector(".ai-form");
      var input = form && form.querySelector("input");
      var sendButton = form && form.querySelector('button[type="submit"]');
      var voiceButton = root.querySelector(".ai-voice");
      var chatTab = root.querySelector(".ai-chat-tab");
      var voiceTab = root.querySelector(".ai-voice-tab");
      var voiceNote = root.querySelector(".ai-voice-note");
      var modeNote = root.querySelector(".ai-mode-note");
      var remoteAudio = root.querySelector(".ai-audio");
      var sessionToken = "";
      var sessionPromise = null;
      var voicePeer = null;
      var voiceEvents = null;
      var microphoneStream = null;
      var voiceRecorder = null;
      var voiceRecordingContext = null;
      var voiceRecordingChunks = [];
      var voiceRecordingStartedAt = 0;
      var voiceRecordingConsent = false;
      var voiceSessionToken = "";
      var voiceStarting = false;
      var voiceActive = false;
      var voiceCancelled = false;
      var voiceSessionReady = false;
      var voiceGreetingSent = false;
      var voiceSessionCreated = false;
      var voiceSessionUpdateSent = false;
      var voiceSessionConfig = null;
      var voiceSpeechDetected = false;
      var voiceReplyActive = false;
      var voiceReplyQueue = [];
      var voiceReplyCompletionTimer = null;
      var voiceReplyItem = null;
      var voiceReplyExpectedText = "";
      var voiceReplyTranscript = "";
      var sending = false;
      var processingVoiceTranscript = false;
      var voiceTranscriptQueue = [];
      var processedVoiceItems = Object.create(null);
      var pendingVoiceTranscriptItem = null;
      var pendingVoiceTranscriptText = "";
      var lastAssistantReply = config.welcomeMessage || "How can I help you today?";
      root.style.setProperty("--ai-primary", config.primaryColor);

      function setConversationMode(mode) {
        var chatMode = mode === "chat" || !config.voiceEnabled;
        if (chatTab) {
          chatTab.setAttribute("aria-selected", chatMode ? "true" : "false");
        }
        if (voiceTab) {
          voiceTab.setAttribute("aria-selected", chatMode ? "false" : "true");
        }
        if (form) form.hidden = !chatMode;
        if (voiceButton) voiceButton.parentElement.hidden = chatMode;
        if (voiceNote) voiceNote.hidden = chatMode;
        modeNote.hidden = !chatMode || !voiceActive && !voiceStarting;
        if (!modeNote.hidden) {
          modeNote.textContent = "Voice chat is still active. Switch to the Voice chat tab to end the call.";
        }
      }

      if (chatTab) chatTab.addEventListener("click", function () { setConversationMode("chat"); });
      if (voiceTab) voiceTab.addEventListener("click", function () { setConversationMode("voice"); });
      setConversationMode(config.textEnabled ? "chat" : "voice");

      function setStatus(message, isError) {
        status.textContent = message || "";
        status.classList.toggle("error", Boolean(isError));
      }

      function setTextDisabled(disabled) {
        if (input) input.disabled = disabled || sending;
        if (sendButton) sendButton.disabled = disabled || sending;
      }

      openButton.addEventListener("click", function () {
        panel.hidden = false;
        openButton.hidden = true;
        ensureSession().catch(function (error) {
          setStatus(error.message || "Could not start chat.", true);
        });
      });

      closeButton.addEventListener("click", function () {
        panel.hidden = true;
        openButton.hidden = false;
        if (voicePeer || voiceStarting) stopVoice();
      });

      function ensureSession() {
        if (sessionToken) return Promise.resolve(sessionToken);
        if (sessionPromise) return sessionPromise;
        sessionPromise = fetch(baseUrl + "/api/public/widgets/" + encodeURIComponent(widgetId) + "/sessions", {
          method: "POST",
        })
          .then(readResponse)
          .then(function (result) {
            if (!result.response.ok) {
              throw new Error(result.body.message || "Could not start chat.");
            }
            sessionToken = result.body.sessionToken;
            if (result.body.firstPrompt) {
              lastAssistantReply = result.body.firstPrompt;
              appendMessage(messages, "assistant", lastAssistantReply);
            }
            return sessionToken;
          })
          .catch(function (error) {
            sessionPromise = null;
            throw error;
          });
        return sessionPromise;
      }

      if (form) {
        form.addEventListener("submit", function (event) {
          event.preventDefault();
          if (sending || voiceStarting || voiceActive) return;
          var text = input.value.trim();
          if (!text) return;

          submitMessage(text, false)
            .then(function () {
              input.value = "";
            })
            .catch(function () {});
        });
      }

      function submitMessage(text, fromVoice, existingMessageElement) {
        if (sending) return Promise.reject(new Error("A message is already being processed."));
        sending = true;
        setTextDisabled(true);
        setStatus(fromVoice ? "Processing what you said..." : "Sending message...");
        if (existingMessageElement) {
          existingMessageElement.textContent = text;
          messages.scrollTop = messages.scrollHeight;
        } else {
          appendMessage(messages, "user", text);
        }

        return ensureSession()
            .then(function (token) {
              return fetch(baseUrl + "/api/public/widgets/" + encodeURIComponent(widgetId) + "/messages", {
                method: "POST",
                headers: { "Content-Type": "application/json", "X-Widget-Session": token },
                body: JSON.stringify({
                  content: text,
                  fromVoice: fromVoice,
                  idempotencyKey: createIdempotencyKey(),
                }),
              });
            })
            .then(readResponse)
            .then(function (result) {
              if (!result.response.ok) {
                throw new Error(result.body.message || "Could not send message.");
              }
              lastAssistantReply = result.body.message || "I couldn't generate a reply. Please try again.";
              if (!fromVoice) appendMessage(messages, "assistant", lastAssistantReply);
              setStatus("");
              return lastAssistantReply;
            })
            .catch(function (error) {
              setStatus(error.message || "Could not send message. Please try again.", true);
              throw error;
            })
            .finally(function () {
              sending = false;
              setTextDisabled(voiceStarting || voiceActive);
            });
      }

      function queueVoiceTranscript(transcript) {
        var text = String(transcript || "").trim();
        var transcriptItem = pendingVoiceTranscriptItem;
        pendingVoiceTranscriptItem = null;
        pendingVoiceTranscriptText = "";
        if (!text || text.length > 4000) {
          if (transcriptItem) transcriptItem.remove();
          requestVoiceRepeat();
          return;
        }
        if (transcriptItem) {
          transcriptItem.textContent = text;
          transcriptItem.classList.remove("ai-live");
        }
        voiceTranscriptQueue.push({ text: text, element: transcriptItem });
        processVoiceTranscriptQueue();
      }

      function requestVoiceRepeat() {
        if (processingVoiceTranscript || voiceReplyActive) return;
        queueVoiceReply("I couldn't hear that clearly. Please repeat your answer.");
      }

      function processVoiceTranscriptQueue() {
        if (processingVoiceTranscript || sending || !voiceActive || !voiceTranscriptQueue.length) return;
        processingVoiceTranscript = true;
        var transcript = voiceTranscriptQueue.shift();
        submitMessage(transcript.text, true, transcript.element)
            .then(queueVoiceReply)
            .catch(function () {})
            .finally(function () {
              processingVoiceTranscript = false;
              processVoiceTranscriptQueue();
            });
      }

      function setMicrophoneEnabled(enabled) {
        if (!microphoneStream) return;
        microphoneStream.getAudioTracks().forEach(function (track) {
          track.enabled = enabled;
        });
      }

      function queueVoiceReply(text) {
        var reply = String(text || "").trim();
        if (!reply) {
          setMicrophoneEnabled(true);
          return;
        }
        voiceReplyQueue.push(reply);
        processVoiceReplyQueue();
      }

      function processVoiceReplyQueue() {
        if (
          voiceReplyActive ||
          !voiceEvents ||
          voiceEvents.readyState !== "open" ||
          !voiceSessionReady ||
          !voiceReplyQueue.length
        ) return;
        voiceReplyActive = true;
        setMicrophoneEnabled(false);
        var text = voiceReplyQueue.shift();
        voiceReplyExpectedText = text;
        voiceReplyTranscript = "";
        var assistantItems = messages.querySelectorAll(".ai-message.assistant");
        var latestAssistantItem = assistantItems.length ? assistantItems[assistantItems.length - 1] : null;
        voiceReplyItem = latestAssistantItem && latestAssistantItem.textContent === text
          ? latestAssistantItem
          : appendMessage(messages, "assistant", "Speaking…");
        voiceReplyItem.classList.add("ai-live");
        voiceEvents.send(JSON.stringify({
            type: "response.create",
            response: {
              instructions: "Read this exact text aloud. Do not add, remove, or change any words: " + JSON.stringify(text),
              output_modalities: ["audio"],
              max_output_tokens: 2048,
            },
        }));
      }

      function completeVoiceReply() {
        if (voiceReplyCompletionTimer) {
          clearTimeout(voiceReplyCompletionTimer);
          voiceReplyCompletionTimer = null;
        }
        if (!voiceReplyActive) return;
        voiceReplyActive = false;
        if (voiceReplyItem) {
          if (!voiceReplyTranscript) voiceReplyItem.textContent = voiceReplyExpectedText;
          voiceReplyItem.classList.remove("ai-live");
        }
        voiceReplyItem = null;
        voiceReplyExpectedText = "";
        voiceReplyTranscript = "";
        if (voiceReplyQueue.length) {
          processVoiceReplyQueue();
        } else {
          setMicrophoneEnabled(true);
        }
      }

      function speakInitialVoiceReply() {
        if (
          voiceGreetingSent ||
          voiceCancelled ||
          !voiceSessionReady ||
          !voiceEvents ||
          voiceEvents.readyState !== "open"
        ) return;
        voiceGreetingSent = true;
        queueVoiceReply(lastAssistantReply);
      }

      function configureVoiceSession() {
        if (
          voiceSessionUpdateSent ||
          !voiceSessionCreated ||
          !voiceSessionConfig ||
          !voiceEvents ||
          voiceEvents.readyState !== "open"
        ) return;
        voiceSessionUpdateSent = true;
        voiceEvents.send(JSON.stringify({ type: "session.update", session: voiceSessionConfig }));
      }

      if (voiceButton) {
        voiceButton.addEventListener("click", function () {
          if (voiceStarting) return;
          if (voiceActive || voicePeer) {
            stopVoice();
          } else {
            startVoice();
          }
        });
      }

      function startVoice() {
        if (config.recordingEnabled) {
          if (!window.MediaRecorder) {
            setStatus("This browser cannot record voice chat. Use a supported browser or disable recordings.", true);
            return;
          }
          voiceRecordingConsent = window.confirm(
            "This voice chat will be recorded and stored securely with its transcript. Continue and consent to recording?"
          );
          if (!voiceRecordingConsent) {
            setStatus("Voice chat was not started because recording consent was not given.");
            return;
          }
        } else {
          voiceRecordingConsent = false;
        }
        voiceStarting = true;
        voiceCancelled = false;
        voiceSessionReady = false;
        voiceGreetingSent = false;
        voiceSessionCreated = false;
        voiceSessionUpdateSent = false;
        voiceSessionConfig = null;
        voiceSpeechDetected = false;
        voiceReplyActive = false;
        voiceReplyQueue = [];
        if (voiceReplyCompletionTimer) {
          clearTimeout(voiceReplyCompletionTimer);
          voiceReplyCompletionTimer = null;
        }
        processedVoiceItems = Object.create(null);
        voiceTranscriptQueue = [];
        pendingVoiceTranscriptItem = null;
        pendingVoiceTranscriptText = "";
        voiceButton.disabled = true;
        voiceButton.textContent = "Connecting...";
        setTextDisabled(true);
        setStatus("Allow microphone access to start voice chat.");

        var token = "";
        (async function () {
          try {
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
              throw new Error("Voice chat requires a supported browser and a secure connection.");
            }
            if (!window.RTCPeerConnection) {
              throw new Error("Voice chat is not supported in this browser.");
            }
            microphoneStream = await navigator.mediaDevices.getUserMedia({
              audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            });
            if (voiceCancelled) throw new Error("Voice chat was cancelled.");

            token = await ensureSession();
            if (voiceCancelled) throw new Error("Voice chat was cancelled.");
            voiceSessionToken = token;
            setStatus("Connecting to voice chat...");

            voicePeer = new RTCPeerConnection();
            voicePeer.addEventListener("track", function (event) {
              remoteAudio.srcObject = event.streams[0];
              startMixedVoiceRecording(event.streams[0]);
              remoteAudio.play().catch(function () {
                setStatus("Voice is connected. Tap the page to enable audio playback.");
              });
            });
            voicePeer.addEventListener("connectionstatechange", function () {
              if (voicePeer && voicePeer.connectionState === "connected") {
                voiceActive = true;
                voiceStarting = false;
                voiceButton.disabled = false;
                voiceButton.textContent = "End voice chat";
                voiceButton.setAttribute("aria-pressed", "true");
                setTextDisabled(true);
                if (chatTab && chatTab.getAttribute("aria-selected") === "true") setConversationMode("chat");
                setStatus("Finishing voice setup...");
                processVoiceTranscriptQueue();
              } else if (voicePeer && voicePeer.connectionState === "failed") {
                failVoice("Voice connection failed. Check your connection and try again.");
              }
            });

            voiceEvents = voicePeer.createDataChannel("oai-events");
            voiceEvents.addEventListener("open", function () {
              configureVoiceSession();
            });
            voiceEvents.addEventListener("message", function (event) {
              var message;
              try {
                message = JSON.parse(event.data);
              } catch {
                setStatus("Received an invalid voice session event.", true);
                return;
              }
              if (message.type === "session.created") {
                voiceSessionCreated = true;
                configureVoiceSession();
              } else if (message.type === "session.updated") {
                voiceSessionReady = true;
                setStatus("Voice chat is connected. Speak naturally, or end the call when finished.");
                speakInitialVoiceReply();
                processVoiceTranscriptQueue();
              }
              if (message.type === "input_audio_buffer.speech_started") {
                voiceSpeechDetected = true;
                pendingVoiceTranscriptText = "";
                pendingVoiceTranscriptItem = appendMessage(messages, "user", "Listening…");
                pendingVoiceTranscriptItem.classList.add("ai-live");
              } else if (
                message.type === "conversation.item.input_audio_transcription.delta" &&
                pendingVoiceTranscriptItem
              ) {
                pendingVoiceTranscriptText += String(message.delta || message.transcript || "");
                pendingVoiceTranscriptItem.textContent = pendingVoiceTranscriptText || "Listening…";
                messages.scrollTop = messages.scrollHeight;
              } else if (
                voiceReplyActive &&
                (
                  message.type === "response.output_audio_transcript.delta" ||
                  message.type === "response.audio_transcript.delta"
                )
              ) {
                voiceReplyTranscript += String(message.delta || "");
                if (voiceReplyItem) voiceReplyItem.textContent = voiceReplyTranscript;
                messages.scrollTop = messages.scrollHeight;
              } else if (
                voiceReplyActive &&
                (
                  message.type === "response.output_audio_transcript.done" ||
                  message.type === "response.audio_transcript.done"
                )
              ) {
                voiceReplyTranscript = String(message.transcript || voiceReplyTranscript || voiceReplyExpectedText);
                if (voiceReplyItem) voiceReplyItem.textContent = voiceReplyTranscript;
                messages.scrollTop = messages.scrollHeight;
              } else if (message.type === "output_audio_buffer.stopped") {
                completeVoiceReply();
              } else if (message.type === "response.done") {
                if (voiceReplyActive && !voiceReplyCompletionTimer) {
                  voiceReplyCompletionTimer = setTimeout(completeVoiceReply, 30000);
                }
              } else if (message.type === "error") {
                failVoice(message.error && message.error.message || "Voice chat encountered an error.");
              } else if (message.type === "conversation.item.input_audio_transcription.completed") {
                if (message.item_id && processedVoiceItems[message.item_id]) return;
                if (message.item_id) processedVoiceItems[message.item_id] = true;
                var speechDetected = voiceSpeechDetected;
                voiceSpeechDetected = false;
                var completedTranscript = String(message.transcript || pendingVoiceTranscriptText || "").trim();
                if (speechDetected) queueVoiceTranscript(completedTranscript);
              } else if (message.type === "conversation.item.input_audio_transcription.failed") {
                var failedSpeechDetected = voiceSpeechDetected;
                voiceSpeechDetected = false;
                if (failedSpeechDetected) {
                  if (pendingVoiceTranscriptItem) pendingVoiceTranscriptItem.remove();
                  pendingVoiceTranscriptItem = null;
                  pendingVoiceTranscriptText = "";
                  setStatus("I couldn't understand that. Please try saying it again.", true);
                  queueVoiceReply("I couldn't understand that. Please try saying it again.");
                }
              }
            });
            microphoneStream.getAudioTracks().forEach(function (track) {
              track.enabled = false;
              voicePeer.addTrack(track, microphoneStream);
            });

            var offer = await voicePeer.createOffer();
            await voicePeer.setLocalDescription(offer);
            await waitForIceGathering(voicePeer);
            if (voiceCancelled) throw new Error("Voice chat was cancelled.");

            var result = await fetch(baseUrl + "/api/public/widgets/" + encodeURIComponent(widgetId) + "/voice/session", {
              method: "POST",
              headers: { "Content-Type": "application/json", "X-Widget-Session": token },
              body: JSON.stringify({ sdp: voicePeer.localDescription.sdp }),
            }).then(readResponse);
            if (!result.response.ok) {
              throw new Error(result.body.message || "Could not start voice chat.");
            }
            if (voiceCancelled) throw new Error("Voice chat was cancelled.");
            if (!result.body.sdp) throw new Error("The voice service returned an invalid answer.");
            if (!result.body.session || result.body.session.type !== "realtime") {
              throw new Error("The voice service returned invalid session settings.");
            }
            voiceSessionConfig = result.body.session;
            configureVoiceSession();
            await voicePeer.setRemoteDescription({ type: "answer", sdp: result.body.sdp });
          } catch (error) {
            releaseVoiceResources();
            voiceSessionToken = "";
            voiceActive = false;
            voiceStarting = false;
            voiceButton.disabled = false;
            voiceButton.textContent = "Start voice chat";
            voiceButton.setAttribute("aria-pressed", "false");
            setConversationMode(chatTab && chatTab.getAttribute("aria-selected") === "true" ? "chat" : "voice");
            setTextDisabled(false);
            var message = error.message || "Could not start voice chat.";
            if (token) {
              try {
                await endVoiceSession(token);
              } catch {
                message += " The temporary session could not be closed; refresh the page before retrying.";
              }
            }
            setStatus(message, true);
          }
        })();
      }

      function failVoice(message) {
        voiceCancelled = true;
        var token = voiceSessionToken;
        voiceTranscriptQueue = [];
        if (pendingVoiceTranscriptItem) pendingVoiceTranscriptItem.remove();
        pendingVoiceTranscriptItem = null;
        pendingVoiceTranscriptText = "";
        voiceReplyQueue = [];
        voiceReplyActive = false;
        voiceReplyItem = null;
        voiceReplyExpectedText = "";
        voiceReplyTranscript = "";
        if (voiceReplyCompletionTimer) {
          clearTimeout(voiceReplyCompletionTimer);
          voiceReplyCompletionTimer = null;
        }
        voiceStarting = false;
        voiceActive = false;
        voiceButton.disabled = false;
        voiceButton.textContent = "Start voice chat";
        voiceButton.setAttribute("aria-pressed", "false");
        setTextDisabled(false);
        setStatus(message, true);
        finishMixedVoiceRecording(token)
          .catch(function (error) {
            setStatus(message + " " + (error.message || "The recording could not be saved."), true);
          })
          .then(function () {
            releaseVoiceResources();
            voiceSessionToken = "";
            if (token) {
              endVoiceSession(token).catch(function () {
                setStatus(message + " The server could not confirm session cleanup.", true);
              });
            }
          });
      }

      function stopVoice() {
        voiceCancelled = true;
        var token = voiceSessionToken;
        voiceTranscriptQueue = [];
        if (pendingVoiceTranscriptItem) pendingVoiceTranscriptItem.remove();
        pendingVoiceTranscriptItem = null;
        pendingVoiceTranscriptText = "";
        voiceReplyQueue = [];
        voiceReplyActive = false;
        voiceReplyItem = null;
        voiceReplyExpectedText = "";
        voiceReplyTranscript = "";
        if (voiceReplyCompletionTimer) {
          clearTimeout(voiceReplyCompletionTimer);
          voiceReplyCompletionTimer = null;
        }
        voiceStarting = false;
        voiceActive = false;
        voiceButton.disabled = false;
        voiceButton.textContent = "Start voice chat";
        voiceButton.setAttribute("aria-pressed", "false");
        setTextDisabled(false);
        setStatus(config.recordingEnabled ? "Saving recording and ending voice chat..." : "Ending voice chat...");
        finishMixedVoiceRecording(token)
          .catch(function (error) {
            setStatus(error.message || "The voice recording could not be saved.", true);
          })
          .then(function () {
            releaseVoiceResources();
            voiceSessionToken = "";
            if (!token) {
              setStatus("Voice chat ended.");
              return;
            }
            return endVoiceSession(token)
              .then(function () {
                setStatus("Voice chat ended.");
                setConversationMode(chatTab && chatTab.getAttribute("aria-selected") === "true" ? "chat" : "voice");
              })
              .catch(function () {
                setStatus("Voice ended, but the server could not confirm session cleanup.", true);
              });
          });
      }

      function startMixedVoiceRecording(remoteStream) {
        if (
          !config.recordingEnabled ||
          !voiceRecordingConsent ||
          voiceRecorder ||
          !microphoneStream ||
          !remoteStream
        ) return;
        var AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;
        voiceRecordingContext = new AudioContext();
        var destination = voiceRecordingContext.createMediaStreamDestination();
        voiceRecordingContext.createMediaStreamSource(microphoneStream).connect(destination);
        voiceRecordingContext.createMediaStreamSource(remoteStream).connect(destination);
        var preferredType = [
          "audio/webm;codecs=opus",
          "audio/ogg;codecs=opus",
          "audio/webm",
          "audio/mp4",
        ].find(function (type) {
          return MediaRecorder.isTypeSupported(type);
        });
        voiceRecorder = new MediaRecorder(
          destination.stream,
          preferredType ? { mimeType: preferredType } : undefined
        );
        voiceRecordingChunks = [];
        voiceRecordingStartedAt = Date.now();
        voiceRecorder.addEventListener("dataavailable", function (event) {
          if (event.data && event.data.size) voiceRecordingChunks.push(event.data);
        });
        voiceRecorder.start(1000);
      }

      function finishMixedVoiceRecording(token) {
        if (!voiceRecorder || voiceRecorder.state === "inactive") return Promise.resolve();
        return new Promise(function (resolve, reject) {
          voiceRecorder.addEventListener("stop", function () {
            var mimeType = voiceRecorder.mimeType || "audio/webm";
            var blob = new Blob(voiceRecordingChunks, { type: mimeType });
            var durationSeconds = Math.max(
              0,
              Math.round((Date.now() - voiceRecordingStartedAt) / 1000)
            );
            if (voiceRecordingContext) {
              voiceRecordingContext.close().catch(function () {});
              voiceRecordingContext = null;
            }
            voiceRecorder = null;
            voiceRecordingChunks = [];
            if (!blob.size || !token) {
              resolve();
              return;
            }
            fetch(
              baseUrl + "/api/public/widgets/" + encodeURIComponent(widgetId) + "/voice/recording",
              {
                method: "POST",
                headers: {
                  "Content-Type": mimeType,
                  "X-Widget-Session": token,
                  "X-Recording-Consent": "true",
                  "X-Recording-Duration": String(durationSeconds),
                },
                body: blob,
              }
            )
              .then(readResponse)
              .then(function (result) {
                if (!result.response.ok) {
                  throw new Error(result.body.message || "The voice recording could not be saved.");
                }
                resolve();
              })
              .catch(reject);
          }, { once: true });
          voiceRecorder.stop();
        });
      }

      function releaseVoiceResources() {
        if (voiceEvents) {
          voiceEvents.close();
          voiceEvents = null;
        }
        if (voicePeer) {
          voicePeer.close();
          voicePeer = null;
        }
        if (microphoneStream) {
          microphoneStream.getTracks().forEach(function (track) {
            track.stop();
          });
          microphoneStream = null;
        }
        remoteAudio.srcObject = null;
      }

      function endVoiceSession(token) {
        return fetch(baseUrl + "/api/public/widgets/" + encodeURIComponent(widgetId) + "/voice/end", {
          method: "POST",
          headers: { "X-Widget-Session": token },
        }).then(function (response) {
          if (!response.ok) throw new Error("Could not close voice session.");
        });
      }

      if (config.initialOpen) {
        openButton.hidden = true;
        ensureSession().catch(function (error) {
          setStatus(error.message || "Could not start chat.", true);
        });
      }
    })
    .catch(function (error) {
      root.textContent = "AI chat is unavailable. " + (error.message || "Please try again later.");
    });

  function waitForIceGathering(peer) {
    if (peer.iceGatheringState === "complete") return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var timeout = setTimeout(function () {
        cleanup();
        reject(new Error("Could not establish a voice connection. Please try again."));
      }, 10000);
      function checkState() {
        if (peer.iceGatheringState === "complete") {
          cleanup();
          resolve();
        }
      }
      function cleanup() {
        clearTimeout(timeout);
        peer.removeEventListener("icegatheringstatechange", checkState);
      }
      peer.addEventListener("icegatheringstatechange", checkState);
    });
  }

  function readResponse(response) {
    return response.json()
      .catch(function () {
        return {};
      })
      .then(function (body) {
        return { response: response, body: body };
      });
  }

  function createIdempotencyKey() {
    if (window.crypto && window.crypto.randomUUID) return "msg_" + window.crypto.randomUUID();
    return "msg_" + Date.now() + "_" + Math.random().toString(36).slice(2);
  }

  function appendMessage(messages, role, text) {
    var item = document.createElement("div");
    item.className = "ai-message " + role;
    item.textContent = text;
    messages.appendChild(item);
    messages.scrollTop = messages.scrollHeight;
    return item;
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, function (character) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
    });
  }
})();
