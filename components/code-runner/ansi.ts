export type AnsiColor =
  | "black"
  | "red"
  | "green"
  | "yellow"
  | "blue"
  | "magenta"
  | "cyan"
  | "white"
  | "bright-black"
  | "bright-red"
  | "bright-green"
  | "bright-yellow"
  | "bright-blue"
  | "bright-magenta"
  | "bright-cyan"
  | "bright-white";

export type AnsiStyle = {
  readonly color?: AnsiColor;
  readonly bold?: boolean;
  readonly dim?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
};

export type AnsiSegment = {
  readonly text: string;
  readonly style: AnsiStyle;
};

const FG_COLORS: Readonly<Record<number, AnsiColor>> = {
  30: "black",
  31: "red",
  32: "green",
  33: "yellow",
  34: "blue",
  35: "magenta",
  36: "cyan",
  37: "white",
  90: "bright-black",
  91: "bright-red",
  92: "bright-green",
  93: "bright-yellow",
  94: "bright-blue",
  95: "bright-magenta",
  96: "bright-cyan",
  97: "bright-white",
};

/** High-contrast Tailwind foreground color classes readable on light surfaces. */
const COLOR_CLASSES: Readonly<Record<AnsiColor, string>> = {
  black: "text-neutral-900",
  red: "text-red-700",
  green: "text-emerald-700",
  yellow: "text-amber-700",
  blue: "text-blue-700",
  magenta: "text-fuchsia-700",
  cyan: "text-cyan-700",
  white: "text-neutral-600",
  "bright-black": "text-neutral-500",
  "bright-red": "text-red-600",
  "bright-green": "text-emerald-600",
  "bright-yellow": "text-amber-600",
  "bright-blue": "text-blue-600",
  "bright-magenta": "text-fuchsia-600",
  "bright-cyan": "text-cyan-600",
  "bright-white": "text-neutral-700",
};

// eslint-disable-next-line no-control-regex
const OSC_SEQUENCE = /\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)/g;
// eslint-disable-next-line no-control-regex
const OTHER_ESC_SEQUENCE = /\u001B[@-Z\\\]^_]/g;
// eslint-disable-next-line no-control-regex
const CSI_SEQUENCE = /\u001B\[([0-?]*[ -/]*)([@-~])/g;
// eslint-disable-next-line no-control-regex
const STRAY_ESC = /\u001B/g;

function sameStyle(a: AnsiStyle, b: AnsiStyle): boolean {
  return (
    a.color === b.color &&
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.dim) === Boolean(b.dim) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline)
  );
}

/** Strips all ANSI escape sequences for plain-text Copy/Download output. */
export function stripAnsiCodes(text: string): string {
  return text
    .replace(OSC_SEQUENCE, "")
    .replace(CSI_SEQUENCE, "")
    .replace(OTHER_ESC_SEQUENCE, "")
    .replace(STRAY_ESC, "");
}

/**
 * Parses ANSI SGR sequences into plain-text segments with style metadata.
 * Non-SGR escape sequences (cursor movement, screen clear, OSC, etc.) are stripped safely.
 */
export function parseAnsiSegments(text: string): readonly AnsiSegment[] {
  if (!text) return [];
  const sanitized = text.replace(OSC_SEQUENCE, "").replace(OTHER_ESC_SEQUENCE, "");
  const segments: AnsiSegment[] = [];
  let style: { color?: AnsiColor; bold?: boolean; dim?: boolean; italic?: boolean; underline?: boolean } = {};
  let lastIndex = 0;

  const pushText = (chunk: string) => {
    const clean = chunk.replace(STRAY_ESC, "");
    if (!clean) return;
    const snapshot: AnsiStyle = {
      ...(style.color ? { color: style.color } : {}),
      ...(style.bold ? { bold: true } : {}),
      ...(style.dim ? { dim: true } : {}),
      ...(style.italic ? { italic: true } : {}),
      ...(style.underline ? { underline: true } : {}),
    };
    const prev = segments[segments.length - 1];
    if (prev && sameStyle(prev.style, snapshot)) {
      segments[segments.length - 1] = { text: prev.text + clean, style: prev.style };
    } else {
      segments.push({ text: clean, style: snapshot });
    }
  };

  CSI_SEQUENCE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CSI_SEQUENCE.exec(sanitized)) !== null) {
    if (match.index > lastIndex) {
      pushText(sanitized.slice(lastIndex, match.index));
    }
    lastIndex = match.index + match[0].length;

    const params = match[1];
    const finalByte = match[2];
    if (finalByte !== "m" || !/^[0-9;]*$/.test(params)) {
      continue;
    }

    const codes = params === "" ? [0] : params.split(";").map((part) => (part === "" ? 0 : Number.parseInt(part, 10)));
    for (let i = 0; i < codes.length; i += 1) {
      const code = codes[i];
      if (code === 0) {
        style = {};
      } else if (code === 1) {
        style.bold = true;
      } else if (code === 2) {
        style.dim = true;
      } else if (code === 3) {
        style.italic = true;
      } else if (code === 4) {
        style.underline = true;
      } else if (code === 22) {
        delete style.bold;
        delete style.dim;
      } else if (code === 23) {
        delete style.italic;
      } else if (code === 24) {
        delete style.underline;
      } else if (code === 39) {
        delete style.color;
      } else if (code === 38 || code === 48) {
        // Skip extended 256-color (5;n) or truecolor (2;r;g;b) payload params without misinterpreting them.
        const mode = codes[i + 1];
        if (mode === 5) i += 2;
        else if (mode === 2) i += 4;
      } else if (Object.hasOwn(FG_COLORS, code)) {
        style.color = FG_COLORS[code];
      }
    }
  }

  if (lastIndex < sanitized.length) {
    pushText(sanitized.slice(lastIndex));
  }

  return segments;
}

/** Converts an `AnsiStyle` into Tailwind utility classes, falling back to `defaultColorClass`. */
export function ansiStyleToClassName(style: AnsiStyle, defaultColorClass: string): string {
  const classes: string[] = [style.color ? COLOR_CLASSES[style.color] : defaultColorClass];
  if (style.bold) classes.push("font-semibold");
  if (style.dim) classes.push("opacity-65");
  if (style.italic) classes.push("italic");
  if (style.underline) classes.push("underline");
  return classes.join(" ");
}
