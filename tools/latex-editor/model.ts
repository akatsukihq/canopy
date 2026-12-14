import katex from "katex";

import { ToolError } from "../../lib/tool-framework/run.ts";

export type MathBackground = "transparent" | "white" | "cream";

export type LatexEditorSettings = {
  readonly displayMode: boolean;
  readonly fontSize: number;
  readonly textColor: string;
  readonly backgroundColor: MathBackground;
};

export const DEFAULT_LATEX_SETTINGS: LatexEditorSettings = {
  displayMode: true,
  fontSize: 28,
  textColor: "#0f172a",
  backgroundColor: "white",
};

export const MATH_BACKGROUND_HEX: Record<MathBackground, string | null> = {
  transparent: null,
  white: "#ffffff",
  cream: "#faf6ed",
};

export type MathPaletteItem = {
  readonly symbol: string;
  readonly label: string;
  readonly snippet: string;
};

export type MathPaletteGroup = {
  readonly id: string;
  readonly label: string;
  readonly items: readonly MathPaletteItem[];
};

export const MATH_PALETTE_GROUPS: readonly MathPaletteGroup[] = [
  {
    id: "common",
    label: "Fractions & Roots",
    items: [
      { symbol: "a/b", label: "Fraction", snippet: "\\frac{a}{b}" },
      { symbol: "√x", label: "Square root", snippet: "\\sqrt{x}" },
      { symbol: "ⁿ√x", label: "Nth root", snippet: "\\sqrt[n]{x}" },
      { symbol: "xⁿ", label: "Superscript", snippet: "x^{n}" },
      { symbol: "xᵢ", label: "Subscript", snippet: "x_{i}" },
      { symbol: "xᵢⁿ", label: "Sub & superscript", snippet: "x_{i}^{n}" },
      { symbol: "±", label: "Plus-minus", snippet: "\\pm " },
      { symbol: "≠", label: "Not equal", snippet: "\\neq " },
      { symbol: "≤", label: "Less or equal", snippet: "\\le " },
      { symbol: "≥", label: "Greater or equal", snippet: "\\ge " },
    ],
  },
  {
    id: "calculus",
    label: "Calculus & Sums",
    items: [
      { symbol: "∫", label: "Definite integral", snippet: "\\int_{a}^{b} f(x)\\,dx" },
      { symbol: "∬", label: "Double integral", snippet: "\\iint_{D} f(x,y)\\,dA" },
      { symbol: "∮", label: "Contour integral", snippet: "\\oint_{C} \\mathbf{F} \\cdot d\\mathbf{r}" },
      { symbol: "∑", label: "Summation", snippet: "\\sum_{i=1}^{n} a_i" },
      { symbol: "∏", label: "Product", snippet: "\\prod_{i=1}^{n} x_i" },
      { symbol: "lim", label: "Limit", snippet: "\\lim_{x \\to \\infty} f(x)" },
      { symbol: "∂/∂x", label: "Partial derivative", snippet: "\\frac{\\partial f}{\\partial x}" },
      { symbol: "∇", label: "Nabla / gradient", snippet: "\\nabla " },
      { symbol: "∞", label: "Infinity", snippet: "\\infty" },
    ],
  },
  {
    id: "matrices",
    label: "Matrices & Alignment",
    items: [
      {
        symbol: "(·)",
        label: "Parenthesis matrix",
        snippet: "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}",
      },
      {
        symbol: "[·]",
        label: "Bracket matrix",
        snippet: "\\begin{bmatrix} 1 & 0 \\\\ 0 & 1 \\end{bmatrix}",
      },
      {
        symbol: "|·|",
        label: "Determinant",
        snippet: "\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}",
      },
      {
        symbol: "{cases",
        label: "Piecewise cases",
        snippet: "\\begin{cases} x & \\text{if } x \\ge 0 \\\\ -x & \\text{if } x < 0 \\end{cases}",
      },
      {
        symbol: "aligned",
        label: "Aligned equations",
        snippet: "\\begin{aligned} y &= mx + b \\\\ &= 2x + 1 \\end{aligned}",
      },
    ],
  },
  {
    id: "greek",
    label: "Greek Letters",
    items: [
      { symbol: "α", label: "Alpha", snippet: "\\alpha" },
      { symbol: "β", label: "Beta", snippet: "\\beta" },
      { symbol: "γ", label: "Gamma", snippet: "\\gamma" },
      { symbol: "δ", label: "Delta", snippet: "\\delta" },
      { symbol: "ε", label: "Epsilon", snippet: "\\varepsilon" },
      { symbol: "θ", label: "Theta", snippet: "\\theta" },
      { symbol: "λ", label: "Lambda", snippet: "\\lambda" },
      { symbol: "μ", label: "Mu", snippet: "\\mu" },
      { symbol: "π", label: "Pi", snippet: "\\pi" },
      { symbol: "ρ", label: "Rho", snippet: "\\rho" },
      { symbol: "σ", label: "Sigma", snippet: "\\sigma" },
      { symbol: "φ", label: "Phi", snippet: "\\phi" },
      { symbol: "ω", label: "Omega", snippet: "\\omega" },
      { symbol: "Δ", label: "Capital Delta", snippet: "\\Delta" },
      { symbol: "Ω", label: "Capital Omega", snippet: "\\Omega" },
    ],
  },
];

export const LATEX_STARTER_EXAMPLES: readonly { readonly label: string; readonly latex: string }[] = [
  {
    label: "Quadratic formula",
    latex: "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}",
  },
  {
    label: "Euler's identity",
    latex: "e^{i\\pi} + 1 = 0",
  },
  {
    label: "Maxwell's equations",
    latex:
      "\\begin{aligned}\n\\nabla \\cdot \\mathbf{E} &= \\frac{\\rho}{\\varepsilon_0} \\\\\n\\nabla \\cdot \\mathbf{B} &= 0 \\\\\n\\nabla \\times \\mathbf{E} &= -\\frac{\\partial \\mathbf{B}}{\\partial t} \\\\\n\\nabla \\times \\mathbf{B} &= \\mu_0 \\mathbf{J} + \\mu_0 \\varepsilon_0 \\frac{\\partial \\mathbf{E}}{\\partial t}\n\\end{aligned}",
  },
  {
    label: "Matrix determinant",
    latex:
      "\\det(A) = \\begin{vmatrix} a & b & c \\\\ d & e & f \\\\ g & h & i \\end{vmatrix} = a(ei - fh) - b(di - fg) + c(dh - eg)",
  },
];

export type RenderedLatex = {
  readonly html: string;
  readonly mathml: string;
  readonly svg: string;
  readonly commandCount: number;
};

export function parseLatexSettings(raw: Partial<Record<string, unknown>>): LatexEditorSettings {
  const rawFont = Number(raw.fontSize);
  const fontSize = Number.isFinite(rawFont)
    ? Math.max(16, Math.min(48, Math.round(rawFont)))
    : DEFAULT_LATEX_SETTINGS.fontSize;

  const bg = raw.backgroundColor;
  const backgroundColor: MathBackground =
    bg === "transparent" || bg === "white" || bg === "cream" ? bg : DEFAULT_LATEX_SETTINGS.backgroundColor;

  const colorStr =
    typeof raw.textColor === "string" && raw.textColor.trim() ? raw.textColor.trim() : DEFAULT_LATEX_SETTINGS.textColor;

  return {
    displayMode: typeof raw.displayMode === "boolean" ? raw.displayMode : DEFAULT_LATEX_SETTINGS.displayMode,
    fontSize,
    textColor: colorStr,
    backgroundColor,
  };
}

function cleanSyntaxErrorMessage(raw: string): string {
  return raw
    .replace(/KaTeX\s+parse\s+error:\s*/gi, "")
    .replace(/KaTeX/gi, "LaTeX")
    .trim();
}

function extractMathMlElement(rendered: string): string {
  const match = /<math\b[\s\S]*<\/math>/i.exec(rendered);
  return match ? match[0] : rendered;
}

function sanitizeColor(value: string): string {
  const trimmed = value.trim();
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)) return trimmed;
  if (/^(?:rgb|hsl)a?\([^<>;"']+\)$/i.test(trimmed)) return trimmed;
  if (/^[a-z]{3,20}$/i.test(trimmed)) return trimmed;
  return "#0f172a";
}

function estimateEquationBox(
  source: string,
  fontSize: number,
  displayMode: boolean,
): { width: number; height: number } {
  const lines = source.split(/\\\\|\r?\n/).filter((line) => line.trim().length > 0);
  const lineCount = Math.max(1, lines.length);
  const longestVisible = lines.reduce((longest, line) => {
    const stripped = line
      .replace(/\\(?:begin|end)\{[^}]*\}/g, "")
      .replace(/\\[a-zA-Z]+/g, "XX")
      .replace(/[{}^_&\\]/g, "");
    return Math.max(longest, stripped.length);
  }, 6);

  const hasTallOps = /\\(?:frac|int|iint|oint|sum|prod|begin\{[pv]?matrix\}|begin\{bmatrix\}|begin\{cases\})/.test(
    source,
  );
  const paddingX = Math.round(fontSize * 1.3);
  const paddingY = Math.round(fontSize * 1.1);
  const width = Math.max(180, Math.min(1400, Math.ceil(longestVisible * fontSize * 0.62 + paddingX * 2)));
  const lineHeight = fontSize * (displayMode && hasTallOps ? 2.6 : 1.7);
  const height = Math.max(88, Math.min(1200, Math.ceil(lineCount * lineHeight + paddingY * 2)));
  return { width, height };
}

/** Builds a self-contained SVG embedding standard MathML so no external font URLs are required. */
export function buildEquationSvg(
  mathml: string,
  settings: LatexEditorSettings,
  dimensions?: { readonly width: number; readonly height: number },
  sourceFallback = "",
): string {
  const box = dimensions ?? estimateEquationBox(sourceFallback, settings.fontSize, settings.displayMode);
  const width = Math.max(80, Math.ceil(box.width));
  const height = Math.max(56, Math.ceil(box.height));
  const bgHex = MATH_BACKGROUND_HEX[settings.backgroundColor];
  const color = sanitizeColor(settings.textColor);
  const bgRect = bgHex ? `\n  <rect width="${width}" height="${height}" rx="12" fill="${bgHex}" />` : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${bgRect}
  <foreignObject x="0" y="0" width="${width}" height="${height}">
    <div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:${color};font-size:${settings.fontSize}px;line-height:1.4;font-family:'STIX Two Math','Cambria Math','Latin Modern Math',Georgia,serif;box-sizing:border-box;padding:16px 24px;">
      ${mathml}
    </div>
  </foreignObject>
</svg>`;
}

export function renderLatexExpression(source: string, settings: LatexEditorSettings): RenderedLatex {
  const trimmed = source.trim();
  if (!trimmed) {
    throw new ToolError(
      "empty-latex",
      "Enter a LaTeX math expression to preview.",
      "Type a formula or pick one of the starter examples.",
    );
  }

  try {
    const html = katex.renderToString(trimmed, {
      displayMode: settings.displayMode,
      output: "htmlAndMathml",
      throwOnError: true,
      trust: false,
      strict: "ignore",
      maxExpand: 1000,
      maxSize: 20,
    });

    const rawMathMl = katex.renderToString(trimmed, {
      displayMode: settings.displayMode,
      output: "mathml",
      throwOnError: true,
      trust: false,
      strict: "ignore",
      maxExpand: 1000,
      maxSize: 20,
    });
    const mathml = extractMathMlElement(rawMathMl);
    const svg = buildEquationSvg(mathml, settings, undefined, trimmed);
    const commandCount = (trimmed.match(/\\[a-zA-Z]+/g) ?? []).length;

    return { html, mathml, svg, commandCount };
  } catch (error) {
    const message = error instanceof Error ? cleanSyntaxErrorMessage(error.message) : "Invalid LaTeX syntax.";
    throw new ToolError(
      "latex-syntax-error",
      `LaTeX syntax error: ${message}`,
      "Check matching braces { }, command spelling, and \\begin{...} / \\end{...} pairs.",
    );
  }
}

/** Rasterizes an equation SVG into a high-DPI PNG Blob via Canvas with a safe fallback. */
export async function exportEquationPng(
  svg: string,
  settings: LatexEditorSettings,
  dimensions: { readonly width: number; readonly height: number },
  fallbackText: string,
  scale = 3,
): Promise<Blob> {
  if (typeof document === "undefined") {
    throw new Error("PNG export requires a browser environment.");
  }

  const width = Math.max(80, Math.ceil(dimensions.width));
  const height = Math.max(56, Math.ceil(dimensions.height));
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas rendering is unavailable in this browser.");
  }

  ctx.scale(scale, scale);
  const bgHex = MATH_BACKGROUND_HEX[settings.backgroundColor];
  if (bgHex) {
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, width, height);
  } else {
    ctx.clearRect(0, 0, width, height);
  }

  try {
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    ctx.drawImage(image, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG encoding failed."))), "image/png");
    });
  } catch {
    // Fallback if a browser blocks foreignObject rasterization
    const fallbackCanvas = document.createElement("canvas");
    fallbackCanvas.width = width * scale;
    fallbackCanvas.height = height * scale;
    const fctx = fallbackCanvas.getContext("2d");
    if (!fctx) throw new Error("Canvas rendering is unavailable in this browser.");
    fctx.scale(scale, scale);
    if (bgHex) {
      fctx.fillStyle = bgHex;
      fctx.fillRect(0, 0, width, height);
    }
    fctx.fillStyle = sanitizeColor(settings.textColor);
    fctx.font = `${settings.fontSize}px 'STIX Two Math', 'Cambria Math', Georgia, serif`;
    fctx.textAlign = "center";
    fctx.textBaseline = "middle";
    fctx.fillText(fallbackText, width / 2, height / 2, width - 32);

    return new Promise<Blob>((resolve, reject) => {
      fallbackCanvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Could not encode the PNG image."))),
        "image/png",
      );
    });
  }
}
