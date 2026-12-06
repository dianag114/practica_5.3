import { microphoneHelp, microphonePolicyBlocked } from './microphone.js';

const wakeWord = /^(?:(?:oye|hola|ok|okay)[\s,¡!¿?:–—-]+)?(?:ruki|ruqui|ruky|rookie)(?=$|[\s,.¡!¿?:;–—-])[\s,.¡!¿?:;–—-]*/iu;
const commandWindow = 7000;

function spokenPhrase(text) {
  return text.trim().replace(/^[¡¿"“‘]+/, '');
}

export class WakePhrase {
  #until = 0;

  get awaiting() { return this.#until > Date.now(); }

  reset() { this.#until = 0; }

  consume(raw, now = Date.now()) {
    const phrase = spokenPhrase(raw);
    const match = phrase.match(wakeWord);
    if (match) {
      const command = phrase.slice(match[0].length).trim();
      this.#until = command ? 0 : now + commandWindow;
      return command ? { command } : { waiting: true };
    }
    if (this.#until > now && phrase) {
      this.reset();
      return { command: phrase };
    }
    return null;
  }
}

async function localModel(Speech) {
  if (typeof Speech.available !== 'function' || !('processLocally' in new Speech())) return '';
  const locales = ['es-MX', 'es-ES', 'es-US'];
  const results = await Promise.race([
    Promise.allSettled(locales.map(lang => Speech.available({ langs: [lang], processLocally: true }))),
    new Promise(resolve => setTimeout(() => resolve([]), 650)),
  ]);
  return locales[results.findIndex(result => result.status === 'fulfilled' && result.value === 'available')] || '';
}

export class WakeVoice {
  #session = null;
  #phrase = new WakePhrase();
  #onStatus;
  #onCommand;
  #onError;

  constructor({ onStatus, onCommand, onError }) {
    this.#onStatus = onStatus;
    this.#onCommand = onCommand;
    this.#onError = onError;
  }

  get enabled() { return Boolean(this.#session); }

  async start() {
    if (this.enabled) return;
    if (microphonePolicyBlocked()) {
      this.#onError(microphoneHelp.blocked);
      return;
    }
    const Speech = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
    if (!Speech) {
      this.#onError('Este navegador no ofrece reconocimiento continuo. Puedes probar con texto.');
      return;
    }
    const session = { Speech, errors: 0, local: '', recognition: null };
    this.#session = session;
    this.#onStatus('Activando micrófono…', 'starting');
    try {
      session.local = await localModel(Speech);
    } catch {
      session.local = '';
    }
    if (this.#session === session) this.#listen(session);
  }

  #listen(session) {
    const recognition = new session.Speech();
    session.recognition = recognition;
    recognition.lang = session.local || 'es-MX';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    if (session.local) recognition.processLocally = true;

    const current = () => this.#session === session && session.recognition === recognition;
    recognition.onstart = () => {
      if (current()) this.#showListening();
    };
    recognition.onresult = event => {
      if (!current()) return;
      session.errors = 0;
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const transcript = result[0].transcript;
        if (!result.isFinal) {
          this.#showListening(wakeWord.test(spokenPhrase(transcript)));
          continue;
        }
        const action = this.#phrase.consume(transcript);
        this.#showListening();
        if (!action) continue;
        clearTimeout(session.activationTimer);
        if (action.waiting) {
          session.activationTimer = setTimeout(() => this.clearActivation(), commandWindow);
        } else {
          this.#onCommand(action.command);
        }
      }
    };
    recognition.onerror = ({ error }) => {
      if (!current() || ['no-speech', 'aborted'].includes(error)) return;
      session.errors += 1;
      if (error === 'network' && session.errors < 3) return;
      this.stop();
      const messages = {
        'not-allowed': microphoneHelp.denied,
        'service-not-allowed': 'El navegador bloqueó el reconocimiento de voz.',
        'audio-capture': microphoneHelp.missing,
        network: 'El servicio de voz del navegador no está disponible.',
      };
      this.#onError(messages[error] || 'Se interrumpió la escucha. Puedes volver a activar «Ruki».');
    };
    recognition.onend = () => {
      if (!current()) return;
      session.timer = setTimeout(() => {
        if (current()) this.#listen(session);
      }, 280 * (session.errors + 1));
    };

    try {
      recognition.start();
    } catch {
      this.stop();
      this.#onError('No se pudo iniciar la escucha. Revisa los permisos del micrófono.');
    }
  }

  #showListening(detecting = false) {
    if (this.#phrase.awaiting) {
      this.#onStatus('Ruki te escucha. Di un movimiento.', 'awaiting');
    } else if (detecting) {
      this.#onStatus('Detectando «Ruki»…', 'detecting');
    } else {
      this.#onStatus('Escuchando · di «Ruki»', 'listening');
    }
  }

  clearActivation() {
    this.#phrase.reset();
    if (this.#session) {
      clearTimeout(this.#session.activationTimer);
      this.#showListening();
    }
  }

  stop() {
    const session = this.#session;
    if (!session) return;
    this.#session = null;
    this.#phrase.reset();
    clearTimeout(session.timer);
    clearTimeout(session.activationTimer);
    try { session.recognition?.abort(); } catch { /* El reconocedor ya terminó. */ }
    this.#onStatus('Escucha apagada', 'off');
  }
}
