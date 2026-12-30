import assert from "node:assert/strict";
import { test } from "node:test";
import { NativeClient } from "../extension/lib/native.js";

globalThis.chrome = { runtime: {} };

function event() {
  const listeners = [];
  return { addListener: (fn) => listeners.push(fn), emit: (...args) => listeners.forEach((fn) => fn(...args)) };
}

function setup() {
  const ports = [];
  const seen = { jobs: [], disconnects: [] };
  const client = new NativeClient({
    connect: () => {
      const port = {
        sent: [],
        onMessage: event(),
        onDisconnect: event(),
        postMessage: (m) => port.sent.push(m),
        disconnect: () => {},
      };
      ports.push(port);
      return port;
    },
    onJob: (m) => seen.jobs.push(m),
    onDisconnect: (reason) => seen.disconnects.push(reason),
  });
  return { client, ports, seen };
}

test("replies reach the right request over one shared port", async () => {
  const { client, ports } = setup();
  const first = client.request({ type: "hello" });
  const second = client.request({ type: "update" });
  assert.equal(ports.length, 1);
  const [a, b] = ports[0].sent;
  ports[0].onMessage.emit({ type: "reply", requestId: b.requestId, error: "no" });
  ports[0].onMessage.emit({ type: "reply", requestId: a.requestId, result: { ok: 1 } });
  assert.deepEqual(await first, { ok: 1 });
  await assert.rejects(second, { message: "no", kind: "failed" });
  assert.equal(client.busy, false);
});

test("losing the helper rejects requests, then reconnects on demand", async () => {
  const { client, ports, seen } = setup();
  const pending = client.request({ type: "hello" });
  chrome.runtime.lastError = { message: "host not found" };
  ports[0].onDisconnect.emit();
  delete chrome.runtime.lastError;
  await assert.rejects(pending, { message: "host not found", kind: "missing" });
  assert.deepEqual(seen.disconnects, ["host not found"]);
  assert.equal(client.connected, false);
  client.post({ type: "cancel", id: "x" });
  assert.equal(ports.length, 2);
});

test("job messages are passed on", () => {
  const { client, ports, seen } = setup();
  client.post({ type: "download", id: "x" });
  ports[0].onMessage.emit({ type: "job", id: "x", status: "running" });
  assert.equal(seen.jobs.length, 1);
});
