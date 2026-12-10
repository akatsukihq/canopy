/** The three editor files travel through the tool framework as one JSON text. */
export type WebFiles = { readonly html: string; readonly css: string; readonly js: string };

export const WEB_STARTER: WebFiles = {
  html: `<main>
  <h1>Hello, <span id="name">world</span>!</h1>
  <button id="greet">Say hi</button>
</main>
`,
  css: `body {
  font-family: system-ui, sans-serif;
  display: grid;
  place-items: center;
  min-height: 100vh;
  margin: 0;
}

button {
  padding: 0.5rem 1rem;
  font-size: 1rem;
}
`,
  js: `document.getElementById("greet").addEventListener("click", () => {
  document.getElementById("name").textContent = "Ada";
  console.log("Button clicked");
});
`,
};

export function parseWebFiles(text: string): WebFiles {
  try {
    const value = JSON.parse(text) as Partial<Record<keyof WebFiles, unknown>>;
    return {
      html: typeof value.html === "string" ? value.html : "",
      css: typeof value.css === "string" ? value.css : "",
      js: typeof value.js === "string" ? value.js : "",
    };
  } catch {
    return { html: "", css: "", js: "" };
  }
}

export const stringifyWebFiles = (files: WebFiles): string => JSON.stringify(files);

/** Reports console output and errors to the parent page; the preview iframe has an opaque origin. */
const CONSOLE_BRIDGE = `(function(){
  var MAX_DEPTH = 4;
  var MAX_NODES = 120;
  var MAX_ARRAY = 50;
  var MAX_KEYS = 30;
  var MAX_STR = 500;
  var MAX_TABLE_ROWS = 50;
  var MAX_TABLE_COLS = 20;
  var MAX_CELL = 40;
  var MAX_MSG = 8000;
  var toTag = Object.prototype.toString;

  function clip(str, max) {
    return str.length > max ? str.slice(0, max - 1) + "\\u2026" : str;
  }

  function formatElement(el) {
    var tag = String(el.tagName || "element").toLowerCase();
    var id = el.id ? "#" + el.id : "";
    var cls = "";
    if (typeof el.className === "string") {
      var trimmed = el.className.trim();
      if (trimmed) cls = "." + trimmed.split(/\\s+/).slice(0, 3).join(".");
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
    var frames = lines.slice(0, 4);
    return frames.length ? header + "\\n  " + frames.join("\\n  ") : header;
  }

  function formatValue(val, depth, seen, state) {
    if (val === undefined) return "undefined";
    if (val === null) return "null";
    var type = typeof val;
    if (type === "boolean") return String(val);
    if (type === "number") return Object.is(val, -0) ? "-0" : String(val);
    if (type === "bigint") return val.toString() + "n";
    if (type === "symbol") return String(val);
    if (type === "string") return JSON.stringify(clip(val, MAX_STR));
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
      if (val.nodeType === 3) return "#text(" + JSON.stringify(clip(String(val.nodeValue || ""), 40)) + ")";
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
        var limit = Math.min(len, MAX_ARRAY);
        var items = [];
        for (var i = 0; i < limit; i++) {
          if (!(i in val)) items.push("<empty>");
          else items.push(formatValue(val[i], depth + 1, seen, state));
        }
        if (len > limit) items.push("\\u2026 " + (len - limit) + " more");
        return "[" + items.join(", ") + "]";
      }
      if (isMap) {
        var mParts = [];
        var mCount = 0;
        val.forEach(function(v, k) {
          if (mCount < MAX_KEYS) {
            mParts.push(formatValue(k, depth + 1, seen, state) + " => " + formatValue(v, depth + 1, seen, state));
          }
          mCount += 1;
        });
        if (mCount > MAX_KEYS) mParts.push("\\u2026 " + (mCount - MAX_KEYS) + " more");
        return mCount === 0 ? "Map(0) {}" : "Map(" + mCount + ") { " + mParts.join(", ") + " }";
      }
      if (isSet) {
        var sParts = [];
        var sCount = 0;
        val.forEach(function(v) {
          if (sCount < MAX_KEYS) sParts.push(formatValue(v, depth + 1, seen, state));
          sCount += 1;
        });
        if (sCount > MAX_KEYS) sParts.push("\\u2026 " + (sCount - MAX_KEYS) + " more");
        return sCount === 0 ? "Set(0) {}" : "Set(" + sCount + ") { " + sParts.join(", ") + " }";
      }
      if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView && ArrayBuffer.isView(val)) {
        var ctor = val.constructor && val.constructor.name ? val.constructor.name : "TypedArray";
        var viewLen = typeof val.length === "number" ? val.length : val.byteLength;
        return ctor + "(" + viewLen + ")";
      }
      var keys;
      try { keys = Object.keys(val); } catch (e) { return tag || "[Object]"; }
      if (keys.length === 0) {
        return tag && tag !== "[object Object]" ? tag : "{}";
      }
      var kLimit = Math.min(keys.length, MAX_KEYS);
      var pairs = [];
      for (var j = 0; j < kLimit; j++) {
        var key = keys[j];
        var propVal;
        try { propVal = formatValue(val[key], depth + 1, seen, state); } catch (e) { propVal = "[Thrown]"; }
        pairs.push(key + ": " + propVal);
      }
      if (keys.length > kLimit) pairs.push("\\u2026 " + (keys.length - kLimit) + " more");
      return "{ " + pairs.join(", ") + " }";
    } finally {
      seen.pop();
    }
  }

  function formatTop(val) {
    if (typeof val === "string") return clip(val, MAX_MSG);
    try { return formatValue(val, 0, [], { n: 0 }); } catch (e) { return String(val); }
  }

  function formatCell(val) {
    if (val === undefined) return "";
    var raw = typeof val === "string" ? val : formatValue(val, 1, [], { n: 0 });
    return clip(raw.replace(/[\\r\\n]+/g, " "), MAX_CELL);
  }

  function padRight(str, width) {
    return str.length >= width ? str : str + new Array(width - str.length + 1).join(" ");
  }

  function formatTable(data, columns) {
    try {
      if (data === null || typeof data !== "object") return formatTop(data);
      var tag = toTag.call(data);
      if (tag === "[object Window]" || tag === "[object Document]" || tag === "[object HTMLDocument]" || data instanceof Error) {
        return formatTop(data);
      }
      var rows = [];
      var totalRows = 0;
      if (Array.isArray(data)) {
        totalRows = data.length;
        for (var i = 0; i < Math.min(data.length, MAX_TABLE_ROWS); i++) {
          rows.push([String(i), data[i]]);
        }
      } else if (data instanceof Set || tag === "[object Set]") {
        data.forEach(function(v) {
          if (rows.length < MAX_TABLE_ROWS) rows.push([String(totalRows), v]);
          totalRows += 1;
        });
      } else if (data instanceof Map || tag === "[object Map]") {
        data.forEach(function(v, k) {
          if (rows.length < MAX_TABLE_ROWS) rows.push([formatCell(k), v]);
          totalRows += 1;
        });
      } else {
        var objKeys = Object.keys(data);
        totalRows = objKeys.length;
        for (var k = 0; k < Math.min(objKeys.length, MAX_TABLE_ROWS); k++) {
          rows.push([objKeys[k], data[objKeys[k]]]);
        }
      }
      if (rows.length === 0) return formatTop(data);

      var hasObjectRow = false;
      var hasPrimitiveRow = false;
      var colSet = [];
      var colSeen = Object.create(null);
      var filterCols = Array.isArray(columns) ? columns.map(String) : null;

      for (var r = 0; r < rows.length; r++) {
        var rv = rows[r][1];
        if (rv !== null && typeof rv === "object" && !(rv instanceof Date) && !(rv instanceof RegExp) && !(rv instanceof Error)) {
          hasObjectRow = true;
          var rKeys = filterCols || Object.keys(rv);
          for (var c = 0; c < rKeys.length; c++) {
            var ck = rKeys[c];
            if (!colSeen[ck] && colSet.length < MAX_TABLE_COLS) {
              colSeen[ck] = true;
              colSet.push(ck);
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
        var idx = clip(String(rows[r2][0]), MAX_CELL);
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
      if (totalRows > rows.length) out.push("\\u2026 (" + (totalRows - rows.length) + " more rows)");
      return clip(out.join("\\n"), MAX_MSG);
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
    post({ canopyConsole: true, level: level, text: clip(parts.join(" "), MAX_MSG) });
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

  var originalClear = console.clear;
  console.clear = function() {
    post({ canopyConsoleClear: true });
    if (typeof originalClear === "function") originalClear.apply(console, arguments);
  };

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
  }
})();`;

export function buildDocument({ html, css, js }: WebFiles): string {
  const script = js.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script>${CONSOLE_BRIDGE}</script>
<style>
${css.replace(/<\/style/gi, "<\\/style")}
</style>
</head>
<body>
${html}
<script>
${script}
</script>
</body>
</html>
`;
}
