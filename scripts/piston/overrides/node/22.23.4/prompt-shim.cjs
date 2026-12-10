"use strict";

// Synchronous browser-like prompt(message, defaultValue) shim for Node.js & TypeScript sandboxes.
// Preloaded via `node -r` so interactive scripts can read stdin line-by-line synchronously.
if (typeof globalThis.prompt !== "function") {
  const fs = require("node:fs");
  const sleepView =
    typeof SharedArrayBuffer === "function" && typeof Atomics === "object"
      ? new Int32Array(new SharedArrayBuffer(4))
      : null;

  function writeSyncAll(fd, text) {
    const buf = Buffer.from(text, "utf8");
    let offset = 0;
    while (offset < buf.length) {
      try {
        const written = fs.writeSync(fd, buf, offset, buf.length - offset);
        if (written <= 0) break;
        offset += written;
      } catch (err) {
        if (err && err.code === "EINTR") continue;
        if (err && err.code === "EAGAIN") {
          if (sleepView) Atomics.wait(sleepView, 0, 0, 10);
          continue;
        }
        break;
      }
    }
  }

  globalThis.prompt = function prompt(message = "", defaultValue) {
    if (message !== undefined && message !== null) {
      const promptText = String(message);
      if (promptText !== "") {
        writeSyncAll(1, promptText);
      }
    }

    const byteBuf = Buffer.allocUnsafe(1);
    const bytes = [];
    let sawAnyByte = false;

    while (true) {
      let bytesRead = 0;
      try {
        bytesRead = fs.readSync(0, byteBuf, 0, 1, null);
      } catch (err) {
        if (err && err.code === "EINTR") continue;
        if (err && err.code === "EAGAIN") {
          if (sleepView) Atomics.wait(sleepView, 0, 0, 10);
          continue;
        }
        break;
      }

      if (bytesRead === 0) {
        break;
      }

      sawAnyByte = true;
      const b = byteBuf[0];
      if (b === 0x0a) {
        break;
      }
      bytes.push(b);
    }

    if (!sawAnyByte) {
      return defaultValue !== undefined && defaultValue !== null && String(defaultValue) !== ""
        ? String(defaultValue)
        : null;
    }

    let line = Buffer.from(bytes).toString("utf8");
    if (line.endsWith("\r")) {
      line = line.slice(0, -1);
    }

    if (line === "" && defaultValue !== undefined && defaultValue !== null) {
      return String(defaultValue);
    }
    return line;
  };
}
