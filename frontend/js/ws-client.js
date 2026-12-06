export class SocketClient {
  #config;
  #token;
  #onState;
  #onEvent;
  #socket;
  #timer;
  #openingTimer;
  #attempts = 0;
  #closed = false;

  constructor(config, token, { onState, onEvent }) {
    this.#config = config;
    this.#token = token;
    this.#onState = onState;
    this.#onEvent = onEvent;
  }

  connect() {
    const info = this.#config.bridge.socket({
      url: this.#config.wsUrl, token: this.#token, vehicleId: this.#config.vehicleId,
    });
    const url = new URL(info.url);
    if (url.protocol !== 'wss:' || url.origin !== new URL(this.#config.wsUrl).origin) {
      throw new Error('Origen WSS inválido');
    }
    const socket = new WebSocket(url, info.protocols);
    this.#socket = socket;
    this.#openingTimer = setTimeout(() => socket.close(), 5500);
    socket.onopen = () => {
      clearTimeout(this.#openingTimer);
      this.#onState('open');
    };
    socket.onmessage = ({ data }) => {
      if (this.#closed || this.#socket !== socket) return;
      try {
        const event = this.#config.bridge.readEvent(data);
        if (event && String(event.vehicleId) === String(this.#config.vehicleId)) {
          this.#onEvent({ ...event, id: event.id == null ? null : String(event.id) });
        }
      } catch {
        this.#onState('invalid');
        socket.close();
      }
    };
    socket.onerror = () => {
      if (!this.#closed) this.#onState('error');
    };
    socket.onclose = () => {
      clearTimeout(this.#openingTimer);
      if (this.#closed) return;
      this.#onState('closed');
      if (this.#attempts >= 3) return;
      this.#timer = setTimeout(() => {
        this.#attempts += 1;
        try { this.connect(); } catch { this.#onState('error'); }
      }, 1000 * (2 ** this.#attempts));
    };
  }

  close() {
    this.#closed = true;
    clearTimeout(this.#timer);
    clearTimeout(this.#openingTimer);
    this.#socket?.close();
  }
}
