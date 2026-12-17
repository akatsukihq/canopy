"use client";

import { useState } from "react";
import { NodeViewContent, NodeViewWrapper, useEditorState, type NodeViewProps } from "@tiptap/react";
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/index.tsx";
import { MermaidDiagram } from "@/components/content/MermaidDiagram";
import { CopyCode } from "@/components/content/CopyCode";
import codeStyles from "@/components/content/codeHighlight.module.css";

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

export function RichCodeBlockView({ editor, node, updateAttributes }: NodeViewProps) {
  const editable = useEditorState({ editor, selector: ({ editor: current }) => current.isEditable });
  const [showSource, setShowSource] = useState(false);
  const language = typeof node.attrs.language === "string" ? node.attrs.language.trim() : "";
  const isMermaid = language.toLowerCase() === "mermaid";
  const selectValue = language || PLAIN_LANGUAGE;
  const hasPreset = CODE_BLOCK_LANGUAGES.some((item) => item.value === selectValue);

  function handleLanguageChange(next: string) {
    if (!editor.isEditable) return;
    updateAttributes({ language: next === PLAIN_LANGUAGE ? null : next });
  }

  const languageSelect = editable ? (
    <Select value={selectValue} onValueChange={handleLanguageChange}>
      <SelectTrigger
        size="xs"
        aria-label="Code block language"
        className="w-auto min-w-[6.5rem] bg-card/90 text-xs backdrop-blur-[2px]"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" position="popper">
        {!hasPreset && <SelectItem value={selectValue}>{selectValue}</SelectItem>}
        {CODE_BLOCK_LANGUAGES.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  ) : null;

  return (
    <NodeViewWrapper>
      {isMermaid && (
        <div contentEditable={false}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">Mermaid diagram</span>
            <div className="flex items-center gap-1.5">
              {!showSource && languageSelect}
              <Button type="button" size="sm" variant="ghost" onClick={() => setShowSource(!showSource)}>
                {showSource ? "Preview diagram" : "Edit source"}
              </Button>
            </div>
          </div>
          {!showSource && <MermaidDiagram source={node.textContent} />}
        </div>
      )}
      <div className={codeStyles.codeBlock} hidden={isMermaid && !showSource}>
        <pre>
          <NodeViewContent<"code"> as="code" className={language ? `language-${language}` : undefined} />
        </pre>
        {editable ? (
          <div contentEditable={false} className="absolute top-1.5 right-1.5 z-10 flex items-center gap-1">
            <span className="[&>div]:static">
              <CopyCode code={node.textContent} />
            </span>
            {languageSelect}
          </div>
        ) : (
          <CopyCode code={node.textContent} />
        )}
      </div>
    </NodeViewWrapper>
  );
}
