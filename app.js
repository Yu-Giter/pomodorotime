(function () {
  "use strict";

  const STORAGE_KEY = "pomodoro-study-v1";
  const DEFAULTS = {
    settings: {
      durations: { focus: 50, shortBreak: 10, longBreak: 20 },
      sound: "soft",
      brownNoise: false,
      noiseVolume: 0.35,
    },
    session: {
      phase: "focus",
      completedFocus: 0,
      status: "idle",
      remainingMs: 50 * 60 * 1000,
      endAt: null,
    },
  };
  const PHASES = {
    focus: { label: "勉強", short: "勉強を始める" },
    shortBreak: { label: "短い休憩", short: "休憩を始める" },
    longBreak: { label: "長い休憩", short: "長い休憩を始める" },
  };
  const SOUND_NAMES = { soft: "やさしいチャイム", clear: "すっきりした音", wood: "木の音" };

  const elements = {
    timerCard: document.querySelector(".timer-card"),
    workspace: document.querySelector(".workspace"),
    time: document.getElementById("time-display"),
    phase: document.getElementById("phase-title"),
    statusPill: document.getElementById("status-pill"),
    statusText: document.getElementById("status-text"),
    start: document.getElementById("start-button"),
    pause: document.getElementById("pause-button"),
    reset: document.getElementById("reset-button"),
    feedback: document.getElementById("feedback"),
    ring: document.getElementById("ring-value"),
    cycleCount: document.getElementById("cycle-count"),
    cycleTrack: document.getElementById("cycle-track"),
    settingsToggle: document.getElementById("settings-toggle"),
    settingsClose: document.getElementById("settings-close"),
    settings: document.getElementById("settings-panel"),
    focusMinutes: document.getElementById("focus-minutes"),
    shortMinutes: document.getElementById("short-minutes"),
    longMinutes: document.getElementById("long-minutes"),
    sound: document.getElementById("sound-select"),
    preview: document.getElementById("preview-sound"),
    noiseToggle: document.getElementById("noise-toggle"),
    noiseControls: document.getElementById("noise-controls"),
    noisePlay: document.getElementById("noise-play"),
    noisePlayLabel: document.getElementById("noise-play-label"),
    noiseHint: document.getElementById("noise-hint"),
    noiseVolume: document.getElementById("noise-volume"),
    volumeValue: document.getElementById("volume-value"),
  };

  let state = loadState();
  let ticker = null;
  let audioContext = null;
  let noiseSource = null;
  let noiseGain = null;
  let noiseResumeOnVisibility = false;
  let pendingAudioAlert = false;
  let lastPhaseLabel = PHASES[state.session.phase].label;

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!saved || !saved.settings || !saved.session) return structuredCloneDefaults();
      const phase = Object.prototype.hasOwnProperty.call(PHASES, saved.session.phase) ? saved.session.phase : "focus";
      const durations = { ...DEFAULTS.settings.durations, ...saved.settings.durations };
      Object.keys(durations).forEach((key) => {
        durations[key] = clampInteger(durations[key], 1, 180, DEFAULTS.settings.durations[key]);
      });
      const status = ["idle", "running", "paused"].includes(saved.session.status) ? saved.session.status : "idle";
      const savedRemainingMs = Number(saved.session.remainingMs);
      return {
        settings: {
          durations,
          sound: Object.prototype.hasOwnProperty.call(SOUND_NAMES, saved.settings.sound) ? saved.settings.sound : "soft",
          brownNoise: Boolean(saved.settings.brownNoise),
          noiseVolume: clamp(Number(saved.settings.noiseVolume), 0, 1),
        },
        session: {
          phase,
          phaseDurationMs: Math.max(1, Number(saved.session.phaseDurationMs) || durationMs(durations, phase)),
          completedFocus: clampInteger(saved.session.completedFocus, 0, 4, 0),
          status,
          remainingMs: Number.isFinite(savedRemainingMs) ? Math.max(0, savedRemainingMs) : durationMs(durations, phase),
          endAt: saved.session.endAt !== null && saved.session.endAt !== undefined && Number.isFinite(Number(saved.session.endAt))
            ? Number(saved.session.endAt)
            : null,
        },
      };
    } catch (_error) {
      return structuredCloneDefaults();
    }
  }

  function structuredCloneDefaults() {
    return {
      settings: {
        durations: { ...DEFAULTS.settings.durations },
        sound: DEFAULTS.settings.sound,
        brownNoise: DEFAULTS.settings.brownNoise,
        noiseVolume: DEFAULTS.settings.noiseVolume,
      },
      session: { ...DEFAULTS.session },
    };
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_error) {
      setFeedback("端末の保存領域を使えないため、この設定は保存されません。", true);
    }
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
  }

  function clampInteger(value, min, max, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.round(clamp(number, min, max)) : fallback;
  }

  function durationMs(durations, phase) {
    const key = phase === "focus" ? "focus" : phase === "shortBreak" ? "shortBreak" : "longBreak";
    return durations[key] * 60 * 1000;
  }

  function getRemaining(now = Date.now()) {
    if (state.session.status === "running" && state.session.endAt !== null) {
      return Math.max(0, state.session.endAt - now);
    }
    return state.session.remainingMs;
  }

  function formatTime(milliseconds) {
    const totalSeconds = Math.ceil(Math.max(0, milliseconds) / 1000);
    const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
    const seconds = (totalSeconds % 60).toString().padStart(2, "0");
    return `${minutes}:${seconds}`;
  }

  function render() {
    const session = state.session;
    const phaseInfo = PHASES[session.phase];
    const remaining = getRemaining();
    const total = session.phaseDurationMs || durationMs(state.settings.durations, session.phase);
    const progress = clamp(remaining / total, 0, 1);
    const circumference = 2 * Math.PI * 146;

    elements.time.textContent = formatTime(remaining);
    elements.phase.textContent = phaseInfo.label;
    elements.ring.style.strokeDasharray = String(circumference);
    elements.ring.style.strokeDashoffset = String(circumference * (1 - progress));
    elements.timerCard.dataset.phase = session.phase;
    elements.cycleCount.textContent = `${session.completedFocus} / 4 回`;
    elements.cycleTrack.setAttribute("aria-valuenow", String(session.completedFocus));
    Array.from(elements.cycleTrack.children).forEach((segment, index) => {
      segment.classList.toggle("complete", index < session.completedFocus);
    });
    elements.statusPill.classList.toggle("running", session.status === "running");
    elements.statusPill.classList.toggle("paused", session.status === "paused");
    elements.statusText.textContent = session.status === "running" ? "進行中" : session.status === "paused" ? "一時停止中" : "準備完了";
    elements.start.hidden = session.status === "running";
    elements.start.querySelector("span").textContent = session.status === "paused" ? "再開する" : phaseInfo.short;
    elements.pause.hidden = session.status !== "running";

    if (document.activeElement !== elements.focusMinutes) elements.focusMinutes.value = state.settings.durations.focus;
    if (document.activeElement !== elements.shortMinutes) elements.shortMinutes.value = state.settings.durations.shortBreak;
    if (document.activeElement !== elements.longMinutes) elements.longMinutes.value = state.settings.durations.longBreak;
    elements.sound.value = state.settings.sound;
    elements.noiseToggle.checked = state.settings.brownNoise;
    elements.noiseVolume.value = String(state.settings.noiseVolume);
    elements.volumeValue.textContent = `${Math.round(state.settings.noiseVolume * 100)}%`;
    elements.noiseControls.setAttribute("aria-hidden", String(!state.settings.brownNoise));
    elements.noisePlay.disabled = !state.settings.brownNoise;
    elements.noisePlay.classList.toggle("playing", Boolean(noiseSource));
    elements.noisePlayLabel.textContent = noiseSource ? "停止" : "再生";
    elements.noisePlay.setAttribute("aria-label", noiseSource ? "ブラウンノイズを停止" : "ブラウンノイズを再生");

    document.title = `${formatTime(remaining)} · ${phaseInfo.label} — Pomodoro`;
  }

  function setFeedback(message, isNotice = false) {
    elements.feedback.textContent = message;
    elements.feedback.classList.toggle("notice", isNotice);
  }

  function startTimer() {
    if (state.session.status === "running") return;
    audio();
    const now = Date.now();
    state.session.status = "running";
    if (!state.session.phaseDurationMs) state.session.phaseDurationMs = durationMs(state.settings.durations, state.session.phase);
    state.session.endAt = now + Math.max(1, state.session.remainingMs);
    if (state.session.remainingMs <= 0) state.session.endAt = now + durationMs(state.settings.durations, state.session.phase);
    state.session.remainingMs = state.session.endAt - now;
    setFeedback(`${PHASES[state.session.phase].label}を始めました。`, true);
    startTicker();
    saveState();
    render();
  }

  function pauseTimer() {
    if (state.session.status !== "running") return;
    state.session.remainingMs = Math.max(0, state.session.endAt - Date.now());
    state.session.status = "paused";
    state.session.endAt = null;
    stopTicker();
    setFeedback("タイマーを一時停止しました。");
    saveState();
    render();
  }

  function resetTimer() {
    stopTicker();
    stopNoise();
    state.session.phase = "focus";
    state.session.completedFocus = 0;
    state.session.status = "idle";
    state.session.endAt = null;
    state.session.remainingMs = durationMs(state.settings.durations, "focus");
    state.session.phaseDurationMs = state.session.remainingMs;
    lastPhaseLabel = PHASES.focus.label;
    pendingAudioAlert = false;
    noiseResumeOnVisibility = false;
    setFeedback("タイマーをリセットしました。");
    saveState();
    render();
  }

  function advancePhase() {
    const session = state.session;
    if (session.phase === "focus") {
      session.completedFocus += 1;
      session.phase = session.completedFocus >= 4 ? "longBreak" : "shortBreak";
    } else if (session.phase === "shortBreak") {
      session.phase = "focus";
    } else {
      session.phase = "focus";
      session.completedFocus = 0;
    }
    session.remainingMs = durationMs(state.settings.durations, session.phase);
    session.phaseDurationMs = session.remainingMs;
  }

  function reconcileElapsed(now = Date.now()) {
    const session = state.session;
    if (session.status !== "running" || session.endAt === null || session.endAt > now) return 0;
    let transitions = 0;
    let transitionAt = session.endAt;
    while (transitionAt <= now) {
      advancePhase();
      transitions += 1;
      transitionAt += session.remainingMs;
      session.endAt = transitionAt;
    }
    session.remainingMs = Math.max(0, session.endAt - now);
    return transitions;
  }

  function tick() {
    const transitions = reconcileElapsed();
    if (transitions > 0) {
      const phaseLabel = PHASES[state.session.phase].label;
      const message = transitions > 1
        ? `時間が経過したため、${phaseLabel}に進みました。`
        : `${lastPhaseLabel}が終わり、${phaseLabel}に切り替わりました。`;
      setFeedback(message, true);
      lastPhaseLabel = phaseLabel;
      if (document.visibilityState === "visible") {
        playAlertAndResumeNoise();
      } else {
        pendingAudioAlert = true;
        stopNoise();
      }
      saveState();
    }
    render();
  }

  function startTicker() {
    stopTicker();
    ticker = window.setInterval(tick, 250);
  }

  function stopTicker() {
    if (ticker !== null) window.clearInterval(ticker);
    ticker = null;
  }

  function audio() {
    if (!audioContext) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return null;
      audioContext = new AudioContextClass();
    }
    if (audioContext.state === "suspended") {
      const resumeRequest = audioContext.resume();
      if (resumeRequest && typeof resumeRequest.catch === "function") resumeRequest.catch(() => {});
    }
    return audioContext;
  }

  function playAlert(sound = state.settings.sound) {
    const context = audio();
    if (!context) {
      setFeedback("このブラウザーでは通知音を再生できません。", true);
      return;
    }
    const presets = {
      soft: [{ frequency: 660, start: 0, duration: .24 }, { frequency: 880, start: .25, duration: .34 }],
      clear: [{ frequency: 784, start: 0, duration: .18 }, { frequency: 1046.5, start: .2, duration: .32 }],
      wood: [{ frequency: 392, start: 0, duration: .22, type: "triangle" }, { frequency: 523.25, start: .24, duration: .32, type: "triangle" }],
    };
    (presets[sound] || presets.soft).forEach((tone) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const startAt = context.currentTime + tone.start;
      oscillator.type = tone.type || "sine";
      oscillator.frequency.setValueAtTime(tone.frequency, startAt);
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.exponentialRampToValueAtTime(.12, startAt + .025);
      gain.gain.exponentialRampToValueAtTime(.0001, startAt + tone.duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(startAt);
      oscillator.stop(startAt + tone.duration + .03);
    });
  }

  function makeBrownNoise(context) {
    const seconds = 2;
    const buffer = context.createBuffer(1, context.sampleRate * seconds, context.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let index = 0; index < data.length; index += 1) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      data[index] = lastOut * 3.5;
    }
    return buffer;
  }

  function startNoise() {
    if (!state.settings.brownNoise || noiseSource) return;
    const context = audio();
    if (!context) {
      setFeedback("このブラウザーでは環境音を再生できません。", true);
      state.settings.brownNoise = false;
      render();
      return;
    }
    noiseSource = context.createBufferSource();
    noiseSource.buffer = makeBrownNoise(context);
    noiseSource.loop = true;
    noiseGain = context.createGain();
    noiseGain.gain.setValueAtTime(state.settings.noiseVolume, context.currentTime);
    noiseSource.connect(noiseGain);
    noiseGain.connect(context.destination);
    noiseSource.onended = () => {
      noiseSource = null;
      noiseGain = null;
      render();
    };
    noiseSource.start();
    elements.noiseHint.textContent = "再生中です。お知らせの間は一時停止します。";
    render();
  }

  function stopNoise() {
    if (!noiseSource) return;
    const source = noiseSource;
    noiseSource = null;
    if (noiseGain && audioContext) {
      noiseGain.gain.setTargetAtTime(0, audioContext.currentTime, .045);
      window.setTimeout(() => {
        try { source.stop(); } catch (_error) { /* すでに停止している場合は何もしない */ }
        try { source.disconnect(); } catch (_error) { /* 切断済み */ }
      }, 180);
    } else {
      try { source.stop(); } catch (_error) { /* すでに停止している場合は何もしない */ }
    }
    noiseGain = null;
    elements.noiseHint.textContent = state.settings.brownNoise ? "お知らせのあとに再開します。" : "必要なときだけオンにできます。";
    render();
  }

  function playAlertAndResumeNoise() {
    const shouldResumeNoise = state.settings.brownNoise && (Boolean(noiseSource) || noiseResumeOnVisibility);
    noiseResumeOnVisibility = false;
    stopNoise();
    playAlert();
    if (shouldResumeNoise) window.setTimeout(() => startNoise(), 760);
  }

  function updateDuration(key, input) {
    const value = clampInteger(input.value, 1, 180, state.settings.durations[key]);
    input.value = String(value);
    state.settings.durations[key] = value;
    if (state.session.status === "idle" && state.session.phase === key) {
      state.session.remainingMs = durationMs(state.settings.durations, state.session.phase);
      state.session.phaseDurationMs = state.session.remainingMs;
    }
    saveState();
    render();
    setFeedback("時間設定を保存しました。実行中の時間帯は次の切り替えから反映されます。");
  }

  function toggleSettings(force) {
    const isOpen = typeof force === "boolean" ? force : elements.settings.classList.contains("collapsed");
    elements.settings.classList.toggle("collapsed", !isOpen);
    elements.workspace.classList.toggle("settings-hidden", !isOpen);
    elements.settingsToggle.setAttribute("aria-expanded", String(isOpen));
    if (isOpen && window.matchMedia("(max-width: 680px)").matches) {
      elements.settings.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function handleVisibility() {
    if (document.visibilityState !== "visible") {
      noiseResumeOnVisibility = Boolean(noiseSource);
      stopNoise();
      return;
    }
    const transitions = state.session.status === "running" ? reconcileElapsed() : 0;
    if (transitions > 0 || pendingAudioAlert) {
      setFeedback(`時間が経過したため、${PHASES[state.session.phase].label}に進みました。`, true);
      playAlertAndResumeNoise();
      pendingAudioAlert = false;
      if (transitions > 0) saveState();
    } else if (noiseResumeOnVisibility && state.settings.brownNoise && !noiseSource) {
      noiseResumeOnVisibility = false;
      startNoise();
    }
    render();
  }

  function attachEvents() {
    elements.start.addEventListener("click", startTimer);
    elements.pause.addEventListener("click", pauseTimer);
    elements.reset.addEventListener("click", resetTimer);
    elements.settingsToggle.addEventListener("click", () => toggleSettings());
    elements.settingsClose.addEventListener("click", () => toggleSettings(false));
    elements.focusMinutes.addEventListener("change", (event) => updateDuration("focus", event.currentTarget));
    elements.shortMinutes.addEventListener("change", (event) => updateDuration("shortBreak", event.currentTarget));
    elements.longMinutes.addEventListener("change", (event) => updateDuration("longBreak", event.currentTarget));
    elements.sound.addEventListener("change", () => {
      state.settings.sound = elements.sound.value;
      saveState();
      setFeedback(`${SOUND_NAMES[state.settings.sound]}に設定しました。`);
    });
    elements.preview.addEventListener("click", () => playAlert(state.settings.sound));
    elements.noiseToggle.addEventListener("change", () => {
      state.settings.brownNoise = elements.noiseToggle.checked;
      if (state.settings.brownNoise) {
        startNoise();
        setFeedback("ブラウンノイズをオンにしました。");
      } else {
        noiseResumeOnVisibility = false;
        stopNoise();
        elements.noiseHint.textContent = "必要なときだけオンにできます。";
        setFeedback("ブラウンノイズをオフにしました。");
      }
      saveState();
      render();
    });
    elements.noisePlay.addEventListener("click", () => {
      if (noiseSource) stopNoise();
      else startNoise();
      noiseResumeOnVisibility = false;
    });
    elements.noiseVolume.addEventListener("input", () => {
      state.settings.noiseVolume = clamp(Number(elements.noiseVolume.value), 0, 1);
      if (noiseGain && audioContext) noiseGain.gain.setTargetAtTime(state.settings.noiseVolume, audioContext.currentTime, .04);
      elements.volumeValue.textContent = `${Math.round(state.settings.noiseVolume * 100)}%`;
      saveState();
    });
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pageshow", handleVisibility);
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) return;
    navigator.serviceWorker.register("./service-worker.js").catch(() => {
      setFeedback("オフライン保存の準備ができませんでした。ネット接続時に再読み込みしてください。", true);
    });
  }

  function init() {
    const transitions = reconcileElapsed();
    if (transitions > 0) {
      setFeedback(`前回から時間が経過したため、${PHASES[state.session.phase].label}に進みました。`, true);
      lastPhaseLabel = PHASES[state.session.phase].label;
    }
    attachEvents();
    if (transitions > 0) saveState();
    render();
    if (state.session.status === "running") startTicker();
    if (state.settings.brownNoise && state.session.status === "running") {
      elements.noiseHint.textContent = "再生ボタンを押すと環境音を再開します。";
    }
    toggleSettings(window.matchMedia("(min-width: 681px)").matches);
    registerServiceWorker();
  }

  init();
})();
