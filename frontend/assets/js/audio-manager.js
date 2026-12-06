import { allowedAudioTypes, limits } from './config.js';
import { microphoneHelp, microphonePolicyBlocked } from './microphone.js';

export class AudioManager {
  #session = null;
  #onFrame;
  #onAutoFinish;
  #onError;

  constructor({ onFrame, onAutoFinish, onError }) {
    this.#onFrame = onFrame;
    this.#onAutoFinish = onAutoFinish;
    this.#onError = onError;
  }

  async start({ local }) {
    if (this.#session) return;
    if (microphonePolicyBlocked()) throw new Error(microphoneHelp.blocked);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new Error('Micrófono no disponible en este navegador. Usa texto de prueba.');
    }
    const mimeType = allowedAudioTypes.find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) throw new Error('Formato de audio no compatible. Usa texto de prueba.');
    const session = { chunks: [], size: 0, transcript: '', peak: 0 };
    this.#session = session;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (this.#session !== session) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      session.stream = stream;
      session.recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 48000 });
      session.recorder.ondataavailable = ({ data }) => {
        if (data.size === 0 || this.#session !== session) return;
        session.size += data.size;
        if (session.size > limits.audioBytes) {
          this.cancel();
          this.#onError(new Error('El audio supera 2 MB'));
          return;
        }
        session.chunks.push(data);
      };
      session.recorder.onerror = () => this.#onError(new Error('No se pudo grabar el audio'));
      session.recorder.onstop = () => {
        if (this.#session !== session) return;
        const blob = new Blob(session.chunks, { type: session.recorder.mimeType });
        this.#session = null;
        this.#release(session);
        if (!blob.size || (session.analyser && session.peak < .012)) {
          session.reject?.(new Error('No se detectó voz. Intenta otra vez o usa texto de prueba.'));
          return;
        }
        session.resolve?.({ blob, transcript: session.transcript });
      };
      this.#observe(session);
      if (local) await this.#recognize(session);
      if (this.#session !== session) return;
      session.recorder.start(200);
      session.started = performance.now();
      session.timer = setTimeout(this.#onAutoFinish, limits.audioMs - 80);
      return true;
    } catch (error) {
      if (this.#session !== session) return;
      this.cancel();
      const accessErrors = {
        NotAllowedError: microphoneHelp.denied,
        NotFoundError: microphoneHelp.missing,
        NotReadableError: microphoneHelp.unavailable,
      };
      if (accessErrors[error.name]) throw new Error(accessErrors[error.name]);
      throw error;
    }
  }

  async #recognize(session) {
    const Speech = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
    if (!Speech?.available) return;
    try {
      const recognition = new Speech();
      if (!('processLocally' in recognition)) return;
      const available = await Promise.race([
        Speech.available({ langs: ['es-MX'], processLocally: true }),
        new Promise(resolve => setTimeout(() => resolve('unavailable'), 750)),
      ]);
      if (this.#session !== session || available !== 'available') return;
      recognition.lang = 'es-MX';
      recognition.processLocally = true;
      recognition.continuous = true;
      recognition.onresult = event => {
        session.transcript = Array.from(event.results)
          .filter(result => result.isFinal).map(result => result[0].transcript).join(' ');
      };
      recognition.onerror = () => { session.transcript = ''; };
      session.recognition = recognition;
      session.recognitionDone = new Promise(resolve => { recognition.onend = resolve; });
      recognition.start(session.stream.getAudioTracks()[0]);
    } catch {
      session.recognition = null;
    }
  }

  #observe(session) {
    const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioContext) return;
    try {
      session.context = new AudioContext();
      session.analyser = session.context.createAnalyser();
      session.analyser.fftSize = 256;
      session.context.createMediaStreamSource(session.stream).connect(session.analyser);
      const samples = new Float32Array(session.analyser.fftSize);
      const frame = () => {
        if (this.#session !== session) return;
        session.analyser.getFloatTimeDomainData(samples);
        const volume = Math.sqrt(samples.reduce((sum, value) => sum + value ** 2, 0) / samples.length);
        session.peak = Math.max(session.peak, volume);
        this.#onFrame(Math.min(volume * 9, 1), session.started ? performance.now() - session.started : 0);
        session.frame = requestAnimationFrame(frame);
      };
      frame();
    } catch {
      session.analyser = null;
    }
  }

  async finish() {
    const session = this.#session;
    if (session?.recorder?.state !== 'recording') throw new Error('No hay una grabación activa');
    clearTimeout(session.timer);
    session.recorder.pause();
    if (session.recognition) {
      try { session.recognition.stop(); } catch { /* El reconocedor pudo finalizar. */ }
      await Promise.race([session.recognitionDone, new Promise(resolve => setTimeout(resolve, 500))]);
    }
    if (this.#session !== session) throw new DOMException('Grabación cancelada', 'AbortError');
    return new Promise((resolve, reject) => {
      session.resolve = resolve;
      session.reject = reject;
      session.recorder.stop();
    });
  }

  cancel() {
    const session = this.#session;
    if (!session) return;
    this.#session = null;
    if (session.recorder && session.recorder.state !== 'inactive') session.recorder.stop();
    this.#release(session);
    session.reject?.(new DOMException('Grabación cancelada', 'AbortError'));
  }

  #release(session) {
    clearTimeout(session.timer);
    cancelAnimationFrame(session.frame);
    if (session.recognition) {
      try { session.recognition.abort(); } catch { /* Puede haber terminado. */ }
    }
    session.stream?.getTracks().forEach(track => track.stop());
    session.context?.close().catch(() => {});
  }
}
