import { limits } from './config.js';

export function remoteProblems(config) {
  const secure = (value, protocol) => {
    try { return new URL(value).protocol === protocol; } catch { return false; }
  };
  if (!secure(config.voiceUrl, 'https:') || !secure(config.apiBase, 'https:') ||
      !secure(config.wsUrl, 'wss:') || !config.vehicleId || !config.bridge) {
    return 'Faltan las URL HTTPS/WSS, el vehículo o el contrato real en config.js.';
  }
  const functions = ['catalog', 'readCatalog', 'vehicle', 'readVehicle', 'command', 'readReceipt', 'socket', 'readEvent'];
  if (functions.some(name => typeof config.bridge[name] !== 'function')) {
    return 'El adaptador debe definir catálogo, vehículo, órdenes y eventos WSS.';
  }
  return '';
}

export class RestClient {
  #base;
  #bridge;
  #vehicleId;
  #token;

  constructor(config, token) {
    this.#base = new URL(config.apiBase);
    this.#bridge = config.bridge;
    this.#vehicleId = config.vehicleId;
    this.#token = token;
  }

  async #request(spec, options = {}) {
    const method = spec.method.toUpperCase();
    if (options.write ? !['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) : method !== 'GET') {
      throw new Error('Método REST incompatible con la operación');
    }
    const url = new URL(spec.path, this.#base);
    if (url.origin !== this.#base.origin || url.protocol !== 'https:') throw new Error('Origen REST inválido');
    const headers = new Headers(spec.headers);
    if (spec.body !== undefined) headers.set('Content-Type', 'application/json');
    const timeout = AbortSignal.timeout(limits.restTimeoutMs);
    const started = performance.now();
    let response;
    try {
      response = await fetch(url, {
        method, headers, body: JSON.stringify(spec.body), credentials: spec.credentials ?? 'same-origin',
        redirect: 'error', cache: 'no-store',
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      });
      if (!response.ok) throw new Error('REST respondió HTTP ' + response.status);
      const body = response.status === 204 ? null : await response.json();
      return { body, status: response.status, latency: Math.round(performance.now() - started) };
    } catch (error) {
      if (timeout.aborted) throw new Error('Tiempo de espera REST agotado');
      if (error instanceof SyntaxError) throw new Error('REST devolvió JSON inválido');
      throw error;
    }
  }

  async verify(signal) {
    const context = { vehicleId: this.#vehicleId, token: this.#token };
    const [catalog, vehicle] = await Promise.all([
      this.#request(this.#bridge.catalog(context), { signal }),
      this.#request(this.#bridge.vehicle(context), { signal }),
    ]);
    if (!this.#bridge.readVehicle(vehicle.body, context)) throw new Error('Vehículo de prueba sin verificar');
    const entries = this.#bridge.readCatalog(catalog.body);
    if (!Array.isArray(entries) || !entries.length ||
        entries.some(item => !item || typeof item.code !== 'string' || !item.code.trim() ||
          typeof item.label !== 'string' || !item.label.trim()) ||
        new Set(entries.map(item => item.code)).size !== entries.length ||
        entries.filter(item => item.stop === true).length !== 1) {
      throw new Error('Catálogo inválido o DETENER sin identificar');
    }
    return entries;
  }

  async diagnostic(name, signal) {
    const request = this.#bridge[name];
    if (typeof request !== 'function') return null;
    const result = await this.#request(request({ vehicleId: this.#vehicleId, token: this.#token }), { signal });
    return this.#bridge['read' + name[0].toUpperCase() + name.slice(1)]?.(result.body) === true;
  }

  async send(proposal, { signal, stop }) {
    const context = { vehicleId: this.#vehicleId, token: this.#token, proposal, stop };
    const result = await this.#request(this.#bridge.command(context), { write: true, signal });
    const receipt = this.#bridge.readReceipt(result.body, context);
    if (!receipt || typeof receipt !== 'object') throw new Error('Respuesta REST fuera del contrato');
    return { ...result, id: receipt.id == null ? null : String(receipt.id) };
  }
}

export class LocalRest {
  #onEvent;
  #sequence = 0;
  #timers = new Set();
  #vehicleId = 'LOCAL';

  constructor(onEvent) { this.#onEvent = onEvent; }

  async send(proposal, { signal }) {
    const started = performance.now();
    signal.throwIfAborted();
    await new Promise((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', abort);
        resolve();
      }, 96);
      signal.addEventListener('abort', abort, { once: true });
    });
    signal.throwIfAborted();
    const id = 'SIM-' + (++this.#sequence);
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      this.#onEvent({ id, code: proposal.codigo, vehicleId: this.#vehicleId, type: 'comando_simulado', time: new Date().toISOString() });
    }, 125);
    this.#timers.add(timer);
    return { id, status: 200, latency: Math.round(performance.now() - started) };
  }

  close() {
    this.#timers.forEach(clearTimeout);
    this.#timers.clear();
  }
}
