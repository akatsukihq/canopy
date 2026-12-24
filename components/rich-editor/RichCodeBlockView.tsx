"use client";

import { useState } from "react";
import { Code2, Eye } from "lucide-react";
import { NodeViewContent, NodeViewWrapper, useEditorState, type NodeViewProps } from "@tiptap/react";
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/index.tsx";
import { MermaidDiagram } from "@/components/content/MermaidDiagram";
import { CopyCode } from "@/components/content/CopyCode";
import richStyles from "./RichEditor.module.css";

const PLAIN_LANGUAGE = "__plain__";

export const CODE_BLOCK_LANGUAGES: readonly { readonly value: string; readonly label: string }[] = [
  { value: PLAIN_LANGUAGE, label: "Plain text" },
  { value: "bash", label: "Bash" },
  { value: "c", label: "C" },
  { value: "cpp", label: "C++" },
  { value: "csharp", label: "C#" },
  { value: "css", label: "CSS" },
  { value: "csv", label: "CSV" },
  { value: "dbml", label: "DBML" },
  { value: "diff", label: "Diff" },
  { value: "dockerfile", label: "Dockerfile" },
  { value: "go", label: "Go" },
  { value: "graphql", label: "GraphQL" },
  { value: "html", label: "HTML" },
  { value: "http", label: "HTTP" },
  { value: "ini", label: "INI" },
  { value: "java", label: "Java" },
  { value: "javascript", label: "JavaScript" },
  { value: "json", label: "JSON" },
  { value: "kotlin", label: "Kotlin" },
  { value: "markdown", label: "Markdown" },
  { value: "mermaid", label: "Mermaid" },
  { value: "php", label: "PHP" },
  { value: "prisma", label: "Prisma" },
  { value: "python", label: "Python" },
  { value: "robots", label: "robots.txt" },
  { value: "ruby", label: "Ruby" },
  { value: "rust", label: "Rust" },
  { value: "scss", label: "SCSS" },
  { value: "sql", label: "SQL" },
  { value: "swift", label: "Swift" },
  { value: "toml", label: "TOML" },
  { value: "tsv", label: "TSV" },
  { value: "typescript", label: "TypeScript" },
  { value: "xml", label: "XML" },
  { value: "yaml", label: "YAML" },
];

const LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  console: "bash",
  shellsession: "bash",
  h: "c",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hh: "cpp",
  cs: "csharp",
  "c#": "csharp",
  patch: "diff",
  docker: "dockerfile",
  gql: "graphql",
  htm: "html",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsonc: "json",
  json5: "json",
  kt: "kotlin",
  kts: "kotlin",
  md: "markdown",
  mdx: "markdown",
  mmd: "mermaid",
  py: "python",
  python3: "python",
  rb: "ruby",
  rs: "rust",
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  yml: "yaml",
  txt: PLAIN_LANGUAGE,
  text: PLAIN_LANGUAGE,
  plain: PLAIN_LANGUAGE,
  plaintext: PLAIN_LANGUAGE,
};

const LANGUAGE_LABELS = new Map(CODE_BLOCK_LANGUAGES.map((item) => [item.value, item.label]));

export function resolveCodeBlockLanguage(language: string | null | undefined): string {
  const trimmed = typeof language === "string" ? language.trim() : "";
  if (!trimmed) return PLAIN_LANGUAGE;
  const normalized = trimmed.toLowerCase();
  if (LANGUAGE_LABELS.has(normalized)) return normalized;
  return LANGUAGE_ALIASES[normalized] ?? trimmed;
}

export function getCodeBlockLanguageLabel(language: string | null | undefined): string {
  const resolved = resolveCodeBlockLanguage(language);
  return LANGUAGE_LABELS.get(resolved) ?? resolved;
}

export function RichCodeBlockView({ editor, node, updateAttributes }: NodeViewProps) {
  const editable = useEditorState({ editor, selector: ({ editor: current }) => current.isEditable });
  const [showSource, setShowSource] = useState(false);
  const language = typeof node.attrs.language === "string" ? node.attrs.language.trim() : "";
  const selectValue = resolveCodeBlockLanguage(language);
  const isMermaid = selectValue === "mermaid";
  const hasPreset = LANGUAGE_LABELS.has(selectValue);

  function handleLanguageChange(next: string) {
    if (!editor.isEditable) return;
    updateAttributes({ language: next === PLAIN_LANGUAGE ? null : next });
  }

  const languageControl = editable ? (
    <Select value={selectValue} onValueChange={handleLanguageChange}>
      <SelectTrigger
        size="xs"
        aria-label="Code block language"
        className="!h-6 !min-h-6 w-auto gap-1 rounded-md border-transparent bg-transparent !px-1.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground data-[state=open]:bg-accent data-[state=open]:text-accent-foreground [&>svg]:!size-3"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start" position="popper" className="min-w-[8.5rem]">
        {!hasPreset && <SelectItem value={selectValue}>{selectValue}</SelectItem>}
        {CODE_BLOCK_LANGUAGES.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  ) : (
    <span className={richStyles.codeBlockLanguageLabel}>{getCodeBlockLanguageLabel(language)}</span>
  );

  return (
    <NodeViewWrapper>
      <div className={richStyles.codeBlockCard}>
        <div contentEditable={false} className={richStyles.codeBlockHeader}>
          {languageControl}
          <div className={richStyles.codeBlockHeaderActions}>
            {isMermaid && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="!h-6 !min-h-6 rounded-md !px-1.5 text-xs font-medium text-muted-foreground"
                onClick={() => setShowSource((current) => !current)}
              >
                {showSource ? <Eye aria-hidden="true" /> : <Code2 aria-hidden="true" />}
                {showSource ? "Preview diagram" : editable ? "Edit source" : "View source"}
              </Button>
            )}
            <CopyCode code={node.textContent} inline />
          </div>
        </div>
        {isMermaid && !showSource && (
          <div contentEditable={false} className={richStyles.codeBlockDiagram}>
            <MermaidDiagram source={node.textContent} />
          </div>
        )}
        <pre className={richStyles.codeBlockPre} hidden={isMermaid && !showSource} spellCheck={false}>
          <NodeViewContent<"code"> as="code" className={language ? `language-${language}` : undefined} />
        </pre>
      </div>
    </NodeViewWrapper>
  );
}
