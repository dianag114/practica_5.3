import { limits } from './config.js';
import { validateProposal } from './ai-client.js';

export const State = Object.freeze({
  DISARMED: 'DESARMADO', READY: 'LISTO', RECORDING: 'GRABANDO', INTERPRETING: 'INTERPRETANDO',
  PROPOSAL: 'PROPUESTA', CONFIRMED: 'CONFIRMADO', ERROR: 'ERROR',
});

export class CommandController {
  #notify;
  #transport;
  #catalog;
  #ready;
  #armed = false;
  #state = State.DISARMED;
  #proposal = null;
  #expires;
  #pulse;
  #pending;
  #movement = false;
  #stopping = null;

  constructor({ notify, transport, catalog, ready }) {
    this.#notify = notify;
    this.#transport = transport;
    this.#catalog = catalog;
    this.#ready = ready;
    this.#emit();
  }

  #emit() {
    this.#notify({
      state: this.#state, armed: this.#armed, proposal: this.#proposal,
      confirmable: this.#armed && this.#ready() && Boolean(this.#proposal) && !this.#movement && !this.#pending,
    });
  }

  refresh() { this.#emit(); }

  arm(enabled) {
    if (enabled && (!this.#ready() || this.#pending)) return false;
    this.#armed = enabled;
    if (!enabled) {
      this.disarm();
    } else {
      if (this.#state === State.DISARMED || this.#state === State.ERROR) this.#state = State.READY;
      this.#emit();
    }
    return true;
  }

  begin(state) {
    if (this.#movement || this.#pending || this.#stopping) return false;
    this.#clearProposal();
    this.#state = state;
    this.#emit();
    return true;
  }

  propose(raw, catalog = this.#catalog()) {
    const proposal = validateProposal(raw, catalog);
    if (!proposal.valido) {
      this.invalidate();
      return proposal;
    }
    this.#proposal = proposal;
    this.#state = State.PROPOSAL;
    this.#expires = setTimeout(() => this.invalidate(), limits.proposalMs);
    this.#emit();
    return proposal;
  }

  #clearProposal() {
    clearTimeout(this.#expires);
    this.#proposal = null;
  }

  invalidate() {
    this.#clearProposal();
    this.#state = this.#armed ? State.READY : State.DISARMED;
    this.#emit();
  }

  disarm(error = false) {
    this.#armed = false;
    this.#clearProposal();
    clearTimeout(this.#pulse);
    this.#movement = false;
    this.#pending?.abort();
    this.#pending = null;
    this.#state = error ? State.ERROR : State.DISARMED;
    this.#emit();
  }

  get hasMovement() { return this.#movement; }

  async confirm({ handsFree = false } = {}) {
    if ((!this.#armed && !handsFree) || !this.#ready() || !this.#proposal || this.#pending || this.#movement) return null;
    const proposal = this.#proposal;
    if (this.#catalog().some(item => item.code === proposal.codigo && item.stop)) {
      return this.stop();
    }
    const pending = new AbortController();
    this.#pending = pending;
    this.#movement = true;
    this.#clearProposal();
    this.#state = State.CONFIRMED;
    this.#emit();
    try {
      const result = await this.#transport(proposal, { signal: pending.signal, stop: false });
      if (this.#pending !== pending) return null;
      this.#pulse = setTimeout(() => {
        this.#movement = false;
        this.#state = this.#armed ? State.READY : State.DISARMED;
        this.#emit();
      }, proposal.duracion_ms);
      return { ...result, code: proposal.codigo };
    } catch (error) {
      if (pending.signal.aborted) return null;
      throw error;
    } finally {
      if (this.#pending === pending) {
        this.#pending = null;
        this.#emit();
      }
    }
  }

  async stop({ failure = false } = {}) {
    if (this.#stopping) return this.#stopping;
    this.disarm(failure);
    const stop = this.#catalog().find(item => item.stop);
    if (!stop) return null;
    const pending = new AbortController();
    this.#pending = pending;
    this.#stopping = this.#transport(
      { codigo: stop.code, duracion_ms: 0 },
      { signal: pending.signal, stop: true },
    ).then(result => this.#pending === pending ? { ...result, code: stop.code } : null);
    try {
      return await this.#stopping;
    } finally {
      this.#stopping = null;
      if (this.#pending === pending) this.#pending = null;
      this.#emit();
    }
  }
}
