import { DOMParser, Fragment, Slice } from "@tiptap/pm/model";
import type { EditorProps } from "@tiptap/pm/view";
import { Marked, type TokenizerAndRendererExtension } from "marked";
import { MAX_MATH_LENGTH, matchInlineMath } from "@/lib/markdown/math";

export type MarkdownToEditorHtmlOptions = {
  /** Minimum heading level emitted (2 for articles whose title owns h1; 1 for full Markdown documents). */
  minHeadingLevel?: 1 | 2;
  /** Whether Markdown image syntax `![alt](src)` renders as `<img>` rather than literal text. */
  allowImages?: boolean;
};

const DATA_IMAGE_SRC = /^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[A-Za-z0-9+/=\s]+$/i;
const MAX_DATA_IMAGE_LENGTH = 4 * 1024 * 1024;

export function isSafeMarkdownImageSrc(input: string): boolean {
  const src = input.trim();
  if (!src) return false;
  if (src.startsWith("data:")) {
    return src.length <= MAX_DATA_IMAGE_LENGTH && DATA_IMAGE_SRC.test(src);
  }
  if (src.length > 2048 || /[\u0000-\u0020\u007f\\]/u.test(src)) return false;
  if (/^\/(?!\/)/.test(src) || /^\.\.?\//.test(src)) return true;
  try {
    const url = new URL(src);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function createSafeInlineTagExtension(): TokenizerAndRendererExtension {
  return {
    name: "richSafeInlineTag",
    level: "inline",
    start: (source) => source.search(/<(?:u|sup|sub)>/i),
    tokenizer(source) {
      const match = /^<(u|sup|sub)>([^<\n]+)<\/\1>/i.exec(source);
      if (!match) return;
      return {
        type: "richSafeInlineTag",
        raw: match[0],
        tag: match[1].toLowerCase(),
        tokens: this.lexer.inlineTokens(match[2]),
      };
    },
    renderer(token) {
      const tag = token.tag === "sup" || token.tag === "sub" ? token.tag : "u";
      return `<${tag}>${this.parser.parseInline(token.tokens ?? [])}</${tag}>`;
    },
  };
}

function createMarkdownParser({ minHeadingLevel = 2, allowImages = false }: Required<MarkdownToEditorHtmlOptions>) {
  return new Marked({
    breaks: true,
    extensions: [
      {
        name: "richBlockMath",
        level: "block",
        start: (source) => source.indexOf("$$"),
        tokenizer(source) {
          const match = /^\$\$[ \t]*\n?([\s\S]+?)\n?\$\$(?:[ \t]*\n|$)/.exec(source);
          if (match && match[1].trim() && match[1].length <= MAX_MATH_LENGTH)
            return { type: "richBlockMath", raw: match[0], latex: match[1].trim() };
        },
        renderer: (token) => {
          return `<div data-type="block-math" data-latex="${escapeHtml(token.latex)}"></div>`;
        },
      },
      {
        name: "richInlineMath",
        level: "inline",
        start: (source) => source.indexOf("$"),
        tokenizer(source) {
          const match = matchInlineMath(source);
          if (match && match.latex.length <= MAX_MATH_LENGTH) return { type: "richInlineMath", ...match };
        },
        renderer: (token) => {
          return `<span data-type="inline-math" data-latex="${escapeHtml(token.latex)}"></span>`;
        },
      },
      {
        name: "richHighlight",
        level: "inline",
        start: (source) => source.indexOf("=="),
        tokenizer(source) {
          const match = /^==([^\s=](?:[^=\n]*?[^\s=])?)==/.exec(source);
          if (!match) return;
          return {
            type: "richHighlight",
            raw: match[0],
            tokens: this.lexer.inlineTokens(match[1]),
          };
        },
        renderer(token) {
          return `<mark>${this.parser.parseInline(token.tokens ?? [])}</mark>`;
        },
      },
      ...(allowImages ? [createSafeInlineTagExtension()] : []),
    ],
    renderer: {
      heading({ depth, tokens }) {
        const level = Math.max(minHeadingLevel, Math.min(6, depth));
        return `<h${level}>${this.parser.parseInline(tokens)}</h${level}>`;
      },
      html({ text }) {
        return escapeHtml(text);
      },
      image({ href, title, text, raw }) {
        if (!allowImages || !isSafeMarkdownImageSrc(href)) {
          return escapeHtml(raw);
        }
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
        return `<img src="${escapeHtml(href.trim())}" alt="${escapeHtml(text ?? "")}"${titleAttr}>`;
      },
      link({ href, tokens }) {
        const label = this.parser.parseInline(tokens);
        if (href.length > 2048 || /[\u0000-\u0020\u007f\\]/u.test(href)) return label;
        if (!/^\/(?!\/)|^#/.test(href)) {
          try {
            const url = new URL(href);
            if (!["http:", "https:", "mailto:"].includes(url.protocol) || url.username || url.password) return label;
          } catch {
            return label;
          }
        }
        return `<a href="${escapeHtml(href)}">${label}</a>`;
      },
      code({ text, lang }) {
        const language = lang?.split(/\s/)[0] ?? "";
        const attribute = /^[a-zA-Z0-9_+-]{1,40}$/.test(language) ? ` class="language-${language}"` : "";
        return `<pre><code${attribute}>${escapeHtml(text)}</code></pre>`;
      },
      list(token) {
        if (token.ordered && (Number(token.start) < 1 || Number(token.start) > 1000000)) token.start = 1;
        if (token.ordered || !token.items.some((item) => item.task)) return false;
        if (token.items.some((item) => !item.task)) {
          const groups: (typeof token.items)[] = [];
          for (const item of token.items) {
            const previous = groups.at(-1);
            if (previous && previous[0].task === item.task) previous.push(item);
            else groups.push([item]);
          }
          return groups.map((items) => this.list({ ...token, items })).join("");
        }
        return `<ul data-type="taskList">${token.items
          .map((item) => {
            const tokens = item.tokens
              .filter((child) => child.type !== "checkbox")
              .map((child) =>
                child.type === "paragraph"
                  ? { ...child, tokens: child.tokens?.filter((inline) => inline.type !== "checkbox") ?? [] }
                  : child,
              );
            const content = this.parser.parse(tokens);
            return `<li data-type="taskItem" data-checked="${!!item.checked}">${content}</li>`;
          })
          .join("")}</ul>`;
      },
    },
  });
}

const parserCache = new Map<string, Marked>();

function getParser(options?: MarkdownToEditorHtmlOptions): Marked {
  const minHeadingLevel = options?.minHeadingLevel ?? 2;
  const allowImages = options?.allowImages ?? false;
  const key = `${minHeadingLevel}:${allowImages}`;
  let parser = parserCache.get(key);
  if (!parser) {
    parser = createMarkdownParser({ minHeadingLevel, allowImages });
    parserCache.set(key, parser);
  }
  return parser;
}

export function markdownToEditorHtml(text: string, options?: MarkdownToEditorHtmlOptions): string {
  return getParser(options).parse(text, { async: false });
}

/** Native HTML and code-block pastes bypass this plain-text clipboard parser. */
export function createMarkdownClipboardParser(
  options?: MarkdownToEditorHtmlOptions,
): NonNullable<EditorProps["clipboardTextParser"]> {
  return (text, context, plain, view) => {
    const schema = view.state.schema;
    if (plain || !text.trim()) {
      return Slice.maxOpen(
        Fragment.from(
          text
            .split(/(?:\r\n?|\n)+/)
            .map((line) => schema.nodes.paragraph.create(null, line ? schema.text(line, context.marks()) : undefined)),
        ),
      );
    }
    const container = document.createElement("div");
    container.innerHTML = markdownToEditorHtml(text, options);
    return DOMParser.fromSchema(schema).parseSlice(container, { context, preserveWhitespace: true });
  };
}
