const id = name => document.getElementById(name);
const pick = names => Object.fromEntries(names.split(' ').map(name => [name, id(name)]));
const clock = new Intl.DateTimeFormat('es-MX', { timeStyle: 'medium', hourCycle: 'h23' });

export function createUI() {
  const el = pick('record mic finish cancel confirm arm stop provider timer voice-stage voice-caption text-mode text-form test-phrase phrases arm-label control-message transcript proposal-display proposal-tag proposal-details proposal-json status-ai status-api status-ws status-rds http-result ws-result latency mode-badge privacy-note wake-switch wake-switch-label wake-status voice-error voice-open-tab log clear-log settings settings-form remote-config settings-status open-settings close-settings voice-token api-token signal-left signal-right');
  window.lucide?.createIcons({ attrs: { 'aria-hidden': 'true' } });

  const heights = [5, 8, 11, 7, 17, 26, 38, 30, 19, 24, 11, 8, 12, 6, 9, 5];
  for (const side of ['signal-left', 'signal-right']) {
    const bars = side === 'signal-left' ? heights : [...heights].reverse();
    for (const height of bars) {
      const bar = document.createElement('span');
      bar.style.setProperty('--height', height);
      el[side].append(bar);
    }
  }

  function setState(snapshot, { capturePending = false, remoteMode = false, testOnly = false, wakeEnabled = false } = {}) {
    const { state, armed, proposal, confirmable } = snapshot;
    const recording = state === 'GRABANDO';
    const interpreting = state === 'INTERPRETANDO';
    const busy = recording || interpreting || state === 'CONFIRMADO';
    el.record.disabled = busy || wakeEnabled;
    el.mic.disabled = capturePending || (!wakeEnabled && (interpreting || state === 'CONFIRMADO'));
    el.mic.setAttribute('aria-label', recording ? 'Finalizar grabación' : 'Escucha manos libres con Ruki');
    if (recording) el.mic.removeAttribute('aria-pressed');
    else el.mic.setAttribute('aria-pressed', String(wakeEnabled));
    el.finish.disabled = !recording || capturePending;
    el['wake-switch'].disabled = !wakeEnabled && busy;
    el.cancel.disabled = !(recording || interpreting || proposal);
    el.provider.disabled = recording || interpreting;
    el.confirm.disabled = !confirmable || testOnly;
    el.arm.setAttribute('aria-checked', String(armed));
    el['arm-label'].textContent = armed ? 'Armado' : 'Desarmado';
    el['voice-stage'].classList.toggle('recording', recording && !capturePending);
    if (!recording) el['voice-stage'].style.removeProperty('--amplitude');
    const readyCaption = wakeEnabled ? 'Escucha de Ruki activa' : 'Lista para grabar';
    el['voice-caption'].textContent = {
      DESARMADO: readyCaption, LISTO: readyCaption, GRABANDO: capturePending ? 'Esperando micrófono…' : 'Grabando…',
      INTERPRETANDO: 'Interpretando…', PROPUESTA: 'Instrucción interpretada', CONFIRMADO: 'Comando confirmado', ERROR: 'Sesión desarmada',
    }[state];
    el['control-message'].lastChild.textContent = testOnly && remoteMode ? ' Texto de prueba local.' :
      !remoteMode && wakeEnabled ? ' Ruki ejecuta por voz en el simulador.' :
        armed ? (proposal ? ' Confirma en un máximo de 20 s.' : ' Control habilitado.') : ' Activa el control para confirmar.';
  }

  function showProposal(proposal, catalog, label) {
    el.transcript.textContent = proposal?.transcripcion || 'La instrucción reconocida aparecerá aquí.';
    el.transcript.classList.toggle('placeholder-copy', !proposal?.transcripcion);
    el['proposal-tag'].className = 'small-tag';
    el['proposal-tag'].classList.toggle('valid', Boolean(proposal?.valido));
    el['proposal-tag'].classList.toggle('rejected', proposal?.valido === false);
    el['proposal-tag'].textContent = label || (proposal?.valido ? 'Por confirmar' : proposal ? 'Rechazada' : 'Sin propuesta');
    const command = catalog.find(item => item.code === proposal?.codigo);
    el['proposal-display'].textContent = proposal?.valido
      ? [command?.label, proposal.codigo, proposal.duracion_ms + ' ms'].filter(Boolean).join(' · ')
      : proposal ? 'Di una sola instrucción clara del catálogo.' : 'Esperando una instrucción.';
    el['proposal-display'].classList.toggle('placeholder-copy', !proposal);
    el['proposal-details'].hidden = !proposal;
    el['proposal-json'].textContent = proposal ? JSON.stringify(proposal, null, 2) : '';
    if (!proposal) el['proposal-details'].open = false;
  }

  function log(text, type = 'SISTEMA') {
    const row = document.createElement('li');
    const time = document.createElement('time');
    const now = new Date();
    time.dateTime = now.toISOString();
    time.textContent = clock.format(now);
    const category = document.createElement('span');
    const colors = { SISTEMA: 'purple-text', IA: 'purple-text', REST: 'teal-text', WSS: 'lime-text', STOP: 'pink-text', ERROR: 'pink-text' };
    category.className = 'log-kind ' + colors[type];
    category.textContent = type;
    const message = document.createElement('span');
    message.textContent = text;
    row.append(time, category, message);
    el.log.prepend(row);
    while (el.log.children.length > 50) el.log.lastChild.remove();
  }

  function status(name, text, color) {
    const node = el['status-' + name];
    node.className = 'service-state ' + color + '-text';
    node.textContent = text;
  }

  function levels(volume, elapsed) {
    el['voice-stage'].style.setProperty('--amplitude', String(.29 + volume * 1.14));
    el.timer.textContent = '00:' + String(Math.min(8, Math.floor(elapsed / 1000))).padStart(2, '0') + ' / 00:08';
  }

  function mode(isRemote) {
    el['mode-badge'].lastChild.textContent = isRemote ? ' Modo AWS · virtual' : ' Modo local';
    el['privacy-note'].lastChild.textContent = isRemote
      ? ' El proveedor de IA recibe el audio manual o la orden reconocida por Ruki. El navegador puede usar su servicio de voz.'
      : ' El panel recuerda tu elección de escucha. El navegador puede usar su servicio de reconocimiento de voz.';
  }

  function examples(catalog) {
    el.phrases.replaceChildren();
    for (const { example } of catalog.slice(0, 6)) {
      if (!example) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = example;
      button.addEventListener('click', () => {
        el['test-phrase'].value = example;
        el['test-phrase'].focus();
      });
      el.phrases.append(button);
    }
  }

  return { el, setState, showProposal, log, status, levels, mode, examples };
}
