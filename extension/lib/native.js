// Talks to the helper program. One port is shared by everything and opened on
// demand. While it is open the browser keeps the service worker alive; closing
// it ends the helper process, so it must stay open while downloads run.

export const HOST_NAME = "com.ytdlp_companion.host";
export const PROTOCOL = 2;

export class HostError extends Error {
  /** @param {"missing"|"failed"} kind missing: the helper could not be reached */
  constructor(message, kind = "failed") {
    super(message);
    this.kind = kind;
  }
}

export class NativeClient {
  #port = null;
  #pending = new Map();
  #nextId = 1;
  #connect;
  #onJob;
  #onDisconnect;

  constructor({ connect, onJob, onDisconnect }) {
    this.#connect = connect;
    this.#onJob = onJob;
    this.#onDisconnect = onDisconnect;
  }

  get connected() {
    return this.#port !== null;
  }

  get busy() {
    return this.#pending.size > 0;
  }

  /** Sends a message that is answered by job updates, or not at all. */
  post(message) {
    this.#open().postMessage(message);
  }

  /** Sends a message that gets exactly one reply. */
  request(message, timeoutMs = 60_000) {
    return new Promise((resolve, reject) => {
      const requestId = this.#nextId++;
      const timer = setTimeout(() => {
        this.#pending.delete(requestId);
        reject(new HostError("The helper did not answer in time."));
      }, timeoutMs);
      this.#pending.set(requestId, { resolve, reject, timer });
      try {
        this.post({ ...message, requestId });
      } catch (error) {
        this.#settle(requestId, (p) => p.reject(new HostError(error.message, "missing")));
      }
    });
  }

  close() {
    // onDisconnect does not fire on the side that disconnects.
    this.#port?.disconnect();
    this.#port = null;
  }

  #open() {
    if (this.#port) return this.#port;
    const port = this.#connect(HOST_NAME);
    this.#port = port;
    port.onMessage.addListener((message) => this.#receive(message));
    port.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message ?? "The helper stopped.";
      if (this.#port !== port) return;
      this.#port = null;
      for (const id of [...this.#pending.keys()]) {
        this.#settle(id, (p) => p.reject(new HostError(reason, "missing")));
      }
      this.#onDisconnect(reason);
    });
    return port;
  }

  #receive(message) {
    if (message.type === "job") {
      this.#onJob(message);
    } else if (message.type === "reply") {
      this.#settle(message.requestId, (p) =>
        message.error ? p.reject(new HostError(message.error)) : p.resolve(message.result),
      );
    }
  }

  #settle(requestId, action) {
    const pending = this.#pending.get(requestId);
    if (!pending) return;
    this.#pending.delete(requestId);
    clearTimeout(pending.timer);
    action(pending);
  }
}
