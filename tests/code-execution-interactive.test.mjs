import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { afterEach, describe, test } from "vitest";

import { CODE_LANGUAGES } from "@/lib/code-execution/languages.ts";
import { dispatchInteractiveInput, runInteractiveCodeSession } from "@/lib/code-execution/interactive.ts";
import { patchJobSource, patchV2Source } from "../scripts/piston/patch-connect.mjs";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** Minimal RFC 6455 WebSocket helper for testing real Node WebSocket clients without external deps. */
function encodeTextFrame(text) {
  const payload = Buffer.from(text, "utf8");
  const header =
    payload.length < 126
      ? Buffer.from([0x81, payload.length])
      : payload.length < 65536
        ? Buffer.from([0x81, 126, (payload.length >> 8) & 0xff, payload.length & 0xff])
        : (() => {
            const b = Buffer.alloc(10);
            b[0] = 0x81;
            b[1] = 127;
            b.writeBigUInt64BE(BigInt(payload.length), 2);
            return b;
          })();
  return Buffer.concat([header, payload]);
}

function encodeCloseFrame(code = 1000) {
  const b = Buffer.alloc(4);
  b[0] = 0x88;
  b[1] = 2;
  b.writeUInt16BE(code, 2);
  return b;
}

function createFrameDecoder(onMessage, onClose) {
  let buf = Buffer.alloc(0);
  return (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let length = buf[1] & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (buf.length < 4) return;
        length = buf.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buf.length < 10) return;
        length = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buf.length < offset + maskLen + length) return;
      const mask = masked ? buf.subarray(offset, offset + 4) : null;
      const payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + length));
      buf = buf.subarray(offset + maskLen + length);
      if (mask) {
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      }
      if (opcode === 0x8) {
        onClose();
        return;
      }
      if (opcode === 0x1) {
        onMessage(payload.toString("utf8"));
      }
    }
  };
}

async function startMockPiston({ token = "secret-token", allowConnect = true, onConnect, onExecute } = {}) {
  const nodeVersion = CODE_LANGUAGES["javascript-compiler"].version;
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401).end("unauthorized");
      return;
    }
    if (req.method === "GET" && req.url === "/api/v2/runtimes") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify([{ language: "javascript", version: nodeVersion, aliases: ["node"] }]));
      return;
    }
    if (req.method === "POST" && req.url === "/api/v2/execute" && onExecute) {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const result = onExecute(JSON.parse(body));
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(result));
      });
      return;
    }
    res.writeHead(404).end("not found");
  });

  server.on("upgrade", (req, socket) => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    if (!allowConnect || req.url !== "/api/v2/connect") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    const key = req.headers["sec-websocket-key"];
    const accept = crypto.createHash("sha1").update(`${key}${WS_GUID}`).digest("base64");
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "\r\n",
      ].join("\r\n"),
    );

    const peer = {
      send(obj) {
        if (!socket.destroyed) socket.write(encodeTextFrame(JSON.stringify(obj)));
      },
      close(code = 1000) {
        if (!socket.destroyed) {
          socket.write(encodeCloseFrame(code));
          socket.end();
        }
      },
    };
    const handlers = onConnect ? onConnect(peer, req) : {};
    const decode = createFrameDecoder(
      (raw) => handlers.onMessage?.(JSON.parse(raw)),
      () => {
        handlers.onClose?.();
        socket.end();
      },
    );
    socket.on("data", decode);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    token,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

const cleanups = [];
afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()();
  }
});

describe("interactive Piston execution", () => {
  test("streams readline prompt, accepts live stdin with token auth, and finishes ok", async () => {
    const received = [];
    const mock = await startMockPiston({
      onConnect: (peer) => ({
        onMessage(msg) {
          received.push(msg);
          if (msg.type === "init") {
            peer.send({ type: "runtime", language: "javascript", version: msg.version });
            peer.send({ type: "stage", stage: "run" });
            peer.send({ type: "data", stream: "stdout", data: "Enter name: " });
          } else if (msg.type === "data" && msg.stream === "stdin") {
            const name = String(msg.data).trim();
            peer.send({ type: "data", stream: "stdout", data: `Hello, ${name}!\n` });
            peer.send({ type: "exit", stage: "run", code: 0, signal: null });
            peer.close(4999);
          }
        },
      }),
    });
    cleanups.push(mock.close);

    const events = [];
    let session = null;

    await runInteractiveCodeSession({
      definitionKey: "javascript-compiler",
      source: 'console.log("readline test");',
      clientKey: "client-readline",
      signal: new AbortController().signal,
      options: { config: { url: mock.url, token: mock.token, maxConcurrent: 4 } },
      emit: (event) => {
        events.push(event);
        if (event.type === "session") session = { id: event.id, token: event.token };
        if (event.type === "data" && event.data === "Enter name: " && session) {
          // Reject wrong token and NUL bytes first.
          assert.equal(dispatchInteractiveInput(session.id, "wrong-token", "write", "Ada\n").status, 403);
          assert.equal(dispatchInteractiveInput(session.id, session.token, "write", "A\0b").status, 400);
          assert.equal(dispatchInteractiveInput(session.id, session.token, "write", "Ada\n").ok, true);
        }
      },
    });

    assert.equal(received[0].type, "init");
    assert.deepEqual(received[1], { type: "data", stream: "stdin", data: "Ada\n" });
    assert.ok(events.some((e) => e.type === "data" && e.stream === "stdout" && e.data === "Hello, Ada!\n"));
    const done = events.find((e) => e.type === "done");
    assert.equal(done?.outcome, "ok");
    assert.equal(done?.exitCode, 0);
    // Session is cleaned up after completion.
    assert.equal(dispatchInteractiveInput(session.id, session.token, "write", "late\n").status, 404);
  });

  test("forwards eof action and terminates on output flood", async () => {
    const received = [];
    const mock = await startMockPiston({
      onConnect: (peer) => ({
        onMessage(msg) {
          received.push(msg);
          if (msg.type === "init") {
            peer.send({ type: "stage", stage: "run" });
            peer.send({ type: "data", stream: "stdout", data: "ready" });
          } else if (msg.type === "eof") {
            peer.send({ type: "data", stream: "stdout", data: "x".repeat(200) });
          }
        },
      }),
    });
    cleanups.push(mock.close);

    const events = [];
    let session = null;

    await runInteractiveCodeSession({
      definitionKey: "javascript-compiler",
      source: "console.log(1);",
      clientKey: "client-flood",
      signal: new AbortController().signal,
      options: {
        config: { url: mock.url, token: mock.token, maxConcurrent: 4 },
        maxOutputBytes: 64,
      },
      emit: (event) => {
        events.push(event);
        if (event.type === "session") session = { id: event.id, token: event.token };
        if (event.type === "data" && event.data === "ready" && session) {
          assert.equal(dispatchInteractiveInput(session.id, session.token, "eof").ok, true);
        }
      },
    });

    assert.ok(received.some((m) => m.type === "eof"));
    const done = events.find((e) => e.type === "done");
    assert.equal(done?.outcome, "output-limit");
    assert.equal(done?.truncated, true);
    const totalOut = events
      .filter((e) => e.type === "data")
      .map((e) => e.data)
      .join("");
    assert.equal(Buffer.byteLength(totalOut, "utf8"), 64);
  });

  test("enforces per-client active cap and stops cleanly on kill", async () => {
    const received = [];
    const mock = await startMockPiston({
      onConnect: (peer) => ({
        onMessage(msg) {
          received.push(msg);
          if (msg.type === "init") {
            peer.send({ type: "stage", stage: "run" });
          }
        },
      }),
    });
    cleanups.push(mock.close);

    const firstEvents = [];
    const secondEvents = [];
    let activeSession = null;

    const firstRun = runInteractiveCodeSession({
      definitionKey: "javascript-compiler",
      source: "setInterval(() => {}, 1000);",
      clientKey: "client-cap",
      signal: new AbortController().signal,
      options: {
        config: { url: mock.url, token: mock.token, maxConcurrent: 4 },
        maxActivePerClient: 1,
      },
      emit: (event) => {
        firstEvents.push(event);
        if (event.type === "session") activeSession = { id: event.id, token: event.token };
      },
    });

    // Wait until the first session is open and registered.
    for (let i = 0; i < 50 && !activeSession; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.ok(activeSession);

    // Second run from the same client should immediately receive busy.
    await runInteractiveCodeSession({
      definitionKey: "javascript-compiler",
      source: "console.log(2);",
      clientKey: "client-cap",
      signal: new AbortController().signal,
      options: {
        config: { url: mock.url, token: mock.token, maxConcurrent: 4 },
        maxActivePerClient: 1,
      },
      emit: (event) => secondEvents.push(event),
    });
    assert.equal(secondEvents[0]?.type, "error");
    assert.equal(secondEvents[0]?.code, "busy");

    // Kill the first session and confirm it terminates cleanly.
    assert.equal(dispatchInteractiveInput(activeSession.id, activeSession.token, "kill").ok, true);
    await firstRun;
    assert.equal(firstEvents.find((e) => e.type === "done")?.outcome, "cancelled");
  });

  test("emits unsupported when Piston gate returns 404 for /api/v2/connect", async () => {
    const mock = await startMockPiston({ allowConnect: false });
    cleanups.push(mock.close);

    const events = [];
    await runInteractiveCodeSession({
      definitionKey: "javascript-compiler",
      source: "console.log(1);",
      clientKey: "client-404",
      signal: new AbortController().signal,
      options: { config: { url: mock.url, token: mock.token, maxConcurrent: 4 } },
      emit: (event) => events.push(event),
    });

    assert.equal(events.length, 1);
    assert.equal(events[0].type, "error");
    assert.equal(events[0].code, "unsupported");
  });

  test("patch-connect.mjs patches upstream v2.js and job.js hooks and throws on missing anchor", () => {
    const sampleV2 = `
                case 'signal':
                    if (job !== null) {
                        if (
                            Object.values(globals.SIGNALS).includes(msg.signal)
                        ) {
                            event_bus.emit('signal', msg.signal);
                        }
                    }
                    break;
    setTimeout(() => {
        //Terminate the socket after 1 second, if not initialized.
        if (job === null) ws.close(4001, 'Initialization Timeout');
    }, 1000);
`;
    const patchedV2 = patchV2Source(sampleV2);
    assert.ok(patchedV2.includes("event_bus.emit('kill', msg.signal);"));
    assert.ok(patchedV2.includes("case 'eof':"));
    assert.ok(patchedV2.includes("ws.on('close'"));

    const sampleJob = `
            event_bus.on('stdin', data => {
                proc.stdin.write(data);
            });

            event_bus.on('kill', signal => {
                proc.kill(signal);
            });
        proc.stderr.on('data', async data => {
            if (event_bus !== null) {
                event_bus.emit('stderr', data);
            } else if (
        proc.stdout.on('data', async data => {
            if (event_bus !== null) {
                event_bus.emit('stdout', data);
            } else if (
                      emit_event_bus_result: (stage, result) => {
                          const { error, code, signal } = result;
                          event_bus.emit('exit', stage, {
                              error,
                              code,
                              signal,
                          });
                      },
`;
    const patchedJob = patchJobSource(sampleJob);
    assert.ok(patchedJob.includes("event_bus.on('eof'"));
    assert.ok(patchedJob.includes("stderr length exceeded"));
    assert.ok(patchedJob.includes("stdout length exceeded"));
    assert.ok(patchedJob.includes("memory,"));
    assert.ok(patchedJob.includes("cpu_time,"));

    assert.throws(() => patchV2Source("broken"), /anchor not found/);
    assert.throws(() => patchJobSource("broken"), /anchor not found/);
  });

  test("forwards extraFiles and args, preserves ANSI SGR codes, and reports memoryBytes/cpuTimeMs", async () => {
    const received = [];
    const mock = await startMockPiston({
      onConnect: (peer) => ({
        onMessage(msg) {
          received.push(msg);
          if (msg.type === "init") {
            peer.send({ type: "stage", stage: "run" });
            peer.send({
              type: "data",
              stream: "stdout",
              data: "\x1b[2J\x1b]0;title\x07\x1b[1;32mOK\x1b[0m\n",
            });
            peer.send({
              type: "exit",
              stage: "run",
              code: 0,
              signal: null,
              memory: 14_680_064,
              cpu_time: 23,
            });
            peer.close(4999);
          }
        },
      }),
    });
    cleanups.push(mock.close);

    const events = [];
    await runInteractiveCodeSession({
      definitionKey: "javascript-compiler",
      source: 'import "./helper.js";',
      extraFiles: [{ name: "helper.js", content: "export const n = 1;" }],
      args: ["--flag", "hello world"],
      clientKey: "client-multifile",
      signal: new AbortController().signal,
      options: { config: { url: mock.url, token: mock.token, maxConcurrent: 4 } },
      emit: (event) => events.push(event),
    });

    assert.equal(received[0].type, "init");
    assert.deepEqual(received[0].files, [
      { name: "main.js", content: 'import "./helper.js";' },
      { name: "helper.js", content: "export const n = 1;" },
    ]);
    assert.deepEqual(received[0].args, ["--flag", "hello world"]);

    const dataEvent = events.find((e) => e.type === "data");
    // Keeps SGR color/style escapes while stripping screen-clear and OSC escapes.
    assert.equal(dataEvent?.data, "\x1b[1;32mOK\x1b[0m\n");

    const done = events.find((e) => e.type === "done");
    assert.equal(done?.outcome, "ok");
    assert.equal(done?.memoryBytes, 14_680_064);
    assert.equal(done?.cpuTimeMs, 23);
  });

  test("executes pre-filled stdin via /api/v2/execute with files and args and emits stats", async () => {
    let executedBody = null;
    const nodeVersion = CODE_LANGUAGES["javascript-compiler"].version;
    const mock = await startMockPiston({
      allowConnect: false,
      onExecute: (body) => {
        executedBody = body;
        return {
          language: "javascript",
          version: nodeVersion,
          run: {
            stdout: "\x1b[36mHello Ada\x1b[0m\n",
            stderr: "",
            output: "\x1b[36mHello Ada\x1b[0m\n",
            code: 0,
            signal: null,
            status: null,
            cpu_time: 12,
            wall_time: 45,
            memory: 8_388_608,
          },
        };
      },
    });
    cleanups.push(mock.close);

    const events = [];
    await runInteractiveCodeSession({
      definitionKey: "javascript-compiler",
      source: 'console.log("hi");',
      extraFiles: [{ name: "greet.js", content: "export const g = 1;" }],
      args: ["--loud"],
      stdin: "Ada\n",
      clientKey: "client-batch-stdin",
      signal: new AbortController().signal,
      options: { config: { url: mock.url, token: mock.token, maxConcurrent: 4 } },
      emit: (event) => events.push(event),
    });

    assert.deepEqual(executedBody?.files, [
      { name: "main.js", content: 'console.log("hi");' },
      { name: "greet.js", content: "export const g = 1;" },
    ]);
    assert.deepEqual(executedBody?.args, ["--loud"]);
    assert.equal(executedBody?.stdin, "Ada\n");

    assert.ok(events.some((e) => e.type === "stage" && e.stage === "run"));
    assert.ok(
      events.some((e) => e.type === "data" && e.stream === "stdout" && e.data === "\x1b[36mHello Ada\x1b[0m\n"),
    );
    const done = events.find((e) => e.type === "done");
    assert.equal(done?.outcome, "ok");
    assert.equal(done?.durationMs, 45);
    assert.equal(done?.cpuTimeMs, 12);
    assert.equal(done?.memoryBytes, 8_388_608);
  });
});
