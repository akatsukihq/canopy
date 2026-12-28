function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "");
}

function isLocalhost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower.endsWith(".localhost");
}

function isIpv4(hostname: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
}

export const TAILWIND_BROWSER_CDN = "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4";

/**
 * Validates and normalizes an isolated preview origin for browser-run web compilers.
 *
 * Returns `null` (falling back to an opaque `srcDoc` sandbox) when the value is
 * empty, malformed, insecure over HTTPS, same-origin, same-host, or a subdomain
 * of the current site (which would share `crossSubDomainCookies` in Canopy).
 */
export function resolvePreviewOrigin(rawOrigin: string, currentOrigin: string): string | null {
  const trimmed = rawOrigin.trim();
  if (!trimmed) return null;

  let preview: URL;
  let current: URL;
  try {
    preview = new URL(trimmed);
    current = new URL(currentOrigin);
  } catch {
    return null;
  }

  if (preview.protocol !== "https:" && preview.protocol !== "http:") return null;
  if (current.protocol === "https:" && preview.protocol !== "https:") return null;
  if (preview.origin === current.origin) return null;

  const previewHost = normalizeHost(preview.hostname);
  const currentHost = normalizeHost(current.hostname);
  if (!previewHost || !currentHost) return null;

  // Same hostname (even on a different port) shares cookies across ports.
  if (previewHost === currentHost) return null;

  // Reject subdomains of the current site (e.g. preview.smarttools.lol on smarttools.lol).
  if (!isIpv4(previewHost) && !isIpv4(currentHost)) {
    if (previewHost.endsWith(`.${currentHost}`) || currentHost.endsWith(`.${previewHost}`)) {
      return null;
    }
    if (isLocalhost(previewHost) && isLocalhost(currentHost)) {
      return null;
    }
  }

  return preview.origin;
}

/** Reports console output and errors to the parent page; the preview iframe has an opaque or isolated origin. */
export const CONSOLE_BRIDGE = `(function(){
  var MAX_DEPTH = 12;
  var MAX_NODES = 100000;
  var toTag = Object.prototype.toString;

  function formatElement(el) {
    var tag = String(el.tagName || "element").toLowerCase();
    var id = el.id ? "#" + el.id : "";
    var cls = "";
    if (typeof el.className === "string") {
      var trimmed = el.className.trim();
      if (trimmed) cls = "." + trimmed.split(/\\s+/).join(".");
    }
    return "<" + tag + id + cls + ">";
  }

  function formatError(err) {
    var name = err.name ? String(err.name) : "Error";
    var message = err.message ? String(err.message) : "";
    var header = message ? name + ": " + message : name;
    if (typeof err.stack !== "string" || !err.stack) return header;
    var lines = err.stack.split(/\\r?\\n/).map(function(l){ return l.trim(); }).filter(Boolean);
    if (lines.length && (lines[0] === header || lines[0] === name || lines[0] === message)) {
      lines = lines.slice(1);
    }
    return lines.length ? header + "\\n  " + lines.join("\\n  ") : header;
  }

  function formatValue(val, depth, seen, state) {
    if (val === undefined) return "undefined";
    if (val === null) return "null";
    var type = typeof val;
    if (type === "boolean") return String(val);
    if (type === "number") return Object.is(val, -0) ? "-0" : String(val);
    if (type === "bigint") return val.toString() + "n";
    if (type === "symbol") return String(val);
    if (type === "string") return JSON.stringify(val);
    if (type === "function") return val.name ? "[Function: " + val.name + "]" : "[Function (anonymous)]";

    var tag = "";
    try { tag = toTag.call(val); } catch (e) { return "[Object]"; }

    if ((typeof window !== "undefined" && val === window) || tag === "[object Window]" || tag === "[object global]") {
      return "[Window]";
    }
    if ((typeof document !== "undefined" && val === document) || tag === "[object Document]" || tag === "[object HTMLDocument]") {
      return "[Document]";
    }
    if ((typeof Element !== "undefined" && val instanceof Element) || (val.nodeType === 1 && typeof val.tagName === "string")) {
      try { return formatElement(val); } catch (e) { return "[Element]"; }
    }
    if ((typeof Node !== "undefined" && val instanceof Node) || (typeof val.nodeType === "number" && typeof val.nodeName === "string")) {
      if (val.nodeType === 3) return "#text(" + JSON.stringify(String(val.nodeValue || "")) + ")";
      return "[Node: " + val.nodeName + "]";
    }
    if (val instanceof Error || tag === "[object Error]" || tag === "[object DOMException]") {
      try { return formatError(val); } catch (e) { return "[Error]"; }
    }
    if (val instanceof Date || tag === "[object Date]") {
      try { return isNaN(val.getTime()) ? "Invalid Date" : val.toISOString(); } catch (e) { return "Invalid Date"; }
    }
    if (val instanceof RegExp || tag === "[object RegExp]") {
      try { return String(val); } catch (e) { return "[RegExp]"; }
    }
    if (tag === "[object Promise]") {
      return "Promise { <pending> }";
    }

    if (seen.indexOf(val) !== -1) return "[Circular]";

    var isArr = Array.isArray(val);
    var isMap = val instanceof Map || tag === "[object Map]";
    var isSet = val instanceof Set || tag === "[object Set]";

    if (depth >= MAX_DEPTH || state.n >= MAX_NODES) {
      if (isArr) return "[Array(" + val.length + ")]";
      if (isMap) return "[Map(" + val.size + ")]";
      if (isSet) return "[Set(" + val.size + ")]";
      return "[Object]";
    }

    seen.push(val);
    state.n += 1;
    try {
      if (isArr) {
        var len = val.length;
        var items = [];
        for (var i = 0; i < len; i++) {
          if (!(i in val)) items.push("<empty>");
          else items.push(formatValue(val[i], depth + 1, seen, state));
        }
        return "[" + items.join(", ") + "]";
      }
      if (isMap) {
        var mParts = [];
        var mCount = 0;
        val.forEach(function(v, k) {
          mParts.push(formatValue(k, depth + 1, seen, state) + " => " + formatValue(v, depth + 1, seen, state));
          mCount += 1;
        });
        return mCount === 0 ? "Map(0) {}" : "Map(" + mCount + ") { " + mParts.join(", ") + " }";
      }
      if (isSet) {
        var sParts = [];
        var sCount = 0;
        val.forEach(function(v) {
          sParts.push(formatValue(v, depth + 1, seen, state));
          sCount += 1;
        });
        return sCount === 0 ? "Set(0) {}" : "Set(" + sCount + ") { " + sParts.join(", ") + " }";
      }
      if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView && ArrayBuffer.isView(val)) {
        var ctor = val.constructor && val.constructor.name ? val.constructor.name : "TypedArray";
        var viewLen = typeof val.length === "number" ? val.length : val.byteLength;
        return ctor + "(" + viewLen + ")";
      }
      var keys;
      try { keys = Object.keys(val); } catch (e) { return tag || "[Object]"; }
      var ctorName = val.constructor && val.constructor.name && val.constructor.name !== "Object" ? val.constructor.name + " " : "";
      if (keys.length === 0) return ctorName ? ctorName + "{}" : "{}";
      var props = [];
      for (var j = 0; j < keys.length; j++) {
        var k = keys[j];
        var v;
        try { v = val[k]; } catch (e) { props.push(k + ": [Thrown]"); continue; }
        props.push(k + ": " + formatValue(v, depth + 1, seen, state));
      }
      return ctorName + "{ " + props.join(", ") + " }";
    } finally {
      seen.pop();
    }
  }

  function formatTop(val) {
    if (typeof val === "string") return val;
    return formatValue(val, 0, [], { n: 0 });
  }

  function formatCell(val) {
    var text = typeof val === "string" ? val : formatValue(val, 1, [], { n: 0 });
    return text.replace(/\\r?\\n/g, " ");
  }

  function padRight(str, len) {
    return str.length >= len ? str : str + new Array(len - str.length + 1).join(" ");
  }

  function formatTable(data, columns) {
    if (data === null || typeof data !== "object") return formatTop(data);
    try {
      var rows = [];
      if (Array.isArray(data)) {
        for (var i = 0; i < data.length; i++) rows.push([i, data[i]]);
      } else {
        var topKeys = Object.keys(data);
        for (var k = 0; k < topKeys.length; k++) rows.push([topKeys[k], data[topKeys[k]]]);
      }
      if (rows.length === 0) return "(empty table)";

      var colFilter = Array.isArray(columns) ? columns.map(String) : null;
      var colSet = [];
      var hasObjectRow = false;
      var hasPrimitiveRow = false;
      for (var r = 0; r < rows.length; r++) {
        var rowVal = rows[r][1];
        if (rowVal !== null && typeof rowVal === "object" && !(rowVal instanceof Date) && !(rowVal instanceof RegExp) && !(rowVal instanceof Error)) {
          hasObjectRow = true;
          var rKeys = colFilter || Object.keys(rowVal);
          for (var c = 0; c < rKeys.length; c++) {
            if (colSet.indexOf(rKeys[c]) === -1) {
              colSet.push(rKeys[c]);
            }
          }
        } else {
          hasPrimitiveRow = true;
        }
      }

      var headers = ["(index)"];
      if (hasObjectRow && colSet.length > 0) {
        headers = headers.concat(colSet);
        if (hasPrimitiveRow) headers.push("Values");
      } else {
        headers.push("Value");
      }

      var grid = [headers];
      for (var r2 = 0; r2 < rows.length; r2++) {
        var idx = String(rows[r2][0]);
        var val = rows[r2][1];
        var isObj = val !== null && typeof val === "object" && !(val instanceof Date) && !(val instanceof RegExp) && !(val instanceof Error);
        var line = [idx];
        if (hasObjectRow && colSet.length > 0) {
          for (var c2 = 0; c2 < colSet.length; c2++) {
            var colName = colSet[c2];
            if (isObj && colName in val) {
              var cellVal;
              try { cellVal = formatCell(val[colName]); } catch (e) { cellVal = "[Thrown]"; }
              line.push(cellVal);
            } else {
              line.push("");
            }
          }
          if (hasPrimitiveRow) line.push(isObj ? "" : formatCell(val));
        } else {
          line.push(formatCell(val));
        }
        grid.push(line);
      }

      var widths = headers.map(function(h){ return h.length; });
      for (var g = 1; g < grid.length; g++) {
        for (var w = 0; w < widths.length; w++) {
          if (grid[g][w].length > widths[w]) widths[w] = grid[g][w].length;
        }
      }

      var out = [];
      out.push(grid[0].map(function(cell, idx){ return padRight(cell, widths[idx]); }).join(" | "));
      out.push(widths.map(function(w){ return new Array(w + 1).join("-"); }).join("-+-"));
      for (var g2 = 1; g2 < grid.length; g2++) {
        out.push(grid[g2].map(function(cell, idx){ return padRight(cell, widths[idx]); }).join(" | "));
      }
      return out.join("\\n");
    } catch (e) {
      return formatTop(data);
    }
  }

  function post(payload) {
    if (typeof parent !== "undefined" && parent && typeof parent.postMessage === "function") {
      parent.postMessage(payload, "*");
    }
  }

  function send(level, args) {
    var parts = [];
    for (var i = 0; i < args.length; i++) parts.push(formatTop(args[i]));
    post({ canopyConsole: true, level: level, text: parts.join(" ") });
  }

  ["log", "info", "warn", "error", "debug", "dir"].forEach(function(level) {
    var original = console[level];
    console[level] = function() {
      send(level, arguments);
      if (typeof original === "function") original.apply(console, arguments);
    };
  });

  var originalTable = console.table;
  console.table = function(data, columns) {
    post({ canopyConsole: true, level: "info", text: formatTable(data, columns) });
    if (typeof originalTable === "function") originalTable.apply(console, arguments);
  };

  var evalCleared = false;
  var originalClear = console.clear;
  console.clear = function() {
    evalCleared = true;
    post({ canopyConsoleClear: true });
    if (typeof originalClear === "function") originalClear.apply(console, arguments);
  };

  function evaluateCommand(code) {
    var trimmed = code.trim();
    if (trimmed.charAt(0) === "{" && trimmed.charAt(trimmed.length - 1) === "}") {
      try {
        return (0, eval)("(" + code + ")");
      } catch (syntaxErr) {
        if (!(syntaxErr instanceof SyntaxError)) throw syntaxErr;
      }
    }
    return (0, eval)(code);
  }

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("error", function(e) {
      var msg = e && e.error ? formatTop(e.error) : (e && e.message ? String(e.message) : "Error");
      if (e && e.lineno && msg.indexOf("line " + e.lineno) === -1) msg += " (line " + e.lineno + ")";
      send("error", [msg]);
    });
    window.addEventListener("unhandledrejection", function(e) {
      var reason = e ? e.reason : undefined;
      send("error", ["Unhandled promise rejection: " + formatTop(reason)]);
    });
    window.addEventListener("message", function(e) {
      if (typeof parent === "undefined" || !parent || e.source !== parent) return;
      var data = e.data;
      if (!data || typeof data !== "object" || typeof data.canopyConsoleEval !== "string") return;
      var evalId = data.evalId;
      evalCleared = false;
      try {
        var result = evaluateCommand(data.canopyConsoleEval);
        if (evalCleared && result === undefined) {
          post({ canopyConsoleEvalDone: true, evalId: evalId });
          return;
        }
        var payload = { canopyConsole: true, level: "result", text: formatValue(result, 0, [], { n: 0 }) };
        if (evalId !== undefined) payload.evalId = evalId;
        post(payload);
      } catch (err) {
        var errPayload = { canopyConsole: true, level: "error", text: formatTop(err) };
        if (evalId !== undefined) errPayload.evalId = evalId;
        post(errPayload);
      }
    });
  }
})();`;
