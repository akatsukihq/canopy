"use client";

import { formatBytes } from "@/utils/bytes";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import {
  AnimatePresence,
  MotionConfig,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from "motion/react";
import {
  ArrowUpRight,
  Braces,
  Check,
  ClipboardPaste,
  Copy,
  FileImage,
  FileText,
  KeyRound,
  Plus,
  Sparkles,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { Button, Caption, CodeBlock, Display, H2, Muted, Overline, Select, toast } from "@/components/ui/index.tsx";
import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import {
  detectFileInput,
  detectTextInput,
  INPUT_KIND_META,
  OVERRIDABLE_TEXT_KINDS,
  SAMPLE_INPUTS,
  type DetectedInput,
  type DetectedInputKind,
  type SampleInputPreset,
} from "@/lib/tool-framework/inputDetector";
import { persistToolHandoff, setToolHandoff } from "@/lib/tool-framework/handoff";
import { matchToolsForInput, type MatchableTool, type MatchedTool } from "@/lib/tool-framework/inputMatcher";
import { readTextFileForEditor } from "@/lib/tool-framework/textFileInput";
import type { Locale } from "@/lib/i18n/config";
import type { ResolvedIcon } from "@/lib/tool-framework/icons";
import { createSamplePdfFile, createSamplePngFile } from "./sampleFileGenerators";
import { SmoothHeight } from "./SmoothHeight";
import { SuiteBentoShowcase } from "./SuiteBentoShowcase";
import type { SuiteOverviewCopy } from "./SuiteQuickOverview";
import { ToolExplorerSection } from "./ToolExplorerSection";
import styles from "./homeInteractive.module.css";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

const ACCEPTED_FILE_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/gif",
  "image/svg+xml",
  "application/json",
  "text/csv",
  "text/tab-separated-values",
  "text/yaml",
  "application/x-yaml",
  "application/xml",
  "text/xml",
  "text/html",
  "text/css",
  "text/javascript",
  "application/javascript",
  "text/markdown",
  "text/plain",
  ".json",
  ".csv",
  ".tsv",
  ".yaml",
  ".yml",
  ".xml",
  ".html",
  ".css",
  ".js",
  ".ts",
  ".sql",
  ".md",
  ".mmd",
  ".txt",
  ".log",
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".heic",
].join(",");

const GROUP_LABELS: Readonly<Record<MatchedTool["group"], string>> = {
  convert: "Convert",
  format: "Format",
  inspect: "Inspect",
  edit: "Edit",
  run: "Run",
  encode: "Encode",
};

const SUITE_BADGE: Readonly<Record<MatchableTool["app"], string>> = {
  devtools: "Devtools",
  media: "Media",
  pdf: "PDF",
  design: "Design",
  paperwork: "Paperwork",
  downloaders: "Downloaders",
};

const PLACEHOLDER_EXAMPLES = [
  "Drop a JSON, PDF, PNG, JWT, CSV — or paste anything…",
  "Press ⌘V anywhere to detect your clipboard instantly…",
  "Try #0066FF, a cURL request, or a cron schedule…",
] as const;

function EagerToolIcon({ icon, size = 20 }: { icon: ResolvedIcon; size?: number }) {
  if (icon.kind === "url") {
    return (
      <img
        alt=""
        aria-hidden="true"
        crossOrigin="anonymous"
        decoding="async"
        height={size}
        loading="eager"
        src={icon.url}
        width={size}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: icon.svg }}
      style={{ display: "inline-block", height: size, lineHeight: 0, width: size }}
    />
  );
}

function isBinaryFile(file: File): boolean {
  const mime = file.type.toLowerCase();
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  return (
    mime === "application/pdf" ||
    mime.startsWith("image/") ||
    ["pdf", "png", "jpg", "jpeg", "webp", "heic", "heif", "gif"].includes(ext)
  );
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("[role='dialog']"));
}

function tonePillClasses(tone: DetectedInput["insight"]["statusTone"]): string {
  switch (tone) {
    case "success":
      return "bg-success-soft text-success";
    case "warning":
      return "bg-warning-soft text-warning";
    case "error":
      return "bg-destructive-soft text-destructive";
    default:
      return "bg-accent text-accent-foreground";
  }
}

export function InteractiveHomepage({
  locale,
  suiteCopy,
  tools,
  unavailable,
}: {
  locale: Locale;
  suiteCopy?: SuiteOverviewCopy;
  tools: readonly MatchableTool[];
  unavailable: boolean;
}) {
  const router = useRouter();
  const reducedMotion = useReducedMotion();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const commandInputRef = useRef<HTMLInputElement | null>(null);
  const workbenchRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef(0);

  // Subtle ambient cursor parallax for the floating orbiting artifacts
  const pointerX = useMotionValue(0);
  const pointerY = useMotionValue(0);
  const smoothX = useSpring(pointerX, { stiffness: 90, damping: 24 });
  const smoothY = useSpring(pointerY, { stiffness: 90, damping: 24 });
  const floatLeftX = useTransform(smoothX, [-1, 1], [-12, 12]);
  const floatLeftY = useTransform(smoothY, [-1, 1], [-8, 8]);
  const floatRightX = useTransform(smoothX, [-1, 1], [12, -12]);
  const floatRightY = useTransform(smoothY, [-1, 1], [8, -8]);

  const [textInput, setTextInput] = useState("");
  const [files, setFiles] = useState<readonly File[]>([]);
  const [fileTextSample, setFileTextSample] = useState<string | undefined>(undefined);
  const [overrideKind, setOverrideKind] = useState<DetectedInputKind | null>(null);
  const [activeGroup, setActiveGroup] = useState<"all" | MatchedTool["group"]>("all");
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  const [hoveredArtifactHint, setHoveredArtifactHint] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<{
    url: string;
    width: number;
    height: number;
  } | null>(null);

  const hasInput = files.length > 0 || textInput.trim().length > 0;

  useEffect(() => {
    if (hasInput || reducedMotion) return;
    const timer = window.setInterval(() => {
      setPlaceholderIndex((current) => (current + 1) % PLACEHOLDER_EXAMPLES.length);
    }, 4200);
    return () => window.clearInterval(timer);
  }, [hasInput, reducedMotion]);

  useEffect(() => {
    const primary = files[0];
    if (!primary || !primary.type.startsWith("image/")) {
      setImagePreview(null);
      return;
    }
    const url = URL.createObjectURL(primary);
    let cancelled = false;
    const img = new window.Image();
    img.onload = () => {
      if (!cancelled) {
        setImagePreview({ url, width: img.naturalWidth, height: img.naturalHeight });
      }
    };
    img.onerror = () => {
      if (!cancelled) setImagePreview({ url, width: 0, height: 0 });
    };
    img.src = url;
    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [files]);

  const portalAnchorRef = useRef<HTMLDivElement | null>(null);
  const wasFocusedRef = useRef(false);
  const scrollAnimationRef = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    const enteringFocus = hasInput && !wasFocusedRef.current;
    wasFocusedRef.current = hasInput;
    if (!enteringFocus) return;

    const anchor = portalAnchorRef.current;
    if (!anchor) return;

    scrollAnimationRef.current?.stop();

    // Wait one frame so the unlocked workbench shell is mounted and the page
    // has enough scrollable height for the searchbar to reach the top cleanly.
    let frameId = 0;
    const cancelOnUserScroll = () => {
      scrollAnimationRef.current?.stop();
      scrollAnimationRef.current = null;
    };
    const cancelOnScrollKey = (event: KeyboardEvent) => {
      if (isEditableElement(event.target)) return;
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) {
        cancelOnUserScroll();
      }
    };
    const cancelOnScrollbarDrag = (event: globalThis.PointerEvent) => {
      if (event.clientX >= document.documentElement.clientWidth) {
        cancelOnUserScroll();
      }
    };

    const detachListeners = () => {
      window.removeEventListener("wheel", cancelOnUserScroll);
      window.removeEventListener("touchstart", cancelOnUserScroll);
      window.removeEventListener("pointerdown", cancelOnScrollbarDrag);
      window.removeEventListener("keydown", cancelOnScrollKey);
    };

    frameId = window.requestAnimationFrame(() => {
      const topGap = 24;
      const rawTargetY = anchor.getBoundingClientRect().top + window.scrollY - topGap;
      const maxScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const targetY = Math.max(0, Math.min(rawTargetY, maxScrollY));
      const startY = window.scrollY;

      if (Math.abs(targetY - startY) < 6) return;

      if (reducedMotion) {
        window.scrollTo({ top: targetY, behavior: "auto" });
        return;
      }

      window.addEventListener("wheel", cancelOnUserScroll, { passive: true });
      window.addEventListener("touchstart", cancelOnUserScroll, { passive: true });
      window.addEventListener("pointerdown", cancelOnScrollbarDrag, { passive: true });
      window.addEventListener("keydown", cancelOnScrollKey, { passive: true });

      const controls = animate(startY, targetY, {
        duration: 0.56,
        ease: EASE_OUT,
        onUpdate: (latest) => {
          window.scrollTo(0, latest);
        },
        onComplete: () => {
          detachListeners();
          if (scrollAnimationRef.current === controls) scrollAnimationRef.current = null;
        },
        onStop: () => {
          detachListeners();
        },
      });
      scrollAnimationRef.current = controls;
    });

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [hasInput, reducedMotion]);

  useEffect(() => {
    return () => {
      scrollAnimationRef.current?.stop();
      scrollAnimationRef.current = null;
    };
  }, []);

  const ingestFiles = useCallback(async (incoming: readonly File[], append = false) => {
    if (incoming.length === 0) return;
    setOverrideKind(null);
    setActiveGroup("all");

    const first = incoming[0];
    if (isBinaryFile(first)) {
      setTextInput("");
      setFileTextSample(undefined);
      setFiles((current) =>
        append && current.length > 0 && isBinaryFile(current[0]) ? [...current, ...incoming] : [...incoming],
      );
      return;
    }

    try {
      const read = await readTextFileForEditor(first, { maxEditableBytes: 256_000, previewBytes: 64_000 });
      setFiles([first]);
      setFileTextSample(read.text);
      setTextInput(read.text);
    } catch {
      setFiles([first]);
      setFileTextSample(undefined);
      setTextInput("");
      toast.error("Could not read file contents", {
        description: "Try another UTF-8 text, JSON, CSV, PDF, or image file.",
      });
    }
  }, []);

  const clearInput = useCallback(() => {
    setTextInput("");
    setFiles([]);
    setFileTextSample(undefined);
    setOverrideKind(null);
    setActiveGroup("all");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  useEffect(() => {
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setIsDraggingOver(true);
    };

    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };

    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setIsDraggingOver(false);
    };

    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingOver(false);
      const dropped = Array.from(event.dataTransfer?.files ?? []);
      if (dropped.length > 0) {
        void ingestFiles(dropped);
      }
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [ingestFiles]);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (isEditableElement(event.target)) return;
      const pastedFiles = Array.from(event.clipboardData?.files ?? []);
      if (pastedFiles.length > 0) {
        event.preventDefault();
        void ingestFiles(pastedFiles);
        return;
      }
      const pastedText = event.clipboardData?.getData("text/plain") ?? "";
      if (pastedText.trim().length > 0) {
        event.preventDefault();
        setFiles([]);
        setFileTextSample(undefined);
        setOverrideKind(null);
        setActiveGroup("all");
        setTextInput(pastedText);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [ingestFiles]);

  const detected = useMemo<DetectedInput | null>(() => {
    if (files.length > 0) {
      const sample = isBinaryFile(files[0]) ? undefined : textInput || fileTextSample;
      return detectFileInput(files, sample);
    }
    if (textInput.trim().length > 0) {
      return detectTextInput(textInput);
    }
    return null;
  }, [files, fileTextSample, textInput]);

  const matched = useMemo(() => {
    if (!detected) return null;
    return matchToolsForInput(detected, tools, overrideKind ?? undefined);
  }, [detected, overrideKind, tools]);

  const availableGroups = useMemo(() => {
    if (!matched) return [];
    const counts = new Map<MatchedTool["group"], number>();
    for (const tool of matched.primary) {
      counts.set(tool.group, (counts.get(tool.group) ?? 0) + 1);
    }
    return Array.from(counts.entries());
  }, [matched]);

  const visiblePrimaryTools = useMemo(() => {
    if (!matched) return [];
    if (activeGroup === "all") return matched.primary;
    return matched.primary.filter((tool) => tool.group === activeGroup);
  }, [activeGroup, matched]);

  const handleCopy = useCallback(async (id: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      toast.success(`Copied ${label}`);
      window.setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 1600);
    } catch {
      toast.error("Clipboard copy unavailable", {
        description: "Copy the text directly or open the full tool.",
      });
    }
  }, []);

  const handlePasteButton = useCallback(async () => {
    try {
      const clipboardText = await navigator.clipboard.readText();
      if (!clipboardText.trim()) {
        toast.info("Clipboard is empty", {
          description: "Copy JSON, a JWT, CSV, a color, or drop a file directly.",
        });
        return;
      }
      setFiles([]);
      setFileTextSample(undefined);
      setOverrideKind(null);
      setActiveGroup("all");
      setTextInput(clipboardText);
    } catch {
      commandInputRef.current?.focus();
      toast.info("Press ⌘V or Ctrl+V to paste", {
        description: "Your browser requires a keyboard paste shortcut here.",
      });
    }
  }, []);

  const handleSampleClick = useCallback(
    async (preset: SampleInputPreset) => {
      setOverrideKind(null);
      setActiveGroup("all");
      if (preset.kind === "text" && preset.text) {
        setFiles([]);
        setFileTextSample(undefined);
        setTextInput(preset.text);
        return;
      }
      if (preset.kind === "generated-image") {
        try {
          const samplePng = await createSamplePngFile();
          void ingestFiles([samplePng]);
        } catch {
          toast.error("Could not generate sample PNG");
        }
        return;
      }
      if (preset.kind === "generated-pdf") {
        const samplePdf = createSamplePdfFile();
        void ingestFiles([samplePdf]);
      }
    },
    [ingestFiles],
  );

  const handleSampleById = useCallback(
    (sampleId: string) => {
      const preset = SAMPLE_INPUTS.find((item) => item.id === sampleId);
      if (preset) {
        void handleSampleClick(preset);
      }
    },
    [handleSampleClick],
  );

  const handleFileInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const picked = Array.from(event.target.files ?? []);
      const shouldAppend = files.length > 0 && isBinaryFile(files[0]);
      if (picked.length > 0) {
        void ingestFiles(picked, shouldAppend);
      }
      event.target.value = "";
    },
    [files, ingestFiles],
  );

  const launchTool = useCallback(
    (tool: MatchedTool, event: MouseEvent<HTMLAnchorElement>) => {
      const isModifiedClick = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
      const payload = {
        targetToolId: tool.toolId,
        targetDefinitionKey: tool.definitionKey,
        text: textInput || undefined,
        files: files.length > 0 ? files : undefined,
        sourceLabel: detected?.fileMeta?.name ?? detected?.badge,
      };

      if (isModifiedClick) {
        setToolHandoff(payload);
        void persistToolHandoff(payload);
        return;
      }

      event.preventDefault();
      if (files.length > 0) {
        void persistToolHandoff(payload).finally(() => {
          router.push(tool.href);
        });
      } else {
        setToolHandoff(payload);
        router.push(tool.href);
      }
    },
    [detected?.badge, detected?.fileMeta?.name, files, router, textInput],
  );

  const removeFileAt = useCallback((index: number) => {
    setFiles((current) => {
      const next = current.filter((_, idx) => idx !== index);
      if (next.length === 0) {
        setTextInput("");
        setFileTextSample(undefined);
        setOverrideKind(null);
      }
      return next;
    });
  }, []);

  const jumpToDock = useCallback(() => {
    window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
    window.setTimeout(() => commandInputRef.current?.focus(), reducedMotion ? 0 : 320);
  }, [reducedMotion]);

  function handleHeroPointerMove(event: PointerEvent<HTMLElement>) {
    if (reducedMotion || event.pointerType !== "mouse") return;
    const rect = event.currentTarget.getBoundingClientRect();
    const xPct = ((event.clientX - rect.left) / rect.width) * 100;
    const yPct = ((event.clientY - rect.top) / rect.height) * 100;
    event.currentTarget.style.setProperty("--mx", `${xPct.toFixed(1)}%`);
    event.currentTarget.style.setProperty("--my", `${yPct.toFixed(1)}%`);
    pointerX.set((xPct / 100 - 0.5) * 2);
    pointerY.set((yPct / 100 - 0.5) * 2);
  }

  function handleHeroPointerLeave(event: PointerEvent<HTMLElement>) {
    event.currentTarget.style.setProperty("--mx", "50%");
    event.currentTarget.style.setProperty("--my", "44%");
    pointerX.set(0);
    pointerY.set(0);
  }

  const isBinaryActive = files.length > 0 && isBinaryFile(files[0]);
  const effectiveKindMeta = matched ? INPUT_KIND_META[matched.effectiveKind] : null;

  return (
    <MotionConfig reducedMotion="user">
      <input
        ref={fileInputRef}
        accept={ACCEPTED_FILE_TYPES}
        aria-hidden="true"
        className="sr-only"
        multiple
        onChange={handleFileInputChange}
        tabIndex={-1}
        type="file"
      />

      {/* Full-window drag-and-drop overlay */}
      <AnimatePresence>
        {isDraggingOver ? (
          <motion.div
            animate={{ opacity: 1 }}
            aria-live="polite"
            className="fixed inset-0 z-[70] flex items-center justify-center bg-surface-ink/80 p-6 backdrop-blur-sm"
            exit={{ opacity: 0 }}
            initial={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
          >
            <motion.div
              animate={{ scale: 1, y: 0 }}
              className="flex max-w-md flex-col items-center rounded-[2rem] bg-card px-10 py-12 text-center shadow-2xl"
              exit={{ scale: 0.96, y: 8 }}
              initial={{ scale: 0.95, y: 12 }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
            >
              <div className="flex size-16 items-center justify-center rounded-full bg-accent text-primary">
                <Upload aria-hidden="true" className="size-7" />
              </div>
              <H2 className="mt-5 text-foreground">Release to unlock tools</H2>
              <Muted className="mt-2 text-sm">
                JSON, PDF, PNG, JPG, WebP, CSV, YAML, XML, SQL, HTML, Markdown, or text — detected instantly in your
                browser.
              </Muted>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* =================================================================== */}
      {/* 1. DRIBBBLE-GRADE FLOATING CINEMATIC HERO                           */}
      {/* =================================================================== */}
      <section
        aria-labelledby="interactive-home-heading"
        className={`${styles.heroCanvas} relative overflow-hidden`}
        onPointerLeave={handleHeroPointerLeave}
        onPointerMove={handleHeroPointerMove}
      >
        <div aria-hidden="true" className={styles.heroSpotlight} />
        <div aria-hidden="true" className={styles.grainOverlay} />

        {/* Flowing Dribbble-inspired contour wave ribbons across the open hero */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 size-full"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
          viewBox="0 0 1440 680"
        >
          <defs>
            <linearGradient id="heroRibbon" x1="0%" x2="100%" y1="0%" y2="0%">
              <stop offset="0%" stopColor="#0066FF" stopOpacity="0" />
              <stop offset="30%" stopColor="#0066FF" stopOpacity="0.11" />
              <stop offset="70%" stopColor="#2B85FF" stopOpacity="0.11" />
              <stop offset="100%" stopColor="#0066FF" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[-42, -24, -6, 12, 30, 48].map((offset, idx) => (
            <path
              key={offset}
              d={`M -60 ${440 + offset} C 280 ${310 + offset * 1.3}, 560 ${540 + offset * 0.7}, 860 ${390 + offset} S 1240 ${270 + offset * 1.1}, 1500 ${360 + offset}`}
              stroke="url(#heroRibbon)"
              strokeOpacity={idx === 2 || idx === 3 ? 0.95 : 0.55}
              strokeWidth={idx === 2 ? 1.25 : 0.9}
            />
          ))}
        </svg>

        <div className="relative mx-auto max-w-7xl px-4 pt-5 pb-12 sm:px-6 sm:pt-6 lg:px-8 lg:pt-7 lg:pb-16">
          {/* Hero + orbiting artifacts stay intact in place; search focus smoothly scrolls the viewport here */}
          <div className="relative">
            {/* Orbiting Floating Interactive Artifacts */}
            <motion.div
              animate={{ opacity: 1 }}
              initial={reducedMotion ? false : { opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.24, ease: EASE_OUT }}
            >
              {/* Top-Left: Tactile JSON Micro-Preview Artifact */}
              <motion.button
                className={`${styles.floatingArtifact} group absolute top-7 left-2 z-10 hidden w-[184px] cursor-pointer flex-col gap-1.5 rounded-2xl p-2.5 text-left lg:flex xl:top-9 xl:left-6 xl:w-[212px] xl:gap-2 xl:p-3`}
                onClick={() => handleSampleById("json")}
                onMouseEnter={() => setHoveredArtifactHint("Click to drop payload.json → 18 JSON tools unlock")}
                onMouseLeave={() => setHoveredArtifactHint(null)}
                style={reducedMotion ? undefined : { x: floatLeftX, y: floatLeftY, rotate: -3.5 }}
                transition={{ type: "spring", stiffness: 320, damping: 22 }}
                type="button"
                whileHover={reducedMotion ? undefined : { scale: 1.04, rotate: -0.5 }}
                whileTap={reducedMotion ? undefined : { scale: 0.98 }}
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
                    <Braces aria-hidden="true" className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <span className="block truncate font-mono text-xs font-bold text-foreground">payload.json</span>
                    <span className="flex items-center gap-1 text-[10px] font-semibold text-success">
                      <span className="size-1.5 rounded-full bg-success" />
                      18 tools unlock
                    </span>
                  </div>
                </div>
                <div className="rounded-xl bg-background/90 px-2.5 py-1.5 font-mono text-[10px] leading-relaxed text-muted-foreground ring-1 ring-black/[0.04]">
                  <span className="text-foreground">{"{"}</span> <span className="text-primary">&quot;mode&quot;</span>:{" "}
                  <span className="text-success">&quot;local&quot;</span>,{" "}
                  <span className="text-primary">&quot;ms&quot;</span>: <span className="text-foreground">4</span>{" "}
                  <span className="text-foreground">{"}"}</span>
                </div>
              </motion.button>

              {/* Bottom-Left: Tactile PNG Compression Artboard Card */}
              <motion.button
                className={`${styles.floatingArtifact} group absolute bottom-8 left-2 z-10 hidden w-[188px] cursor-pointer items-center gap-2.5 rounded-2xl p-2 pr-3 text-left lg:flex xl:bottom-10 xl:left-8 xl:w-[214px] xl:gap-3 xl:p-2.5 xl:pr-3.5`}
                onClick={() => handleSampleById("image")}
                onMouseEnter={() => setHoveredArtifactHint("Click to drop banner.png → resize, crop & WebP")}
                onMouseLeave={() => setHoveredArtifactHint(null)}
                style={reducedMotion ? undefined : { x: floatRightX, y: floatLeftY, rotate: 2.8 }}
                transition={{ type: "spring", stiffness: 320, damping: 22 }}
                type="button"
                whileHover={reducedMotion ? undefined : { scale: 1.04, rotate: 0 }}
                whileTap={reducedMotion ? undefined : { scale: 0.98 }}
              >
                <span
                  className={`${styles.checkerboardTint} relative flex size-13 shrink-0 items-center justify-center overflow-hidden rounded-xl ring-1 ring-primary/15`}
                >
                  <img
                    alt=""
                    aria-hidden="true"
                    className="size-full object-cover"
                    decoding="async"
                    height={52}
                    loading="eager"
                    src="https://images.unsplash.com/photo-1552845108-5f775a2ccb9b?auto=format&fit=crop&w=240&q=80"
                    width={52}
                  />
                </span>
                <div className="min-w-0">
                  <span className="block truncate font-mono text-xs font-bold text-foreground">banner.png</span>
                  <span className="block text-[10px] font-medium text-muted-foreground">1200×720 · PNG</span>
                  <span className="mt-1 inline-flex items-center rounded-full bg-success-soft px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-success">
                    -84% WebP
                  </span>
                </div>
              </motion.button>

              {/* Top-Right: Tactile 3-Segment JWT Capsule */}
              <motion.button
                className={`${styles.floatingArtifactTint} group absolute top-8 right-2 z-10 hidden w-[184px] cursor-pointer flex-col gap-1.5 rounded-2xl p-2.5 text-left lg:flex xl:top-10 xl:right-6 xl:w-[212px] xl:gap-2 xl:p-3`}
                onClick={() => handleSampleById("jwt")}
                onMouseEnter={() => setHoveredArtifactHint("Click to decode JWT locally → inspect header & claims")}
                onMouseLeave={() => setHoveredArtifactHint(null)}
                style={reducedMotion ? undefined : { x: floatRightX, y: floatRightY, rotate: 3.5 }}
                transition={{ type: "spring", stiffness: 320, damping: 22 }}
                type="button"
                whileHover={reducedMotion ? undefined : { scale: 1.04, rotate: 0.5 }}
                whileTap={reducedMotion ? undefined : { scale: 0.98 }}
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[linear-gradient(135deg,#0052cc,#2b85ff)] text-white">
                    <KeyRound aria-hidden="true" className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <span className="block truncate font-mono text-xs font-bold text-foreground">eyJhbGciOi…</span>
                    <span className="flex items-center gap-1 text-[10px] font-semibold text-success">
                      <span className="size-1.5 rounded-full bg-success" />
                      JWT · Decode live
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1 font-mono text-[9.5px] font-semibold">
                  <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-primary">HS256</span>
                  <span className="text-muted-foreground/50">.</span>
                  <span className="rounded-md bg-success-soft px-1.5 py-0.5 text-success">claims</span>
                  <span className="text-muted-foreground/50">.</span>
                  <span className="rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground">sig</span>
                </div>
              </motion.button>

              {/* Bottom-Right: Tactile Stacked 2-Page PDF Slip */}
              <motion.button
                className={`${styles.floatingArtifact} group absolute right-2 bottom-8 z-10 hidden w-[186px] cursor-pointer items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left lg:flex xl:right-8 xl:bottom-10 xl:w-[212px] xl:gap-3 xl:px-3.5 xl:py-3`}
                onClick={() => handleSampleById("pdf")}
                onMouseEnter={() => setHoveredArtifactHint("Click to drop contract.pdf → split, merge & compress")}
                onMouseLeave={() => setHoveredArtifactHint(null)}
                style={reducedMotion ? undefined : { x: floatLeftX, y: floatRightY, rotate: -2.8 }}
                transition={{ type: "spring", stiffness: 320, damping: 22 }}
                type="button"
                whileHover={reducedMotion ? undefined : { scale: 1.04, rotate: 0 }}
                whileTap={reducedMotion ? undefined : { scale: 0.98 }}
              >
                <span className="relative flex size-10 shrink-0 items-center justify-center">
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 translate-x-1 -translate-y-0.5 rotate-6 rounded-lg bg-primary/12 ring-1 ring-primary/15"
                  />
                  <span className="relative flex size-9 items-center justify-center rounded-lg bg-white text-destructive shadow-xs ring-1 ring-black/[0.06]">
                    <FileText aria-hidden="true" className="size-4" />
                  </span>
                </span>
                <div className="min-w-0">
                  <span className="block truncate font-mono text-xs font-bold text-foreground">contract.pdf</span>
                  <span className="block text-[10px] font-medium text-muted-foreground">2 pages · Split · Merge</span>
                </div>
              </motion.button>
            </motion.div>

            {/* Centered Editorial Focal Column */}
            <div className="relative z-20 mx-auto max-w-2xl text-center xl:max-w-3xl">
              <div className="pt-7 pb-10 lg:pt-9">
                {/* Expressive handwritten script flourish (already loaded Caveat font!) */}
                <motion.p
                  animate={{ opacity: 1, y: 0 }}
                  className="font-script text-xl font-medium text-primary sm:text-2xl"
                  initial={reducedMotion ? false : { opacity: 0, y: 8 }}
                  transition={{ duration: 0.3, ease: EASE_OUT }}
                >
                  drop anything — watch the right tools appear
                </motion.p>

                {/* Massive Sculpted Centered Headline */}
                <motion.div
                  animate={{ opacity: 1, y: 0 }}
                  initial={reducedMotion ? false : { opacity: 0, y: 14 }}
                  transition={{ duration: 0.38, delay: 0.05, ease: EASE_OUT }}
                >
                  <Display
                    className="mt-2 text-[clamp(2.65rem,5.4vw,4.55rem)] leading-[0.98] font-extrabold tracking-[-0.045em] text-foreground"
                    id="interactive-home-heading"
                  >
                    Everything your files need, <span className={styles.cobaltTextGradient}>unlocked</span> instantly.
                  </Display>
                  <Muted className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-muted-foreground">
                    {tools.length > 0 ? `${tools.length}` : "160+"} browser-native tools for code, PDFs, images, and
                    paperwork. Paste a snippet or drop a file right here — zero uploads, zero signup.
                  </Muted>
                </motion.div>
              </div>

              {/* CENTERPIECE: Luminous Floating Glass Pill Drop Portal */}
              <motion.div
                ref={portalAnchorRef}
                animate={{ opacity: 1, y: 0 }}
                className="mx-auto max-w-2xl scroll-mt-24"
                initial={reducedMotion ? false : { opacity: 0, y: 16 }}
                transition={{ duration: 0.44, delay: 0.1, ease: EASE_OUT }}
              >
                <div
                  className={`${styles.portalGlow} ${hoveredArtifactHint && !hasInput ? styles.portalHintActive : ""} flex flex-wrap items-center gap-2 rounded-3xl p-2.5 pl-3.5 transition-all duration-200 sm:flex-nowrap sm:rounded-full sm:p-2 sm:pl-4`}
                >
                  <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:flex-1">
                    <label className="sr-only" htmlFor="universal-home-input">
                      Drop a file or paste JSON, JWT, CSV, URL, color, or code to unlock matching tools
                    </label>
                    <AnimatePresence initial={false} mode="popLayout">
                      {isBinaryActive ? (
                        <motion.div
                          key="portal-file-chips"
                          animate={{ opacity: 1, scale: 1, x: 0 }}
                          className="flex min-w-0 items-center gap-1.5 overflow-hidden"
                          exit={{ opacity: 0, scale: reducedMotion ? 1 : 0.96, x: reducedMotion ? 0 : -6 }}
                          initial={reducedMotion ? false : { opacity: 0, scale: 0.96, x: -6 }}
                          transition={{ duration: reducedMotion ? 0 : 0.18, ease: EASE_OUT }}
                        >
                          {files.slice(0, 2).map((file, idx) => {
                            const isImg =
                              file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|heic|heif)$/i.test(file.name);
                            return (
                              <Button
                                key={`${file.name}-${file.size}-${idx}`}
                                aria-label={`Remove ${file.name}`}
                                className="h-8 max-w-[320px] origin-left gap-1.5 rounded-full bg-accent px-2.5 text-sm font-medium text-accent-foreground hover:bg-primary/15 hover:text-accent-foreground focus-visible:ring-inset focus-visible:ring-offset-0"
                                onClick={() => removeFileAt(idx)}
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                {isImg ? (
                                  imagePreview && idx === 0 ? (
                                    <img
                                      alt=""
                                      aria-hidden="true"
                                      className="size-4 shrink-0 rounded-xs object-cover ring-1 ring-primary/15"
                                      height={16}
                                      src={imagePreview.url}
                                      width={16}
                                    />
                                  ) : (
                                    <FileImage aria-hidden="true" className="size-4 shrink-0" />
                                  )
                                ) : (
                                  <FileText aria-hidden="true" className="size-4 shrink-0" />
                                )}
                                <span className="truncate">{file.name}</span>
                                <X aria-hidden="true" className="size-3.5 shrink-0" />
                              </Button>
                            );
                          })}
                          {files.length > 2 ? (
                            <span className="shrink-0 rounded-full bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground">
                              +{files.length - 2}
                            </span>
                          ) : null}
                        </motion.div>
                      ) : (
                        <motion.span
                          key="portal-wand-icon"
                          animate={{ opacity: 1, scale: 1 }}
                          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-primary"
                          exit={{ opacity: 0, scale: reducedMotion ? 1 : 0.92 }}
                          initial={reducedMotion ? false : { opacity: 0, scale: 0.92 }}
                          transition={{ duration: reducedMotion ? 0 : 0.16, ease: EASE_OUT }}
                        >
                          <Wand2 aria-hidden="true" className="size-4" />
                        </motion.span>
                      )}
                    </AnimatePresence>

                    <input
                      ref={commandInputRef}
                      autoComplete="off"
                      className="h-10 min-w-[2rem] flex-1 bg-transparent text-left text-sm text-foreground outline-none placeholder:text-muted-foreground"
                      id="universal-home-input"
                      onChange={(event) => {
                        if (isBinaryActive && !event.target.value) return;
                        setFiles([]);
                        setFileTextSample(undefined);
                        setOverrideKind(null);
                        setActiveGroup("all");
                        setTextInput(event.target.value);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Escape" && hasInput) {
                          event.preventDefault();
                          clearInput();
                          return;
                        }
                        if (event.key === "Backspace" && !textInput && isBinaryActive && files.length > 0) {
                          event.preventDefault();
                          removeFileAt(files.length - 1);
                        }
                      }}
                      onPaste={(event) => {
                        const pastedFiles = Array.from(event.clipboardData?.files ?? []);
                        if (pastedFiles.length > 0) {
                          event.preventDefault();
                          void ingestFiles(pastedFiles, isBinaryActive);
                          return;
                        }
                        const pastedText = event.clipboardData?.getData("text/plain") ?? "";
                        if (pastedText.includes("\n") || (isBinaryActive && pastedText.trim().length > 0)) {
                          event.preventDefault();
                          setFiles([]);
                          setFileTextSample(undefined);
                          setOverrideKind(null);
                          setActiveGroup("all");
                          setTextInput(pastedText);
                        }
                      }}
                      placeholder={
                        isBinaryActive ? "" : (hoveredArtifactHint ?? PLACEHOLDER_EXAMPLES[placeholderIndex])
                      }
                      spellCheck={false}
                      type="text"
                      value={isBinaryActive ? "" : textInput.replace(/\r?\n/g, " ").slice(0, 240)}
                    />
                  </div>

                  <div className="flex w-full shrink-0 items-center justify-end gap-1.5 sm:w-auto">
                    {hasInput ? (
                      <Button
                        className="rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                        onClick={clearInput}
                        size="default"
                        type="button"
                        variant="ghost"
                      >
                        <X aria-hidden="true" />
                        Clear
                      </Button>
                    ) : (
                      <Button
                        className="rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                        onClick={() => void handlePasteButton()}
                        size="default"
                        type="button"
                        variant="ghost"
                      >
                        <ClipboardPaste aria-hidden="true" />
                        Paste
                      </Button>
                    )}
                    <Button
                      className={`${styles.gradientButton} rounded-full border-0 px-5`}
                      onClick={() => fileInputRef.current?.click()}
                      size="default"
                      type="button"
                      variant="default"
                    >
                      <Upload aria-hidden="true" />
                      Drop file
                    </Button>
                  </div>
                </div>

                {/* Whisper-light borderless sample triggers */}
                <div className="mt-4 flex flex-wrap items-center justify-center gap-x-1 gap-y-1 text-xs">
                  <span className="mr-1 inline-flex items-center gap-1 font-medium text-muted-foreground">
                    <Sparkles aria-hidden="true" className="size-3 text-primary" />
                    Try live:
                  </span>
                  {SAMPLE_INPUTS.map((preset) => (
                    <Button
                      key={preset.id}
                      className="h-7 rounded-full px-2.5 text-xs font-medium text-foreground/80 hover:bg-white/90 hover:text-primary hover:shadow-2xs"
                      onClick={() => void handleSampleClick(preset)}
                      size="xs"
                      type="button"
                      variant="ghost"
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>

                {/* Quiet trust micro-line */}
                <div className="mt-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-[11px] font-medium text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5 text-foreground/85">
                    <span className="size-1.5 rounded-full bg-success" />
                    Runs locally in your browser
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>No account needed</span>
                  <span aria-hidden="true">·</span>
                  <span>0 KB uploaded</span>
                </div>
              </motion.div>
            </div>
          </div>

          {/* ================================================================= */}
          {/* 2. SCULPTED FLOATING UNLOCKED SHEET (Smooth Height Glide Open)    */}
          {/* ================================================================= */}
          <div ref={workbenchRef}>
            <AnimatePresence initial={false}>
              {hasInput && detected && matched ? (
                <motion.div
                  key="unlocked-workbench-shell"
                  animate={{ height: "auto", opacity: 1 }}
                  className="-mx-4 overflow-hidden px-4 pb-6"
                  exit={{ height: 0, opacity: 0 }}
                  initial={{ height: 0, opacity: 0 }}
                  transition={{
                    height: { duration: reducedMotion ? 0 : 0.46, ease: EASE_OUT },
                    opacity: { duration: reducedMotion ? 0 : 0.28, ease: EASE_OUT },
                  }}
                >
                  <motion.div
                    animate={{ y: 0, scale: 1 }}
                    className="relative z-30 mx-auto mt-6 max-w-6xl overflow-hidden rounded-[2rem] bg-card/96 shadow-[0_24px_64px_-28px_rgba(0,82,204,0.18),0_8px_24px_-12px_rgba(17,18,20,0.08)] ring-1 ring-black/[0.06] backdrop-blur-md"
                    exit={{ y: -8, scale: 0.99 }}
                    initial={{ y: 18, scale: 0.992 }}
                    transition={{ duration: reducedMotion ? 0 : 0.42, ease: EASE_OUT }}
                  >
                    {/* Soft Luminous Top Status Ribbon */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 bg-background/70 px-6 py-4">
                      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-caption text-xs font-semibold ${tonePillClasses(detected.insight.statusTone)}`}
                        >
                          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
                          {overrideKind ? effectiveKindMeta?.label : detected.badge}
                        </span>
                        <span className="truncate text-sm font-semibold text-foreground">
                          {imagePreview && imagePreview.width > 0
                            ? `${detected.insight.headline} · ${imagePreview.width} × ${imagePreview.height} px`
                            : detected.insight.headline}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {!isBinaryActive ? (
                          <div className="flex items-center gap-1.5">
                            <label className="sr-only" htmlFor="detected-format-override">
                              Override detected format
                            </label>
                            <Select
                              aria-label="Detected format"
                              className="h-8 w-auto min-w-[8.5rem] rounded-full bg-card text-xs text-foreground"
                              id="detected-format-override"
                              onChange={(event) => {
                                const value = event.target.value;
                                setOverrideKind(value === "auto" ? null : (value as DetectedInputKind));
                                setActiveGroup("all");
                              }}
                              size="xs"
                              value={overrideKind ?? "auto"}
                            >
                              <option value="auto">Auto: {INPUT_KIND_META[detected.kind].shortLabel}</option>
                              {OVERRIDABLE_TEXT_KINDS.map((kind) => (
                                <option key={kind} value={kind}>
                                  Treat as {INPUT_KIND_META[kind].label}
                                </option>
                              ))}
                            </Select>
                          </div>
                        ) : (
                          <Button
                            className="rounded-full"
                            onClick={() => fileInputRef.current?.click()}
                            size="xs"
                            type="button"
                            variant="outline"
                          >
                            <Plus aria-hidden="true" />
                            {detected.kind === "pdf" ? "Add PDF" : "Add image"}
                          </Button>
                        )}

                        <Button className="rounded-full" onClick={clearInput} size="xs" type="button" variant="ghost">
                          <X aria-hidden="true" />
                          Close
                        </Button>
                      </div>
                    </div>

                    {/* Two-Column Split: Airy Insight + Fluid Borderless Tools */}
                    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,0.84fr)_minmax(0,1.46fr)]">
                      {/* LEFT: Instant Insight + Editable Input */}
                      <div className="flex flex-col gap-5 bg-background/50 p-6 lg:border-r lg:border-border/70">
                        <div>
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <Overline className="text-primary">INSTANT INSIGHT</Overline>
                              {detected.insight.summary ? (
                                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                                  {detected.insight.summary}
                                </p>
                              ) : null}
                            </div>
                            {detected.insight.colorSwatch ? (
                              <div
                                aria-label={`Color preview ${detected.insight.colorSwatch}`}
                                className="size-12 shrink-0 rounded-full shadow-inner ring-1 ring-black/10"
                                style={{ backgroundColor: detected.insight.colorSwatch }}
                              />
                            ) : null}
                          </div>

                          {imagePreview ? (
                            <div className="mt-4 overflow-hidden rounded-2xl bg-card p-2 shadow-2xs">
                              <img
                                alt={files[0]?.name ?? "Dropped image preview"}
                                className="mx-auto max-h-40 w-auto rounded-xl object-contain"
                                height={imagePreview.height || 160}
                                src={imagePreview.url}
                                width={imagePreview.width || 240}
                              />
                            </div>
                          ) : null}

                          {detected.insight.details && detected.insight.details.length > 0 ? (
                            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-y border-border/70 py-3.5">
                              {detected.insight.details.map((item) => (
                                <div key={`${item.label}-${item.value}`} className="min-w-0">
                                  <dt className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                                    {item.label}
                                  </dt>
                                  <dd className="mt-0.5 flex items-center gap-1.5">
                                    <span className="truncate font-mono text-xs font-semibold text-foreground">
                                      {item.value}
                                    </span>
                                    {item.copyValue ? (
                                      <Button
                                        aria-label={`Copy ${item.label}`}
                                        className="size-5 shrink-0"
                                        onClick={() =>
                                          void handleCopy(`detail-${item.label}`, item.copyValue!, item.label)
                                        }
                                        size="icon-xs"
                                        type="button"
                                        variant="ghost"
                                      >
                                        {copiedId === `detail-${item.label}` ? (
                                          <Check aria-hidden="true" className="text-success" />
                                        ) : (
                                          <Copy aria-hidden="true" />
                                        )}
                                      </Button>
                                    ) : null}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          ) : null}

                          {(() => {
                            const detailCopyValues = new Set(
                              (detected.insight.details ?? []).map((d) => d.copyValue).filter(Boolean),
                            );
                            const uniqueQuickActions = (detected.insight.quickActions ?? []).filter(
                              (action) => !detailCopyValues.has(action.copyValue),
                            );
                            return uniqueQuickActions.length > 0 ? (
                              <div className="mt-3.5 flex flex-wrap gap-2">
                                {uniqueQuickActions.map((action) => (
                                  <Button
                                    key={action.id}
                                    className="rounded-full"
                                    onClick={() =>
                                      void handleCopy(action.id, action.copyValue, action.label.toLowerCase())
                                    }
                                    size="xs"
                                    type="button"
                                    variant="outline"
                                  >
                                    {copiedId === action.id ? (
                                      <Check aria-hidden="true" className="text-success" />
                                    ) : (
                                      <Copy aria-hidden="true" />
                                    )}
                                    {action.label}
                                  </Button>
                                ))}
                              </div>
                            ) : null;
                          })()}

                          {detected.insight.previewCode ? (
                            <div className="mt-4">
                              <span className="mb-1.5 block text-[11px] font-semibold text-muted-foreground">
                                {detected.insight.previewCode.label}
                              </span>
                              <CodeBlock className="max-h-36 overflow-auto rounded-2xl bg-card p-3 text-xs">
                                <SyntaxHighlight
                                  code={detected.insight.previewCode.code}
                                  language={detected.insight.previewCode.language}
                                />
                              </CodeBlock>
                            </div>
                          ) : null}
                        </div>

                        {isBinaryActive ? (
                          <div className="flex flex-col gap-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold text-muted-foreground">
                                Loaded {files.length === 1 ? "file" : `${files.length} files`}
                              </span>
                              <Button
                                onClick={() => fileInputRef.current?.click()}
                                size="xs"
                                type="button"
                                variant="ghost"
                              >
                                Replace / add more
                              </Button>
                            </div>
                            <ul className="divide-y divide-border/70">
                              {files.map((file, idx) => (
                                <li
                                  key={`${file.name}-${file.size}-${idx}`}
                                  className="flex items-center justify-between gap-2 py-2 text-xs"
                                >
                                  <div className="flex min-w-0 items-center gap-2">
                                    {file.type.startsWith("image/") ? (
                                      <FileImage aria-hidden="true" className="size-4 shrink-0 text-primary" />
                                    ) : (
                                      <FileText aria-hidden="true" className="size-4 shrink-0 text-primary" />
                                    )}
                                    <span className="truncate font-medium text-foreground">{file.name}</span>
                                    <span className="shrink-0 text-muted-foreground">{formatBytes(file.size)}</span>
                                  </div>
                                  <Button
                                    aria-label={`Remove ${file.name}`}
                                    onClick={() => removeFileAt(idx)}
                                    size="icon-xs"
                                    type="button"
                                    variant="ghost"
                                  >
                                    <X aria-hidden="true" />
                                  </Button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : (
                          <div className="flex flex-1 flex-col">
                            <div className="mb-1.5 flex items-center justify-between gap-2">
                              <label
                                className="text-xs font-semibold text-muted-foreground"
                                htmlFor="active-home-editor"
                              >
                                {files[0] ? `Source · ${files[0].name}` : "Live editable input"}
                              </label>
                              <Button
                                onClick={() => fileInputRef.current?.click()}
                                size="xs"
                                type="button"
                                variant="ghost"
                              >
                                <Upload aria-hidden="true" />
                                Load file
                              </Button>
                            </div>
                            <textarea
                              className="min-h-[124px] w-full flex-1 resize-y rounded-2xl bg-card p-3.5 font-mono text-xs leading-relaxed text-foreground outline-none ring-1 ring-border transition-shadow focus:ring-2 focus:ring-primary"
                              id="active-home-editor"
                              onChange={(event) => {
                                setTextInput(event.target.value);
                                if (!event.target.value.trim()) {
                                  setFiles([]);
                                  setFileTextSample(undefined);
                                  setOverrideKind(null);
                                }
                              }}
                              spellCheck={false}
                              value={textInput}
                            />
                          </div>
                        )}
                      </div>

                      {/* RIGHT: Fluid Unlocked Tools Deck */}
                      <div className="flex flex-col p-6">
                        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border/70 pb-4">
                          <div>
                            <H2 className="text-lg font-bold">
                              {matched.primary.length}{" "}
                              {matched.primary.length === 1 ? "tool unlocked" : "tools unlocked"}
                            </H2>
                            <Caption className="mt-0.5 block text-muted-foreground">
                              Click any tool — your {effectiveKindMeta?.shortLabel ?? "input"} arrives pre-loaded.
                            </Caption>
                          </div>

                          {availableGroups.length > 1 ? (
                            <div
                              className="flex flex-wrap items-center gap-1"
                              role="group"
                              aria-label="Filter unlocked tools"
                            >
                              <Button
                                className="rounded-full"
                                onClick={() => setActiveGroup("all")}
                                size="xs"
                                type="button"
                                variant={activeGroup === "all" ? "default" : "ghost"}
                              >
                                All ({matched.primary.length})
                              </Button>
                              {availableGroups.map(([group, count]) => (
                                <Button
                                  key={group}
                                  className="rounded-full"
                                  onClick={() => setActiveGroup(group)}
                                  size="xs"
                                  type="button"
                                  variant={activeGroup === group ? "default" : "ghost"}
                                >
                                  {GROUP_LABELS[group]} ({count})
                                </Button>
                              ))}
                            </div>
                          ) : null}
                        </div>

                        <SmoothHeight
                          duration={0.28}
                          watchKey={`${matched.effectiveKind}-${activeGroup}-${visiblePrimaryTools.length}`}
                        >
                          {visiblePrimaryTools.length > 0 ? (
                            <div className="mt-3 grid gap-1 sm:grid-cols-2">
                              {visiblePrimaryTools.slice(0, 12).map((tool, index) => (
                                <motion.div
                                  key={tool.toolId}
                                  animate={{ opacity: 1, y: 0 }}
                                  initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                                  transition={{
                                    duration: 0.16,
                                    delay: reducedMotion ? 0 : Math.min(index * 0.018, 0.16),
                                    ease: EASE_OUT,
                                  }}
                                >
                                  <a
                                    className="group flex items-center gap-3.5 rounded-2xl px-3 py-3 text-left transition-colors duration-150 hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    data-unlocked-tool={tool.definitionKey}
                                    href={tool.href}
                                    onClick={(event) => launchTool(tool, event)}
                                  >
                                    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-background text-primary transition-colors group-hover:bg-card">
                                      <EagerToolIcon icon={tool.icon} size={22} />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-2">
                                        <span className="truncate font-heading text-sm font-semibold text-foreground group-hover:text-primary">
                                          {tool.name}
                                        </span>
                                        <span className="text-[10px] font-medium text-muted-foreground">
                                          {SUITE_BADGE[tool.app]}
                                        </span>
                                      </div>
                                      <p className="mt-0.5 truncate text-xs text-muted-foreground">{tool.actionHint}</p>
                                    </div>
                                    <ArrowUpRight
                                      aria-hidden="true"
                                      className="size-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary"
                                    />
                                  </a>
                                </motion.div>
                              ))}
                            </div>
                          ) : (
                            <div className="py-10 text-center">
                              <Muted className="text-sm">
                                No tools in this filter group. Switch back to All or change the format override.
                              </Muted>
                            </div>
                          )}
                        </SmoothHeight>

                        {visiblePrimaryTools.length > 12 ? (
                          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border/70 pt-3 text-xs">
                            <span className="font-medium text-muted-foreground">More:</span>
                            {visiblePrimaryTools.slice(12).map((tool) => (
                              <a
                                key={tool.toolId}
                                className="inline-flex items-center gap-1 font-medium text-foreground transition-colors hover:text-primary"
                                data-unlocked-tool={tool.definitionKey}
                                href={tool.href}
                                onClick={(event) => launchTool(tool, event)}
                              >
                                {tool.name}
                                <ArrowUpRight aria-hidden="true" className="size-3" />
                              </a>
                            ))}
                          </div>
                        ) : null}

                        {matched.secondary.length > 0 ? (
                          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border/70 pt-4 text-xs">
                            <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                              Also works with
                            </span>
                            {matched.secondary.map((tool) => (
                              <a
                                key={tool.toolId}
                                className="inline-flex items-center gap-1.5 font-medium text-foreground/85 transition-colors hover:text-primary"
                                data-unlocked-tool={tool.definitionKey}
                                href={tool.href}
                                onClick={(event) => launchTool(tool, event)}
                              >
                                <span>{tool.name}</span>
                                <ArrowUpRight aria-hidden="true" className="size-3 text-muted-foreground" />
                              </a>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </motion.div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* 2. LIVING MARQUEE + FAST SUITE SWITCHER + INTERACTIVE SHOWCASE      */}
      {/* =================================================================== */}
      <SuiteBentoShowcase locale={locale} onTrySample={handleSampleById} suiteCopy={suiteCopy} tools={tools} />

      {/* =================================================================== */}
      {/* 4. AIRY EXPLORER + SCULPTED FLOATING OBSIDIAN CLOSING ISLAND        */}
      {/* =================================================================== */}
      <ToolExplorerSection
        locale={locale}
        onJumpToDock={jumpToDock}
        onTrySample={handleSampleById}
        tools={tools}
        unavailable={unavailable}
      />
    </MotionConfig>
  );
}
