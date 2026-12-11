'use strict';

const BAR_COUNT = 48;
const MAX_HZ = 8000;
const GAUGE_MAX = 200;
const ANOMALY_ON = 12;
const ANOMALY_OFF = 7;
const VIBRATE_GAP_MS = 1400;
const DB_NAME = 'ghost-hunter';
const DB_STORE = 'clips';

const MAG_STEPS =
  'Open chrome://flags and enable "Experimental Web Platform features", then allow Motion sensors for this site (Chrome menu → Settings → Site settings → Motion sensors, or the lock icon in the address bar). Reload this page and tap Start hunt.';

const els = {
  start: document.getElementById('start-btn'),
  status: document.getElementById('session-status'),
  dbValue: document.getElementById('db-value'),
  dbMeter: document.getElementById('db-meter'),
  micMessage: document.getElementById('mic-message'),
  spectrum: document.getElementById('spectrum'),
  dominant: document.getElementById('dominant'),
  emfPanel: document.getElementById('emf-panel'),
  gauge: document.getElementById('gauge'),
  emfValue: document.getElementById('emf-value'),
  delta: document.getElementById('emf-delta'),
  calibrate: document.getElementById('calibrate-btn'),
  magMessage: document.getElementById('mag-message'),
  record: document.getElementById('record-btn'),
  timer: document.getElementById('timer'),
  recordHint: document.getElementById('record-hint'),
  clipsEmpty: document.getElementById('clips-empty'),
  clipList: document.getElementById('clip-list'),
  clipsMessage: document.getElementById('clips-message'),
};

const state = {
  session: 'idle',
  micLive: false,
  stream: null,
  audioContext: null,
  source: null,
  analyser: null,
  freqData: null,
  timeData: null,
  barPeaks: new Array(BAR_COUNT).fill(0),
  raf: 0,
  lastDom: 0,
  db: null,
  magSensor: null,
  magUt: null,
  magDisplay: 0,
  baseline: null,
  anomaly: false,
  lastVibrate: 0,
  recorder: null,
  recording: false,
  recordStarted: 0,
  timer: 0,
  urls: new Map(),
};

let dbPromise = null;

function setStatus(text, live) {
  els.status.textContent = text;
  els.status.classList.toggle('live', !!live);
}

function setHelp(el, text) {
  if (!text) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  el.textContent = text;
}

function magHelp(reason) {
  if (reason === 'missing') {
    return (
      'This browser has no magnetic-field sensor for web pages. ' +
      MAG_STEPS +
      ' Listening and recording still work.'
    );
  }
  if (reason === 'denied') {
    return 'Motion sensors are blocked for this site. ' + MAG_STEPS;
  }
  return 'The magnetic meter could not start. ' + MAG_STEPS + ' Listening and recording still work.';
}

function micErrorText(err) {
  const name = err && err.name;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return 'This browser cannot open the microphone. Use Chrome over HTTPS.';
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Microphone permission was blocked. Allow the mic for this site in Chrome settings, then tap Start hunt again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found on this device.';
  }
  if (name === 'NotReadableError') {
    return 'The microphone is busy in another app. Close that app and tap Start hunt again.';
  }
  if (name === 'SecurityError') {
    return 'The microphone needs a secure page. Open Ghost Hunter on HTTPS.';
  }
  return 'Could not start the microphone. Tap Start hunt to try again.';
}

function fitCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width < 2 || height < 2) return null;
  const pxW = Math.round(width * dpr);
  const pxH = Math.round(height * dpr);
  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW;
    canvas.height = pxH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width, height };
}

function fillRoundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, Math.max(0, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
  ctx.fill();
}

function drawIdleSpectrum() {
  const fitted = fitCanvas(els.spectrum);
  if (!fitted) return;
  const { ctx, width, height } = fitted;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#05040a';
  ctx.fillRect(0, 0, width, height);
  const gap = 3;
  const barW = (width - gap * (BAR_COUNT - 1)) / BAR_COUNT;
  for (let i = 0; i < BAR_COUNT; i += 1) {
    const hue = (i / (BAR_COUNT - 1)) * 300;
    ctx.fillStyle = 'hsla(' + hue + ', 100%, 55%, 0.35)';
    const x = i * (barW + gap);
    fillRoundRect(ctx, x, height - 4, Math.max(1, barW), 4, 2);
  }
}

function drawSpectrum() {
  const fitted = fitCanvas(els.spectrum);
  if (!fitted || !state.analyser) return;
  const { ctx, width, height } = fitted;
  state.analyser.getByteFrequencyData(state.freqData);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#05040a';
  ctx.fillRect(0, 0, width, height);

  const nyquist = state.audioContext.sampleRate / 2;
  const lastBin = Math.max(1, Math.min(state.freqData.length - 1, Math.floor((MAX_HZ / nyquist) * state.freqData.length)));
  const gap = 3;
  const barW = (width - gap * (BAR_COUNT - 1)) / BAR_COUNT;

  for (let i = 0; i < BAR_COUNT; i += 1) {
    const start = Math.floor((i * lastBin) / BAR_COUNT);
    const end = Math.max(start + 1, Math.floor(((i + 1) * lastBin) / BAR_COUNT));
    let peak = 0;
    for (let bin = start; bin < end && bin < state.freqData.length; bin += 1) {
      if (state.freqData[bin] > peak) peak = state.freqData[bin];
    }
    const level = peak / 255;
    state.barPeaks[i] = Math.max(level, state.barPeaks[i] * 0.84);
    const shown = state.barPeaks[i];
    const bh = Math.max(3, shown * (height - 8));
    const x = i * (barW + gap);
    const y = height - bh;
    const hue = (i / (BAR_COUNT - 1)) * 300;
    ctx.shadowColor = 'hsl(' + hue + ', 100%, 60%)';
    ctx.shadowBlur = shown > 0.08 ? 12 : 0;
    ctx.fillStyle = 'hsl(' + hue + ', 100%, ' + (48 + shown * 16) + '%)';
    fillRoundRect(ctx, x, y, Math.max(1, barW), bh, 3);
  }
  ctx.shadowBlur = 0;
}

function dominantFrequency() {
  if (!state.analyser || !state.freqData) return null;
  const nyquist = state.audioContext.sampleRate / 2;
  const lastBin = Math.max(1, Math.min(state.freqData.length - 1, Math.floor((MAX_HZ / nyquist) * state.freqData.length)));
  let max = 0;
  let idx = 0;
  for (let i = 1; i <= lastBin; i += 1) {
    if (state.freqData[i] > max) {
      max = state.freqData[i];
      idx = i;
    }
  }
  if (max < 36 || idx === 0) return null;
  let refined = idx;
  if (idx > 0 && idx < state.freqData.length - 1) {
    const a = state.freqData[idx - 1];
    const b = state.freqData[idx];
    const c = state.freqData[idx + 1];
    const denom = a - 2 * b + c;
    if (denom !== 0) {
      const delta = (0.5 * (a - c)) / denom;
      refined = idx + Math.max(-0.5, Math.min(0.5, delta));
    }
  }
  return (refined * nyquist) / state.freqData.length;
}

function loudnessDb() {
  if (!state.analyser) return null;
  state.analyser.getFloatTimeDomainData(state.timeData);
  let sum = 0;
  for (let i = 0; i < state.timeData.length; i += 1) {
    sum += state.timeData[i] * state.timeData[i];
  }
  const rms = Math.sqrt(sum / state.timeData.length);
  if (rms < 1e-8) return -96;
  return Math.max(-96, Math.min(0, 20 * Math.log10(rms)));
}

function updateLoudness() {
  const db = loudnessDb();
  state.db = db;
  if (db == null) {
    els.dbValue.textContent = '—';
    els.dbMeter.style.width = '0%';
    return;
  }
  const shown = state.dbDisplay == null ? db : state.dbDisplay * 0.65 + db * 0.35;
  state.dbDisplay = shown;
  els.dbValue.textContent = shown.toFixed(1);
  const pct = Math.max(0, Math.min(1, (shown + 96) / 96));
  els.dbMeter.style.width = pct * 100 + '%';
  const hue = (1 - pct) * 120;
  els.dbMeter.style.background = 'hsl(' + hue + ', 100%, 55%)';
  els.dbMeter.style.boxShadow = '0 0 12px hsla(' + hue + ', 100%, 55%, 0.85)';
}

function updateDominant() {
  const hz = dominantFrequency();
  els.dominant.textContent = hz == null ? '—' : String(Math.round(hz));
}

function drawGauge(value) {
  const fitted = fitCanvas(els.gauge);
  if (!fitted) return;
  const { ctx, width, height } = fitted;
  ctx.clearRect(0, 0, width, height);
  const cx = width / 2;
  const cy = height * 0.84;
  const radius = Math.min(width * 0.4, height * 0.7);
  const t = Math.max(0, Math.min(1, (value || 0) / GAUGE_MAX));

  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(94, 252, 255, 0.16)';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, Math.PI, Math.PI * 2);
  ctx.stroke();

  if (t > 0.001) {
    const grad = ctx.createLinearGradient(cx - radius, cy, cx + radius, cy);
    grad.addColorStop(0, '#39ff14');
    grad.addColorStop(0.55, '#5efcff');
    grad.addColorStop(1, '#c77dff');
    ctx.strokeStyle = state.anomaly ? '#ff3355' : grad;
    ctx.shadowColor = state.anomaly ? '#ff3355' : '#5efcff';
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, Math.PI, Math.PI + Math.PI * t);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  ctx.lineWidth = 2;
  ctx.font = '12px "Share Tech Mono", monospace';
  ctx.fillStyle = '#b7c4ce';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let ut = 0; ut <= GAUGE_MAX; ut += 50) {
    const tickT = ut / GAUGE_MAX;
    const angle = Math.PI * (1 + tickT);
    const inner = radius - 22;
    const outer = radius + 4;
    ctx.strokeStyle = 'rgba(212, 196, 255, 0.7)';
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    ctx.stroke();
    const labelR = radius + 20;
    ctx.fillText(String(ut), cx + Math.cos(angle) * labelR, cy + Math.sin(angle) * labelR);
  }

  const angle = Math.PI * (1 + t);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.fillStyle = state.anomaly ? '#ff3355' : '#f4fff8';
  ctx.shadowColor = state.anomaly ? '#ff3355' : '#5efcff';
  ctx.shadowBlur = 10;
  ctx.fillRect(8, -2.5, Math.max(0, radius - 28), 5);
  ctx.restore();

  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.fillStyle = '#f4fff8';
  ctx.arc(cx, cy, 6, 0, Math.PI * 2);
  ctx.fill();
}

function renderEmfText() {
  if (state.magUt == null) {
    els.emfValue.textContent = '—';
    if (!state.magSensor) {
      els.delta.textContent = state.session === 'live'
        ? 'No magnetic reading.'
        : 'The dial arms when you start the hunt.';
    }
    return;
  }
  els.emfValue.textContent = state.magUt.toFixed(1);
  if (state.baseline == null) {
    els.delta.textContent = 'Tap calibrate to mark this field as the baseline.';
    return;
  }
  const delta = state.magUt - state.baseline;
  const sign = delta > 0 ? '+' : '';
  els.delta.textContent =
    'Baseline ' + state.baseline.toFixed(1) + ' µT · change ' + sign + delta.toFixed(1);
}

function setAnomaly(on) {
  state.anomaly = on;
  els.emfPanel.classList.toggle('anomaly', on);
}

function buzz() {
  const now = Date.now();
  if (now - state.lastVibrate < VIBRATE_GAP_MS) return;
  state.lastVibrate = now;
  if (typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate([70, 40, 120]);
  } catch (err) {
    /* Vibration is optional. */
  }
}

function updateAnomaly(ut) {
  if (state.baseline == null) {
    setAnomaly(false);
    return;
  }
  const delta = ut - state.baseline;
  if (!state.anomaly && delta >= ANOMALY_ON) {
    setAnomaly(true);
    buzz();
  } else if (state.anomaly && delta <= ANOMALY_OFF) {
    setAnomaly(false);
  }
}

function frame(now) {
  state.raf = requestAnimationFrame(frame);
  if (state.analyser) {
    drawSpectrum();
  } else {
    drawIdleSpectrum();
  }
  const target = state.magUt == null ? 0 : state.magUt;
  state.magDisplay += (target - state.magDisplay) * 0.2;
  drawGauge(state.magDisplay);
  if (now - state.lastDom > 100) {
    state.lastDom = now;
    if (state.analyser) {
      updateLoudness();
      updateDominant();
    }
    renderEmfText();
  }
}

function startLoop() {
  if (state.raf) return;
  state.raf = requestAnimationFrame(frame);
}

function stopLoop() {
  if (state.raf) cancelAnimationFrame(state.raf);
  state.raf = 0;
}

function resetReadouts() {
  state.db = null;
  state.dbDisplay = null;
  state.magUt = null;
  state.magDisplay = 0;
  state.baseline = null;
  state.barPeaks.fill(0);
  setAnomaly(false);
  els.dbValue.textContent = '—';
  els.dbMeter.style.width = '0%';
  els.dominant.textContent = '—';
  els.emfValue.textContent = '—';
  els.delta.textContent = 'The dial arms when you start the hunt.';
  els.calibrate.disabled = true;
  drawIdleSpectrum();
  drawGauge(0);
}

async function openMic() {
  const raw = {
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    video: false,
  };
  try {
    return await navigator.mediaDevices.getUserMedia(raw);
  } catch (err) {
    if (err && (err.name === 'OverconstrainedError' || err.name === 'ConstraintNotSatisfiedError')) {
      return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    }
    throw err;
  }
}

async function startMic() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setHelp(els.micMessage, micErrorText({ name: 'NotSupportedError' }));
    return false;
  }
  if (!state.audioContext) {
    setHelp(els.micMessage, 'This browser cannot analyse microphone audio.');
    return false;
  }
  try {
    state.stream = await openMic();
  } catch (err) {
    setHelp(els.micMessage, micErrorText(err));
    return false;
  }
  try {
    if (state.audioContext.state === 'suspended') {
      await state.audioContext.resume();
    }
    const source = state.audioContext.createMediaStreamSource(state.stream);
    const analyser = state.audioContext.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.5;
    analyser.minDecibels = -90;
    analyser.maxDecibels = -10;
    source.connect(analyser);
    state.source = source;
    state.analyser = analyser;
    state.freqData = new Uint8Array(analyser.frequencyBinCount);
    state.timeData = new Float32Array(analyser.fftSize);
    state.barPeaks.fill(0);
    state.micLive = true;
    setHelp(els.micMessage, '');
    return true;
  } catch (err) {
    stopStream();
    setHelp(els.micMessage, 'The microphone opened, but the spectrum could not start.');
    return false;
  }
}

function stopStream() {
  if (state.source) {
    try {
      state.source.disconnect();
    } catch (err) {
      /* already disconnected */
    }
  }
  state.source = null;
  state.analyser = null;
  if (state.stream) {
    state.stream.getTracks().forEach((track) => track.stop());
  }
  state.stream = null;
  state.micLive = false;
}

function queryMagPermission() {
  if (!navigator.permissions || !navigator.permissions.query) return Promise.resolve(null);
  let settled = false;
  return new Promise((resolve) => {
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    navigator.permissions
      .query({ name: 'magnetometer' })
      .then((status) => finish(status && status.state ? status.state : null))
      .catch(() => finish(null));
    setTimeout(() => finish(null), 1500);
  });
}

function onMagReading(event) {
  const sensor = event.currentTarget;
  if (!sensor || sensor !== state.magSensor) return;
  const x = sensor.x;
  const y = sensor.y;
  const z = sensor.z;
  if (![x, y, z].every((n) => typeof n === 'number' && Number.isFinite(n))) return;
  const ut = Math.sqrt(x * x + y * y + z * z);
  state.magUt = ut;
  els.calibrate.disabled = false;
  setHelp(els.magMessage, '');
  updateAnomaly(ut);
}

function onMagError(event) {
  const sensor = event.currentTarget;
  if (sensor && state.magSensor && sensor !== state.magSensor) return;
  const name = event.error && event.error.name;
  const denied = name === 'NotAllowedError' || name === 'SecurityError';
  setHelp(els.magMessage, magHelp(denied ? 'denied' : 'error'));
  if (state.magSensor) {
    try {
      state.magSensor.stop();
    } catch (err) {
      /* already stopped */
    }
  }
  state.magSensor = null;
  state.magUt = null;
  els.calibrate.disabled = true;
  setAnomaly(false);
  if (!state.micLive && state.session === 'live') {
    showIdleChrome();
  }
}

async function startMag() {
  if (typeof Magnetometer === 'undefined') {
    setHelp(els.magMessage, magHelp('missing'));
    return false;
  }
  const perm = await queryMagPermission();
  if (perm === 'denied') {
    setHelp(els.magMessage, magHelp('denied'));
    return false;
  }
  let sensor;
  try {
    sensor = new Magnetometer({ frequency: 20 });
  } catch (err) {
    const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
    setHelp(els.magMessage, magHelp(denied ? 'denied' : 'error'));
    return false;
  }
  state.magSensor = sensor;
  sensor.addEventListener('reading', onMagReading);
  sensor.addEventListener('error', onMagError);
  try {
    sensor.start();
  } catch (err) {
    state.magSensor = null;
    setHelp(els.magMessage, magHelp('error'));
    return false;
  }
  return true;
}

function stopMag() {
  if (state.magSensor) {
    try {
      state.magSensor.stop();
    } catch (err) {
      /* already stopped */
    }
  }
  state.magSensor = null;
}

function showLiveChrome(micOk) {
  state.session = 'live';
  els.start.disabled = false;
  els.start.textContent = 'Stop hunt';
  els.start.setAttribute('aria-pressed', 'true');
  els.record.disabled = !micOk;
  els.recordHint.textContent = micOk
    ? 'Tap record, then tap stop to keep the clip.'
    : 'Recording needs the microphone.';
  setStatus(micOk ? 'Hunt is live. The spectrum is listening.' : 'The magnetic sensor is live.', true);
  startLoop();
}

function showIdleChrome() {
  state.session = 'idle';
  els.start.disabled = false;
  els.start.textContent = 'Start hunt';
  els.start.setAttribute('aria-pressed', 'false');
  els.record.disabled = true;
  els.recordHint.textContent = 'Start the hunt, then record. Clips stay on this phone.';
  setRecordingUi(false);
  els.timer.textContent = '00:00';
  setStatus('Tap Start hunt. The microphone and sensors stay off until you do.', false);
}

function stopHunt() {
  if (state.recording && state.recorder && state.recorder.state === 'recording') {
    try {
      state.recorder.stop();
    } catch (err) {
      /* stop via the tracks below */
    }
  }
  stopLoop();
  stopStream();
  stopMag();
  if (state.audioContext) {
    state.audioContext.close().catch(() => {});
    state.audioContext = null;
  }
  resetReadouts();
  showIdleChrome();
}

async function startHunt() {
  if (state.session !== 'idle') return;
  state.session = 'starting';
  els.start.disabled = true;
  els.start.textContent = 'Arming...';
  setHelp(els.micMessage, '');
  setStatus('Asking for the microphone…', false);

  let micOk = false;
  let magOk = false;
  try {
    micOk = await startMic();
    magOk = await startMag();
  } catch (err) {
    setStatus('Something went wrong starting the hunt. Tap Start hunt to try again.', false);
  }

  if (micOk || magOk) {
    showLiveChrome(micOk);
    if (!micOk) {
      setStatus('The microphone did not start. The magnetic meter is still armed.', true);
    }
    return;
  }

  if (state.audioContext) {
    state.audioContext.close().catch(() => {});
    state.audioContext = null;
  }
  state.session = 'idle';
  els.start.disabled = false;
  els.start.textContent = 'Start hunt';
  els.start.setAttribute('aria-pressed', 'false');
  setStatus('Nothing started. Read the notes below, then tap Start hunt again.', false);
}

function onStartClick() {
  if (state.session === 'starting') return;
  if (state.session === 'live') {
    stopHunt();
    return;
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!state.audioContext && AudioCtx) {
    try {
      state.audioContext = new AudioCtx();
      void state.audioContext.resume().catch(() => {});
    } catch (err) {
      state.audioContext = null;
    }
  } else if (state.audioContext && state.audioContext.state === 'suspended') {
    void state.audioContext.resume().catch(() => {});
  }
  void startHunt();
}

function pickMime() {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  for (let i = 0; i < types.length; i += 1) {
    if (MediaRecorder.isTypeSupported(types[i])) return types[i];
  }
  return '';
}

function formatClock(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0');
}

function clearRecTimer() {
  if (state.timer) clearInterval(state.timer);
  state.timer = 0;
}

function setRecordingUi(active) {
  state.recording = active;
  els.record.classList.toggle('recording', active);
  els.record.textContent = active ? 'Stop' : 'Record';
  els.record.setAttribute('aria-pressed', active ? 'true' : 'false');
  els.timer.classList.toggle('recording', active);
  els.record.disabled = active ? false : !state.micLive;
  if (!active) clearRecTimer();
}

function startRecording() {
  if (!state.stream || state.recording) return;
  if (typeof MediaRecorder === 'undefined') {
    setHelp(els.clipsMessage, 'This browser cannot record audio clips.');
    return;
  }
  const chunks = [];
  const started = Date.now();
  let recorder;
  try {
    const mime = pickMime();
    recorder = mime ? new MediaRecorder(state.stream, { mimeType: mime }) : new MediaRecorder(state.stream);
  } catch (err) {
    setHelp(els.clipsMessage, 'This browser cannot record audio clips.');
    return;
  }
  state.recorder = recorder;
  state.recordStarted = started;
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };
  recorder.onstop = () => {
    const durationMs = Date.now() - started;
    const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
    setRecordingUi(false);
    els.timer.textContent = formatClock(durationMs);
    state.recorder = null;
    if (state.micLive) {
      els.recordHint.textContent = 'Tap record, then tap stop to keep the clip.';
    }
    if (blob.size <= 0) {
      setHelp(els.clipsMessage, 'That clip was empty. Try recording again.');
      return;
    }
    void persistClip(blob, durationMs);
  };
  recorder.onerror = () => {
    setRecordingUi(false);
    state.recorder = null;
    setHelp(els.clipsMessage, 'Recording stopped because of an error. Tap Record to try again.');
  };
  try {
    recorder.start(250);
  } catch (err) {
    state.recorder = null;
    setHelp(els.clipsMessage, 'Could not start recording.');
    return;
  }
  setHelp(els.clipsMessage, '');
  setRecordingUi(true);
  els.timer.textContent = '00:00';
  els.recordHint.textContent = 'Recording. Tap stop to save the clip.';
  state.timer = setInterval(() => {
    els.timer.textContent = formatClock(Date.now() - started);
  }, 200);
}

function onRecordClick() {
  if (!state.micLive) return;
  if (state.recording) {
    if (state.recorder && state.recorder.state === 'recording') {
      try {
        state.recorder.stop();
      } catch (err) {
        setRecordingUi(false);
      }
    }
    return;
  }
  startRecording();
}

function onCalibrate() {
  if (state.magUt == null) return;
  state.baseline = state.magUt;
  setAnomaly(false);
  renderEmfText();
}

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('no-idb'));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE, { keyPath: 'id', autoIncrement: true });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error('idb'));
      };
      req.onblocked = () => {
        dbPromise = null;
        reject(new Error('blocked'));
      };
    });
  }
  return dbPromise;
}

function idbExec(mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, mode);
        const store = tx.objectStore(DB_STORE);
        let request;
        try {
          request = fn(store);
        } catch (err) {
          reject(err);
          return;
        }
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('idb'));
      })
  );
}

function formatWhen(ts) {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch (err) {
    return new Date(ts).toISOString();
  }
}

function appendClip(clip) {
  const li = document.createElement('li');
  li.className = 'clip';
  li.dataset.id = String(clip.id);
  if (clip.ephemeral) li.dataset.ephemeral = '1';

  const time = document.createElement('span');
  time.className = 'clip-time';
  time.textContent = formatWhen(clip.createdAt);
  const dur = document.createElement('span');
  dur.className = 'clip-dur';
  dur.textContent = formatClock(clip.durationMs || 0);

  const url = URL.createObjectURL(clip.blob);
  state.urls.set(clip.id, url);
  const audio = document.createElement('audio');
  audio.controls = true;
  audio.preload = 'none';
  audio.src = url;

  const play = document.createElement('button');
  play.type = 'button';
  play.className = 'play-btn';
  play.textContent = 'Play';
  play.addEventListener('click', () => {
    if (!audio.paused && !audio.ended) {
      audio.pause();
      return;
    }
    audio.play().catch(() => {
      setHelp(els.clipsMessage, 'Could not play that clip.');
    });
  });
  audio.addEventListener('play', () => {
    play.textContent = 'Pause';
  });
  audio.addEventListener('pause', () => {
    play.textContent = 'Play';
  });
  audio.addEventListener('ended', () => {
    play.textContent = 'Play';
  });

  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'delete-btn';
  del.textContent = 'Delete';
  del.addEventListener('click', () => {
    void deleteClip(clip.id, li);
  });

  li.append(time, dur, play, audio, del);
  els.clipList.prepend(li);
  els.clipsEmpty.hidden = true;
}

async function persistClip(blob, durationMs) {
  const record = {
    createdAt: Date.now(),
    durationMs,
    mimeType: blob.type || 'audio/webm',
    blob,
  };
  try {
    const id = await idbExec('readwrite', (store) => store.add(record));
    record.id = id;
    appendClip(record);
    setHelp(els.clipsMessage, '');
  } catch (err) {
    record.id = 'temp-' + Date.now();
    record.ephemeral = true;
    appendClip(record);
    setHelp(els.clipsMessage, 'This clip will play now, but the browser did not keep it for next time.');
  }
}

async function deleteClip(id, li) {
  try {
    if (li.dataset.ephemeral !== '1') {
      const key = typeof id === 'number' || /^\d+$/.test(String(id)) ? Number(id) : id;
      await idbExec('readwrite', (store) => store.delete(key));
    }
    const url = state.urls.get(id);
    if (url) {
      URL.revokeObjectURL(url);
      state.urls.delete(id);
    }
    li.remove();
    els.clipsEmpty.hidden = els.clipList.children.length > 0;
    setHelp(els.clipsMessage, '');
  } catch (err) {
    setHelp(els.clipsMessage, 'Could not delete that clip.');
  }
}

async function loadClips() {
  const clips = await idbExec('readonly', (store) => store.getAll());
  // prepend() puts the last inserted clip on top, so walk oldest-first.
  clips.sort((a, b) => a.createdAt - b.createdAt);
  els.clipList.replaceChildren();
  clips.forEach(appendClip);
  els.clipsEmpty.hidden = clips.length > 0;
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
    /* The hunt still runs if the offline copy cannot be saved. */
  });
}

function init() {
  els.start.addEventListener('click', onStartClick);
  els.record.addEventListener('click', onRecordClick);
  els.calibrate.addEventListener('click', onCalibrate);
  window.addEventListener('resize', () => {
    if (state.session !== 'live') {
      drawIdleSpectrum();
      drawGauge(state.magDisplay);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.audioContext && state.audioContext.state === 'suspended' && state.session === 'live') {
      state.audioContext.resume().catch(() => {});
    }
  });
  if (!window.isSecureContext) {
    setStatus('This page is not on HTTPS, so the microphone and sensors cannot start.', false);
  }
  drawIdleSpectrum();
  drawGauge(0);
  loadClips().catch(() => {
    setHelp(els.clipsMessage, 'Saved clips could not be opened in this browser.');
  });
  registerServiceWorker();
}

init();
