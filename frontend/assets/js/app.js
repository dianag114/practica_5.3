import { remote, localCatalog } from './config.js';
import { AudioManager } from './audio-manager.js';
import { interpretVoice, interpretLocally } from './ai-client.js';
import { WakeVoice } from './wake-voice.js';
import { microphoneHelp, microphonePolicyBlocked, queryMicrophonePermission } from './microphone.js';
import { LocalRest, RestClient, remoteProblems } from './api-client.js';
import { SocketClient } from './ws-client.js';
import { CommandController, State } from './command-controller.js';
import { createUI } from './ui.js';

const ui = createUI();
const { el } = ui;
const simulation = localCatalog.map(item => ({ ...item, stop: item.code === 'SIM_DETENER' }));
let remoteMode = false;
let transport;
let socket;
let catalog = [];
let apiReady;
let wsReady;
let voiceToken = '';
let connections = new AbortController();
let job = new AbortController();
let session = 0;
let dispatch = 0;
let snapshot;
let shown;
let capturePending = false;
let wakeEnabled = false;
const wakePreferenceKey = 'excavadora-ia:ruki-auto';
let wakeRequested = false;
let microphonePermission;
try { wakeRequested = localStorage.getItem(wakePreferenceKey) === '1'; } catch { /* El navegador puede restringir el almacenamiento. */ }
let testOnly = false;
let expected;
let received = [];

function paint() { ui.setState(snapshot, { capturePending, remoteMode, testOnly, wakeEnabled }); }

const controller = new CommandController({
  notify(update) {
    const expired = snapshot?.proposal && !update.proposal && [State.READY, State.DISARMED].includes(update.state);
    snapshot = update;
    if (expired && shown?.valido) ui.showProposal(shown, testOnly ? simulation : catalog, 'Vencida o cancelada');
    paint();
  },
  transport: (...args) => transport.send(...args),
  catalog: () => catalog,
  ready: () => apiReady && wsReady,
});

const audio = new AudioManager({
  onFrame: ui.levels,
  onAutoFinish: () => void finishRecording(),
  onError: error => void fail(error),
});

const wake = new WakeVoice({
  onStatus(message, phase) {
    const enabled = wake.enabled;
    el['voice-stage'].dataset.wake = phase;
    if (el['wake-status'].textContent !== message) el['wake-status'].textContent = message;
    if (wakeEnabled !== enabled) {
      wakeEnabled = enabled;
      el['wake-switch'].setAttribute('aria-checked', String(enabled));
      el['wake-switch-label'].textContent = enabled ? 'Activa' : 'Activar';
      paint();
    }
  },
  onCommand: command => void handleWakeCommand(command),
  onError: showWakeError,
});

function logEvent(event) {
  const date = event.time && new Date(event.time);
  const parts = [event.type, event.vehicleId && 'vehículo ' + event.vehicleId, event.code,
    event.id && 'ID ' + event.id, date && !Number.isNaN(date.valueOf()) && 'hora ' + date.toLocaleTimeString('es-MX')].filter(Boolean);
  ui.log(parts.join(' · ') || 'Evento recibido.', 'WSS');
  received.push(event);
  if (received.length > 20) received.shift();
  correlateEvent();
}

function correlateEvent() {
  if (!expected) return;
  const byId = expected.id != null;
  const event = received.find(item => byId && item.id != null ? item.id === expected.id : item.code === expected.code);
  if (!event) return;
  if (event.code !== expected.code) {
    el['ws-result'].textContent = 'Discrepancia';
    ui.log('El ID coincide, pero el código difiere de REST.', 'ERROR');
  } else {
    el['ws-result'].textContent = remoteMode
      ? (byId && event.id === expected.id ? 'Recibido · ID ' + event.id : 'Recibido · coincide código')
      : 'Simulado · ' + (event.id ?? event.code);
  }
  expected = null;
}

function showError(message = '') {
  el['voice-error'].textContent = message;
  el['voice-error'].hidden = !message;
  const openTab = el['voice-open-tab'];
  if (openTab) {
    openTab.hidden = message !== microphoneHelp.blocked || window.top === window;
    if (!openTab.hidden) openTab.href = window.location.href;
  }
}

function showWakeError(message) {
  el['wake-status'].textContent = 'Escucha no disponible';
  if (el['voice-error'].textContent !== message) ui.log(message, 'ERROR');
  showError(message);
}

function cancelInput() {
  job.abort();
  job = new AbortController();
  audio.cancel();
  capturePending = false;
}

function resetTelemetry() {
  el['http-result'].textContent = '—';
  el['ws-result'].textContent = '—';
  el.latency.textContent = '—';
  expected = null;
  received = [];
}

function showProposal(proposal) {
  shown = proposal;
  ui.showProposal(proposal, testOnly ? simulation : catalog);
}

async function stop({ failure = false } = {}) {
  wake.clearActivation();
  cancelInput();
  if (!failure) showError();
  showProposal(null);
  const ticket = ++dispatch;
  resetTelemetry();
  ui.log('DETENER solicitado.', 'STOP');
  if (!transport || !catalog.some(item => item.stop) || (failure && !apiReady)) {
    controller.disarm(failure);
    ui.log('DETENER pendiente de un contrato REST disponible.', 'ERROR');
    return;
  }
  try {
    const result = await controller.stop({ failure });
    if (ticket === dispatch && result) accept(result, true);
  } catch (error) {
    if (ticket !== dispatch) return;
    el['http-result'].textContent = 'STOP sin confirmar';
    if (remoteMode) {
      apiReady = false;
      ui.status('api', 'Error de conexión', 'pink');
    }
    controller.disarm(true);
    ui.log('DETENER sin confirmar: ' + error.message, 'ERROR');
  }
}

async function fail(error, { attemptStop = remoteMode } = {}) {
  disableWake();
  ui.log(error.message, 'ERROR');
  showError(error.message);
  cancelInput();
  showProposal(null);
  if (attemptStop && apiReady) {
    await stop({ failure: true });
    return;
  }
  dispatch += 1;
  resetTelemetry();
  controller.disarm(true);
}

function accept(result, isStop = false) {
  const { status, latency, id, code } = result;
  el['http-result'].textContent = 'HTTP ' + status + (remoteMode ? '' : ' · simulado');
  el['ws-result'].textContent = 'Esperando evento…';
  el.latency.textContent = latency + ' ms';
  expected = { id, code };
  if (shown?.valido) ui.showProposal(shown, catalog, 'Aceptada por REST');
  ui.log((isStop ? 'DETENER' : code) + ' · HTTP ' + status + (remoteMode ? '' : ' simulado') +
    (id ? ' · ID ' + id : '') + ' · ' + latency + ' ms', 'REST');
  correlateEvent();
}

async function switchMode(mode, tokens = {}) {
  wake.stop();
  if (controller.hasMovement) await stop();
  cancelInput();
  showError();
  controller.disarm();
  session += 1;
  const current = session;
  dispatch += 1;
  socket?.close();
  transport?.close?.();
  connections.abort();
  connections = new AbortController();
  const signal = connections.signal;
  remoteMode = mode === 'remote';
  voiceToken = tokens.voice || '';
  testOnly = false;
  catalog = remoteMode ? [] : simulation;
  apiReady = !remoteMode;
  wsReady = !remoteMode;
  ui.mode(remoteMode);
  ui.examples(simulation);
  showProposal(null);
  resetTelemetry();
  paint();
  controller.refresh();
  ui.status('rds', 'Sin verificar', 'muted');

  if (!remoteMode) {
    transport = new LocalRest(logEvent);
    ui.status('ai', 'Intérprete local', 'purple');
    ui.status('api', 'Simulación', 'teal');
    ui.status('ws', 'Simulación', 'lime');
    ui.log('Modo local activo. El control inicia desarmado.');
    return;
  }

  transport = new RestClient(remote, tokens.api || '');
  ui.status('ai', 'Sin verificar', 'muted');
  ui.status('api', 'Consultando…', 'muted');
  ui.status('ws', 'Conectando…', 'muted');
  const socketLost = () => {
    ui.status('ws', 'Desconectado', 'pink');
    wsReady = false;
    if (snapshot.state !== State.ERROR) void fail(new Error('Se perdió la conexión WSS'));
  };
  socket = new SocketClient(remote, tokens.api || '', {
    onState(state) {
      if (session !== current) return;
      if (state === 'open') {
        wsReady = true;
        ui.status('ws', 'Conectado', 'lime');
        ui.log('Conexión WSS abierta para el vehículo virtual.', 'WSS');
        controller.refresh();
      } else {
        socketLost();
      }
    },
    onEvent: logEvent,
  });
  try { socket.connect(); } catch { socketLost(); }

  try {
    const entries = await transport.verify(signal);
    if (signal.aborted) return;
    catalog = entries;
    const health = await transport.diagnostic('apiHealth', signal);
    if (signal.aborted) return;
    if (health === false) throw new Error('El diagnóstico REST no confirmó disponibilidad');
    apiReady = true;
    ui.status('api', 'Verificada', 'teal');
    ui.log(catalog.length + ' códigos verificados para el vehículo virtual.', 'REST');
    controller.refresh();
  } catch (error) {
    if (signal.aborted) return;
    ui.status('api', 'Error de conexión', 'pink');
    await fail(error, { attemptStop: false });
    return;
  }
  try {
    const rds = await transport.diagnostic('rdsDiagnostic', signal);
    if (signal.aborted || rds === null) return;
    ui.status('rds', rds ? 'Disponible' : 'Error de diagnóstico', rds ? 'teal' : 'pink');
  } catch {
    if (!signal.aborted) ui.status('rds', 'Error de diagnóstico', 'pink');
  }
}

async function startRecording() {
  if (capturePending || !controller.begin(State.RECORDING)) return;
  cancelInput();
  showError();
  testOnly = false;
  showProposal(null);
  ui.levels(0, 0);
  capturePending = true;
  paint();
  const signal = job.signal;
  try {
    const started = await audio.start({ local: !remoteMode });
    if (signal.aborted) return;
    if (started) ui.log('Grabación iniciada. Límite de 8 segundos.', 'IA');
  } catch (error) {
    if (signal.aborted) return;
    el['text-mode'].open = true;
    await fail(error, { attemptStop: false });
  } finally {
    if (!signal.aborted) {
      capturePending = false;
      paint();
    }
  }
}

function propose(raw, entries) {
  const result = controller.propose(raw, entries);
  showProposal(result);
  ui.log(result.valido ? 'Propuesta: ' + result.codigo : 'La instrucción fue rechazada.', 'IA');
  return result;
}

async function requestVoiceProposal(input, signal) {
  const result = await interpretVoice({
    url: remote.voiceUrl, token: voiceToken, provider: el.provider.value, signal, ...input,
  });
  if (signal.aborted) return;
  propose(result, catalog);
  ui.status('ai', el.provider.selectedOptions[0].textContent + ' disponible', 'purple');
}

async function handleWakeCommand(command) {
  if (document.hidden) return;
  const localProposal = interpretLocally(command);
  if (localProposal.codigo === 'SIM_DETENER') {
    await stop();
    return;
  }
  if (controller.hasMovement || !controller.begin(State.INTERPRETING)) return;
  cancelInput();
  showError();
  testOnly = false;
  showProposal(null);
  ui.log('Ruki detectó una instrucción.', 'IA');
  const signal = job.signal;
  try {
    if (remoteMode) {
      await requestVoiceProposal({ transcript: command }, signal);
    } else if (propose(localProposal, catalog).valido) {
      await confirm({ handsFree: true });
    }
  } catch (error) {
    if (!signal.aborted) await handleVoiceError(error);
  }
}

async function handleVoiceError(error) {
  if (remoteMode) {
    ui.status('ai', error.message.includes('429') ? 'Cuota agotada' : 'Error de IA', 'pink');
  } else {
    el['text-mode'].open = true;
  }
  await fail(error);
}

async function finishRecording() {
  if (snapshot.state !== State.RECORDING || capturePending) return;
  const signal = job.signal;
  if (!controller.begin(State.INTERPRETING)) return;
  try {
    const recording = await audio.finish();
    if (signal.aborted) return;
    if (!remoteMode) {
      if (!recording.transcript) {
        el['text-mode'].open = true;
        throw new Error('Sin transcripción local. Usa texto de prueba o un navegador con reconocimiento local en español.');
      }
      propose(interpretLocally(recording.transcript), catalog);
      return;
    }
    await requestVoiceProposal({ recording }, signal);
  } catch (error) {
    if (!signal.aborted) await handleVoiceError(error);
  }
}

async function confirm({ handsFree = false } = {}) {
  if (testOnly || (handsFree ? remoteMode : el.confirm.disabled)) return;
  const ticket = ++dispatch;
  const isStop = catalog.find(item => item.code === snapshot.proposal?.codigo)?.stop === true;
  resetTelemetry();
  const message = handsFree ? 'Comando activado por Ruki.' : 'Comando confirmado por el usuario.';
  ui.log(isStop ? 'DETENER solicitado por la instrucción de voz.' : message, isStop ? 'STOP' : 'SISTEMA');
  try {
    const result = await controller.confirm({ handsFree });
    if (ticket === dispatch && result) accept(result, isStop);
  } catch (error) {
    if (ticket === dispatch) await fail(error);
  }
}

function invalidateInput() {
  cancelInput();
  controller.invalidate();
  showProposal(null);
}

function rememberWake(enabled) {
  wakeRequested = enabled;
  try {
    if (enabled) localStorage.setItem(wakePreferenceKey, '1');
    else localStorage.removeItem(wakePreferenceKey);
  } catch { /* La elección sigue disponible mientras el panel esté abierto. */ }
}

function disableWake() {
  rememberWake(false);
  wake.stop();
}

function restoreWake() {
  if (!wakeRequested || wake.enabled || microphonePermission?.state !== 'granted' ||
      document.hidden || el['wake-switch'].disabled) return;
  showError();
  void wake.start();
}

async function watchMicrophonePermission() {
  if (microphonePolicyBlocked()) {
    showWakeError(microphoneHelp.blocked);
    return;
  }
  microphonePermission = await queryMicrophonePermission();
  if (!microphonePermission) return;
  const update = event => {
    if (microphonePermission.state === 'granted') {
      restoreWake();
      return;
    }
    const denied = microphonePermission.state === 'denied';
    if ((denied || event) && wake.enabled) {
      wake.stop();
      if (snapshot.state === State.INTERPRETING) invalidateInput();
    }
    if (denied) showWakeError(microphoneHelp.denied);
  };
  microphonePermission.addEventListener('change', update);
  update();
}

function toggleWake() {
  if (wake.enabled) {
    disableWake();
    if (snapshot.state === State.INTERPRETING) invalidateInput();
    return;
  }
  rememberWake(true);
  if (microphonePolicyBlocked()) {
    showWakeError(microphoneHelp.blocked);
  } else if (microphonePermission?.state === 'denied') {
    showWakeError(microphoneHelp.denied);
  } else {
    showError();
    void wake.start();
  }
}

el.record.addEventListener('click', startRecording);
el.mic.addEventListener('click', () => {
  if (snapshot.state === State.RECORDING) void finishRecording();
  else toggleWake();
});
el.finish.addEventListener('click', finishRecording);
el.confirm.addEventListener('click', () => void confirm());
el.stop.addEventListener('click', () => {
  disableWake();
  void stop();
});
el['wake-switch'].addEventListener('click', toggleWake);
el.cancel.addEventListener('click', () => {
  invalidateInput();
  ui.log('Entrada cancelada.');
});
el.arm.addEventListener('click', () => {
  if (snapshot.armed && controller.hasMovement) {
    void stop();
  } else if (!controller.arm(!snapshot.armed)) {
    ui.log('Verifica REST y WSS antes de habilitar el control.', 'ERROR');
  } else {
    if (!snapshot.armed) showProposal(null);
    ui.log(snapshot.armed ? 'Control habilitado. Confirma cada propuesta.' : 'Control desarmado.');
  }
});
el.provider.addEventListener('change', () => {
  if (snapshot.proposal) invalidateInput();
  if (remoteMode) ui.status('ai', 'Sin verificar', 'muted');
  ui.log(el.provider.selectedOptions[0].textContent + ' seleccionado para el servicio auxiliar.', 'IA');
});
el['text-form'].addEventListener('submit', event => {
  event.preventDefault();
  if ([State.RECORDING, State.INTERPRETING].includes(snapshot.state) || !controller.begin(State.INTERPRETING)) return;
  testOnly = remoteMode;
  showError();
  const phrase = el['test-phrase'].value.trim();
  if (phrase) propose(interpretLocally(phrase), simulation);
  else controller.invalidate();
});
el['clear-log'].addEventListener('click', () => el.log.replaceChildren());
el['open-settings'].addEventListener('click', () => {
  el['settings-form'].elements.mode.value = remoteMode ? 'remote' : 'local';
  el['remote-config'].hidden = !remoteMode;
  el['settings-status'].textContent = remoteProblems(remote);
  el.settings.showModal();
});
el['close-settings'].addEventListener('click', () => el.settings.close());
el['settings-form'].addEventListener('change', event => {
  if (event.target.name !== 'mode') return;
  el['remote-config'].hidden = event.target.value !== 'remote';
  el['settings-status'].textContent = remoteProblems(remote);
});
el['settings-form'].addEventListener('submit', event => {
  event.preventDefault();
  const mode = new FormData(event.currentTarget).get('mode');
  const problem = mode === 'remote' && (remoteProblems(remote) || (!el['voice-token'].value.trim() && 'Ingresa el token del servicio de voz.'));
  if (problem) {
    el['settings-status'].textContent = problem;
    return;
  }
  el.settings.close();
  rememberWake(false);
  void switchMode(mode, { voice: el['voice-token'].value.trim(), api: el['api-token'].value.trim() });
  el['voice-token'].value = '';
  el['api-token'].value = '';
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.repeat) return;
  event.preventDefault();
  if (el.settings.open) el.settings.close();
  disableWake();
  void stop();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    restoreWake();
    return;
  }
  wake.stop();
  if (controller.hasMovement) void stop();
  else {
    cancelInput();
    controller.disarm();
    showProposal(null);
  }
});
document.querySelector('nav').addEventListener('click', event => {
  const link = event.target.closest('a');
  if (!link) return;
  for (const item of document.querySelectorAll('nav a')) {
    item.classList.toggle('current', item === link);
    if (item === link) item.setAttribute('aria-current', 'location');
    else item.removeAttribute('aria-current');
  }
});
void switchMode('local').then(watchMicrophonePermission);
