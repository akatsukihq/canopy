#!/usr/bin/env node
/**
 * Patches upstream Piston (de2b365ac759670a3a0d13ea208a0869a92c7e64) so interactive
 * WebSocket execution (`GET /api/v2/connect`) behaves safely and cleanly:
 *   1. Bridges `signal` messages to `event_bus.emit('kill', ...)` (upstream mismatched 'signal' vs 'kill').
 *   2. Kills the sandboxed child immediately on WebSocket close (`ws.on('close')`).
 *   3. Adds `{ type: 'eof' }` so clients can close `proc.stdin` (Ctrl+D) cleanly.
 *   4. Enforces `output_max_size` during streaming `event_bus` execution too.
 *   5. Exposes `memory` and `cpu_time` on `/connect` `exit` events.
 */
import fs from "node:fs";
import path from "node:path";

function replaceExact(filePath, source, target, replacement, label) {
  if (!source.includes(target)) {
    throw new Error(`patch-connect: anchor not found for "${label}" in ${filePath}`);
  }
  return source.replace(target, replacement);
}

export function patchV2Source(source, filePath = "api/v2.js") {
  let out = source;

  // 1. Fix upstream bug: v2.js emitted 'signal', while job.js listens to 'kill'.
  out = replaceExact(
    filePath,
    out,
    `                        if (
                            Object.values(globals.SIGNALS).includes(msg.signal)
                        ) {
                            event_bus.emit('signal', msg.signal);`,
    `                        if (
                            Object.values(globals.SIGNALS).includes(msg.signal)
                        ) {
                            event_bus.emit('kill', msg.signal);`,
    "signal-to-kill",
  );

  // 2. Add explicit `{ type: 'eof' }` message to close child stdin cleanly.
  out = replaceExact(
    filePath,
    out,
    `                case 'signal':`,
    `                case 'eof':
                    if (job !== null) {
                        event_bus.emit('eof');
                    } else {
                        ws.close(4003, 'Not yet initialized');
                    }
                    break;
                case 'signal':`,
    "eof-case",
  );

  // 3. Kill the running process immediately when the client WebSocket disconnects.
  out = replaceExact(
    filePath,
    out,
    `    setTimeout(() => {
        //Terminate the socket after 1 second, if not initialized.
        if (job === null) ws.close(4001, 'Initialization Timeout');
    }, 1000);`,
    `    ws.on('close', () => {
        event_bus.emit('kill', 'SIGKILL');
    });

    setTimeout(() => {
        //Terminate the socket after 1 second, if not initialized.
        if (job === null) ws.close(4001, 'Initialization Timeout');
    }, 1000);`,
    "close-kill",
  );

  return out;
}

export function patchJobSource(source, filePath = "job.js") {
  let out = source;

  // 1. Support stdin EOF and guard against writing after stdin closes.
  out = replaceExact(
    filePath,
    out,
    `            event_bus.on('stdin', data => {
                proc.stdin.write(data);
            });

            event_bus.on('kill', signal => {
                proc.kill(signal);
            });`,
    `            event_bus.on('stdin', data => {
                if (!proc.stdin.destroyed && proc.stdin.writable) {
                    proc.stdin.write(data);
                }
            });

            event_bus.on('eof', () => {
                if (!proc.stdin.destroyed && proc.stdin.writable) {
                    proc.stdin.end();
                }
            });

            event_bus.on('kill', signal => {
                try {
                    proc.kill(signal);
                } catch {}
            });`,
    "job-stdin-eof-kill",
  );

  // 2. Enforce output_max_size on stderr even when streaming over event_bus.
  out = replaceExact(
    filePath,
    out,
    `        proc.stderr.on('data', async data => {
            if (event_bus !== null) {
                event_bus.emit('stderr', data);
            } else if (`,
    `        proc.stderr.on('data', async data => {
            if (event_bus !== null) {
                if (stderr.length + data.length > this.runtime.output_max_size) {
                    message = 'stderr length exceeded';
                    status = 'EL';
                    try { process.kill(proc.pid, 'SIGABRT'); } catch {}
                } else {
                    stderr += data;
                    event_bus.emit('stderr', data);
                }
            } else if (`,
    "job-stderr-limit",
  );

  // 3. Enforce output_max_size on stdout even when streaming over event_bus.
  out = replaceExact(
    filePath,
    out,
    `        proc.stdout.on('data', async data => {
            if (event_bus !== null) {
                event_bus.emit('stdout', data);
            } else if (`,
    `        proc.stdout.on('data', async data => {
            if (event_bus !== null) {
                if (stdout.length + data.length > this.runtime.output_max_size) {
                    message = 'stdout length exceeded';
                    status = 'OL';
                    try { process.kill(proc.pid, 'SIGABRT'); } catch {}
                } else {
                    stdout += data;
                    event_bus.emit('stdout', data);
                }
            } else if (`,
    "job-stdout-limit",
  );

  // 4. Expose memory and cpu_time metrics on `/connect` `exit` events.
  out = replaceExact(
    filePath,
    out,
    `                      emit_event_bus_result: (stage, result) => {
                          const { error, code, signal } = result;
                          event_bus.emit('exit', stage, {
                              error,
                              code,
                              signal,
                          });
                      },`,
    `                      emit_event_bus_result: (stage, result) => {
                          const { error, code, signal, memory, cpu_time } = result;
                          event_bus.emit('exit', stage, {
                              error,
                              code,
                              signal,
                              memory,
                              cpu_time,
                          });
                      },`,
    "job-exit-metrics",
  );

  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const srcRoot = process.argv[2] ?? "/piston_api/src";
  const v2Path = path.join(srcRoot, "api", "v2.js");
  const jobPath = path.join(srcRoot, "job.js");

  fs.writeFileSync(v2Path, patchV2Source(fs.readFileSync(v2Path, "utf8"), v2Path), "utf8");
  fs.writeFileSync(jobPath, patchJobSource(fs.readFileSync(jobPath, "utf8"), jobPath), "utf8");
  console.log("patch-connect: patched v2.js and job.js successfully");
}
