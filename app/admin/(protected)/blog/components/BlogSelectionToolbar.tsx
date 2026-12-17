"use client";

import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import {
  ArrowUp,
  CircleHelp,
  ListPlus,
  Minimize2,
  SlidersHorizontal,
  Smile,
  Sparkles,
  SpellCheck,
  TextCursorInput,
} from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Input,
} from "@/components/ui/index.tsx";
import {
  RichSelectionToolbar,
  selectedRichText,
  type RichSelectionOverrideView,
} from "@/components/rich-editor/RichSelectionToolbar";
import { captureAssistantSelection } from "../lib/assistantSelection";
import { BlogInlineAssistant, highlightInlineSelection } from "./BlogInlineAssistant";
import styles from "./BlogInlineAssistant.module.css";

type Props = {
  editor: Editor | null;
  disabled?: boolean;
  postId: string;
};

export function BlogSelectionToolbar({ editor, disabled = false, postId }: Props) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [improveOpen, setImproveOpen] = useState(false);
  const [inline, setInline] = useState<{
    target: ReturnType<typeof captureAssistantSelection>;
    instruction: string;
  } | null>(null);
  const [prompt, setPrompt] = useState("");
  const [aiMenu, setAiMenu] = useState<"actions" | "prompt">("actions");
  const [dismissRequest, setDismissRequest] = useState(0);
  const [dismissSignal, setDismissSignal] = useState(0);
  const inlineRef = useRef(inline);
  inlineRef.current = inline;

  useEffect(() => {
    return () => {
      inlineRef.current?.target.dispose();
    };
  }, []);

  useEffect(() => {
    if (!editor || disabled || inline || aiMenu !== "prompt") return;
    const { from, to } = editor.state.selection;
    if (from === to) return;
    const clear = highlightInlineSelection(editor, from, to, styles.aiSelection);
    const scrollTarget = editor.view.dom.closest<HTMLElement>("[data-blog-editor-scroll]") ?? undefined;
    const frame = requestAnimationFrame(() => {
      if (editor.isDestroyed) return;
      editor.view.dispatch(
        editor.state.tr.setMeta("blogSelection", {
          type: "updateOptions",
          options: {
            options: {
              strategy: "fixed" as const,
              placement: "bottom" as const,
              offset: 8,
              flip: { padding: 12 },
              shift: { padding: 12 },
              scrollTarget,
            },
          },
        }),
      );
      editor.view.dispatch(editor.state.tr.setMeta("blogSelection", "show"));
      editor.view.dispatch(editor.state.tr.setMeta("blogSelection", "updatePosition"));
      toolbarRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      clear();
    };
  }, [editor, disabled, inline, aiMenu]);

  if (!editor || disabled) return null;
  const currentEditor = editor;

  function improve(instruction: string) {
    if (!selectedRichText(currentEditor)) return;
    setInline({ target: captureAssistantSelection(currentEditor), instruction });
    setImproveOpen(false);
  }

  function closeInline(restore: boolean) {
    const target = inlineRef.current?.target;
    const range = target?.range;
    target?.dispose();
    inlineRef.current = null;
    setInline(null);
    setImproveOpen(false);
    setAiMenu("actions");
    if (restore && range) currentEditor.commands.setTextSelection(range);
    if (restore) currentEditor.view.focus();
    setDismissSignal((value) => value + 1);
  }

  const overrideView: RichSelectionOverrideView | null = inline
    ? {
        ariaLabel: "Improve selected text",
        className: styles.inlineBubble,
        placement: "bottom",
        virtualRange: inline.target.range,
        onEscape: () => setDismissRequest((value) => value + 1),
        onOutsideDismiss: () => setDismissRequest((value) => value + 1),
        content: (
          <BlogInlineAssistant
            editor={currentEditor}
            postId={postId}
            instruction={inline.instruction}
            target={inline.target}
            dismissRequest={dismissRequest}
            onClose={closeInline}
          />
        ),
      }
    : aiMenu === "prompt"
      ? {
          ariaLabel: "Ask AI",
          className: styles.promptBubble,
          placement: "bottom",
          virtualRange: currentEditor.state.selection,
          onEscape: () => {
            setAiMenu("actions");
            currentEditor.view.focus();
          },
          onOutsideDismiss: () => {
            setAiMenu("actions");
          },
          content: (
            <form
              className={styles.prompt}
              onSubmit={(event) => {
                event.preventDefault();
                if (prompt.trim()) improve(prompt.trim());
              }}
            >
              <Input
                autoFocus
                aria-label="AI instruction"
                placeholder="Ask AI to edit your selection…"
                value={prompt}
                maxLength={8000}
                onChange={(event) => setPrompt(event.target.value)}
              />
              <Button size="icon-sm" aria-label="Send instruction" type="submit" disabled={!prompt.trim()}>
                <ArrowUp aria-hidden="true" />
              </Button>
            </form>
          ),
        }
      : null;

  const improveSlot = (
    <DropdownMenu modal={false} open={improveOpen} onOpenChange={setImproveOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          className={improveOpen ? styles.improve : undefined}
          aria-label="Improve selected text"
          onMouseDown={(event) => event.preventDefault()}
        >
          <Sparkles aria-hidden="true" />
          Improve
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        data-blog-improve-menu
        align="start"
        side="bottom"
        sideOffset={8}
        collisionPadding={12}
        className={`${styles.menu} ${styles.improveMenu}`}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <SlidersHorizontal aria-hidden="true" />
            Adjust tone
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent
            data-blog-improve-menu
            aria-label="Adjust tone"
            sideOffset={4}
            collisionPadding={12}
            className={`${styles.menu} ${styles.toneMenu}`}
          >
            {["Professional", "Friendly", "Confident", "Casual"].map((tone) => (
              <DropdownMenuItem key={tone} onSelect={() => improve(`Change the tone to ${tone.toLowerCase()}`)}>
                {tone}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {(
          [
            ["Fix spelling & grammar", SpellCheck],
            ["Extend text", ListPlus],
            ["Reduce text", Minimize2],
            ["Simplify text", CircleHelp],
            ["Emojify", Smile],
          ] as const
        ).map(([label, Icon]) => (
          <DropdownMenuItem key={label} onSelect={() => improve(label)}>
            <Icon aria-hidden="true" />
            {label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator className={`${styles.menuDivider} m-0`} />
        <DropdownMenuItem onSelect={() => setAiMenu("prompt")}>
          <Sparkles aria-hidden="true" />
          Ask AI…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => improve("Complete sentence")}>
          <TextCursorInput aria-hidden="true" />
          Complete sentence
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <RichSelectionToolbar
      editor={editor}
      disabled={disabled}
      includeH1={false}
      pluginKey="blogSelection"
      portalMenuSelector="[data-blog-improve-menu]"
      extraSlot={improveSlot}
      overrideView={overrideView}
      toolbarRef={toolbarRef}
      dismissSignal={dismissSignal}
      onSelectionReset={() => {
        if (inlineRef.current) {
          const range = inlineRef.current.target.range;
          if (
            !range ||
            (currentEditor.view.hasFocus() &&
              (currentEditor.state.selection.from !== range.from || currentEditor.state.selection.to !== range.to))
          )
            setDismissRequest((value) => value + 1);
          return;
        }
        setImproveOpen(false);
        setAiMenu("actions");
      }}
    />
  );
}
