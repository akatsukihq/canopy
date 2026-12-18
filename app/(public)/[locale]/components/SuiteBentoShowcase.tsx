"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowRight,
  ArrowUpRight,
  Braces,
  Check,
  Copy,
  FileCheck2,
  FileImage,
  FileSpreadsheet,
  FileText,
  KeyRound,
  MoveHorizontal,
  Plus,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { Button, H2, Muted, Overline, SmartToolsLogoMark, toast } from "@/components/ui/index.tsx";
import { SyntaxHighlight } from "@/components/content/SyntaxHighlight";
import { localizeHref, type Locale } from "@/lib/i18n/config";
import type { ResolvedIcon } from "@/lib/tool-framework/icons";
import type { MatchableTool } from "@/lib/tool-framework/inputMatcher";
import { SmoothHeight } from "./SmoothHeight";
import { SuiteQuickOverview, type SuiteOverviewCopy } from "./SuiteQuickOverview";
import styles from "./homeInteractive.module.css";

const EASE = [0.22, 1, 0.36, 1] as const;

const DEV_TRANSFORM_PRESETS = [
  {
    id: "json-ts",
    label: "JSON → TS",
    inputLabel: "payload.json",
    inputLang: "json",
    inputCode: `{
  "tool": "SmartTools",
  "mode": "local",
  "latencyMs": 3,
  "verified": true
}`,
    outputLabel: "SmartToolsPayload.ts",
    outputLang: "typescript",
    outputCode: `export interface SmartToolsPayload {
  tool: string;
  mode: "local" | "worker";
  latencyMs: number;
  verified: boolean;
}`,
    href: "/devtools/json-to-typescript",
    sampleId: "json",
    latency: "<2ms",
    note: "4 fields inferred · Strict TypeScript interface",
  },
  {
    id: "jwt-claims",
    label: "JWT → Claims",
    inputLabel: "authorization.jwt",
    inputLang: "text",
    inputCode: `eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9
.eyJzdWIiOiJ1c3JfODQyMSIsIm5hbWUiOiJBbGV4IFJpdmVyYSIsInJvbGUiOiJhZG1pbiIsImV4cCI6MTg5MzQ1NjAwMH0
.signature_placeholder_demo`,
    outputLabel: "claims.json",
    outputLang: "json",
    outputCode: `{
  "header": { "alg": "HS256", "typ": "JWT" },
  "payload": {
    "sub": "usr_8421",
    "name": "Alex Rivera",
    "role": "admin",
    "exp": "2030-01-01T00:00:00Z"
  }
}`,
    href: "/devtools/jwt-decoder",
    sampleId: "jwt",
    latency: "<1ms",
    note: "HS256 header & claims decoded locally · Zero network",
  },
  {
    id: "curl-fetch",
    label: "cURL → fetch()",
    inputLabel: "request.sh",
    inputLang: "bash",
    inputCode: `curl -X POST https://api.example.com/v2/invoices \\
  -H "Authorization: Bearer tok_live_demo" \\
  -H "Content-Type: application/json" \\
  -d '{"customer":"Acme Co","total":2400}'`,
    outputLabel: "fetchInvoice.js",
    outputLang: "javascript",
    outputCode: `const res = await fetch("https://api.example.com/v2/invoices", {
  method: "POST",
  headers: {
    Authorization: "Bearer tok_live_demo",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ customer: "Acme Co", total: 2400 }),
});
const data = await res.json();`,
    href: "/devtools/curl-to-fetch",
    sampleId: "curl",
    latency: "<2ms",
    note: "Headers & JSON body mapped to native Fetch API",
  },
  {
    id: "cron-runs",
    label: "Cron → Runs",
    inputLabel: "schedule.cron",
    inputLang: "text",
    inputCode: `0 9 * * 1-5

┌─── minute (0)
│ ┌─ hour (9)
│ │ ┌ day of month (*)
│ │ │ ┌ month (*)
│ │ │ │ ┌ day of week (Mon–Fri)`,
    outputLabel: "next-runs.txt",
    outputLang: "text",
    outputCode: `At 09:00 AM, Monday through Friday (UTC)

Next 3 weekday runs:
1. Thu, Dec 10, 2026 · 09:00 UTC
2. Fri, Dec 11, 2026 · 09:00 UTC
3. Mon, Dec 14, 2026 · 09:00 UTC`,
    href: "/devtools/cron-parser",
    sampleId: "cron",
    latency: "<1ms",
    note: "POSIX 5-field expression · Next 3 runs computed",
  },
] as const;

type DevTransformPresetId = (typeof DEV_TRANSFORM_PRESETS)[number]["id"];

const DETECTED_FORMAT_PILLS = ["JSON", "PDF", "PNG", "JWT", "CSV"] as const;

const MEDIA_RATIOS = {
  "16:9": {
    width: "86%",
    height: "54%",
    dims: "1920 × 1080",
    origKb: 920,
    outKb: 142,
    savedPct: 84,
    photoUrl: "https://images.unsplash.com/photo-1552845108-5f775a2ccb9b?auto=format&fit=crop&w=1200&q=85",
    photoAlt: "Layered blue mountain silhouettes fading into a misty horizon under a clear sky",
    credit: "Unsplash · Alpine Ridge",
  },
  "1:1": {
    width: "56%",
    height: "74%",
    dims: "1080 × 1080",
    origKb: 920,
    outKb: 118,
    savedPct: 87,
    photoUrl: "https://images.unsplash.com/photo-1515268064940-5150b7c29f35?auto=format&fit=crop&w=1200&q=85",
    photoAlt: "Snow-capped mountain peaks under a clear blue daytime sky",
    credit: "Unsplash · Peak Daylight",
  },
  "4:5": {
    width: "48%",
    height: "80%",
    dims: "1080 × 1350",
    origKb: 920,
    outKb: 158,
    savedPct: 82,
    photoUrl: "https://images.unsplash.com/photo-1515266591878-f93e32bc5937?auto=format&fit=crop&w=1200&q=85",
    photoAlt: "Aerial view of misty blue mountain ridges",
    credit: "Unsplash · Aerial Crest",
  },
} as const;

const INFOGRAPHIC_FLOWS = [
  {
    id: "json",
    label: "payload.json",
    sub: "JSON data",
    icon: Braces,
    accent: "#0066FF",
    unlockedCount: 18,
    outputs: ["JSON Formatter", "JSON → YAML", "JSON → CSV", "JSON → TypeScript"],
    insight: "Valid JSON · Tree + Schema + Table",
  },
  {
    id: "image",
    label: "banner.png",
    sub: "PNG graphic",
    icon: FileImage,
    accent: "#0052CC",
    unlockedCount: 12,
    outputs: ["PNG → WebP", "Compress Image", "Resize Image", "Strip EXIF"],
    insight: "PNG · 1200×720 · Excludes JPG-only tools",
  },
  {
    id: "pdf",
    label: "contract.pdf",
    sub: "PDF document",
    icon: FileText,
    accent: "#2B85FF",
    unlockedCount: 13,
    outputs: ["Split PDF", "Compress PDF", "Merge PDF", "PDF → PNG"],
    insight: "PDF · Local Web Worker page engine",
  },
  {
    id: "jwt",
    label: "eyJhbGciOi…",
    sub: "Auth JWT",
    icon: KeyRound,
    accent: "#12A150",
    unlockedCount: 4,
    outputs: ["JWT Decoder", "Expiry Checker", "Bearer Parser", "Base64 Decode"],
    insight: "HS256 · Claims decoded without server",
  },
  {
    id: "csv",
    label: "sales.csv",
    sub: "CSV table",
    icon: FileSpreadsheet,
    accent: "#0052CC",
    unlockedCount: 12,
    outputs: ["CSV Viewer", "CSV → JSON", "Markdown Table", "Filter & Sort"],
    insight: "Rows & columns detected automatically",
  },
] as const;

const MARQUEE_PRIORITY_KEYS = [
  "json-formatter",
  "split-pdf",
  "png-to-webp",
  "jwt-decoder",
  "invoice-generator",
  "compress-image",
  "json-to-typescript",
  "merge-pdf",
  "csv-to-json",
  "crop-image",
  "curl-to-fetch",
  "receipt-generator",
  "watermark-pdf",
  "color-converter",
  "sql-compiler",
  "cron-parser",
  "base64-decoder",
  "pdf-to-png",
  "regex-tester",
  "password-generator",
  "qr-code-generator",
  "markdown-previewer",
] as const;

function MarqueeIcon({ icon }: { icon: ResolvedIcon }) {
  if (icon.kind === "url") {
    return (
      <img
        alt=""
        aria-hidden="true"
        crossOrigin="anonymous"
        decoding="async"
        height={18}
        loading="eager"
        src={icon.url}
        width={18}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: icon.svg }}
      style={{ display: "inline-block", height: 18, lineHeight: 0, width: 18 }}
    />
  );
}

export function SuiteBentoShowcase({
  locale,
  suiteCopy,
  tools,
  onTrySample,
}: {
  locale: Locale;
  suiteCopy?: SuiteOverviewCopy;
  tools: readonly MatchableTool[];
  onTrySample: (sampleId: string) => void;
}) {
  const reduced = useReducedMotion();
  const [activeFlowIndex, setActiveFlowIndex] = useState(0);
  const [devPresetId, setDevPresetId] = useState<DevTransformPresetId>("json-ts");
  const [copiedPresetId, setCopiedPresetId] = useState<DevTransformPresetId | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const [mediaRatio, setMediaRatio] = useState<keyof typeof MEDIA_RATIOS>("16:9");
  const [lensPos, setLensPos] = useState(52);
  const lensContainerRef = useRef<HTMLDivElement | null>(null);
  const lensDraggingRef = useRef(false);
  const [includeRush, setIncludeRush] = useState(false);
  const [includeTax, setIncludeTax] = useState(false);
  const [invoicePaid, setInvoicePaid] = useState(true);

  const devCount = tools.filter((t) => t.app === "devtools" || t.app === "design").length;
  const mediaCount = tools.filter((t) => t.app === "media" || t.app === "pdf").length;
  const paperworkCount = tools.filter((t) => t.app === "paperwork").length;

  const { rowOne, rowTwo } = useMemo(() => {
    const byKey = new Map(tools.map((t) => [t.definitionKey, t] as const));
    const curated = MARQUEE_PRIORITY_KEYS.map((k) => byKey.get(k)).filter((t): t is MatchableTool => t !== undefined);
    const pool = curated.length >= 12 ? curated : tools.slice(0, 22);
    const mid = Math.ceil(pool.length / 2);
    return {
      rowOne: pool.slice(0, mid),
      rowTwo: pool.slice(mid),
    };
  }, [tools]);

  const activeFlow = INFOGRAPHIC_FLOWS[activeFlowIndex];
  const devPreset = DEV_TRANSFORM_PRESETS.find((p) => p.id === devPresetId) ?? DEV_TRANSFORM_PRESETS[0];
  const ratioSpec = MEDIA_RATIOS[mediaRatio];

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const handleCopyOutput = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(devPreset.outputCode);
      setCopiedPresetId(devPreset.id);
      toast.success(`Copied ${devPreset.outputLabel}`);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedPresetId(null);
      }, 1800);
    } catch {
      toast.error("Clipboard copy unavailable", {
        description: "Select the output text directly or open the full tool.",
      });
    }
  }, [devPreset]);

  const updateLensFromClientX = useCallback((clientX: number) => {
    const container = lensContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0) return;
    const rawPct = ((clientX - rect.left) / rect.width) * 100;
    const clamped = Math.min(86, Math.max(14, rawPct));
    setLensPos(+clamped.toFixed(1));
  }, []);

  const handleLensPointerDown = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      lensDraggingRef.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      updateLensFromClientX(event.clientX);
    },
    [updateLensFromClientX],
  );

  const handleLensPointerMove = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      if (!lensDraggingRef.current) return;
      updateLensFromClientX(event.clientX);
    },
    [updateLensFromClientX],
  );

  const handleLensPointerEnd = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    lensDraggingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  const handleLensKeyDown = useCallback((event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault();
      setLensPos((prev) => Math.max(14, +(prev - 4).toFixed(1)));
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault();
      setLensPos((prev) => Math.min(86, +(prev + 4).toFixed(1)));
    } else if (event.key === "Home") {
      event.preventDefault();
      setLensPos(14);
    } else if (event.key === "End") {
      event.preventDefault();
      setLensPos(86);
    }
  }, []);

  const totalToolCount = tools.length > 0 ? tools.length : 170;
  const barDevCount = tools.length > 0 ? devCount : 133;
  const barMediaCount = tools.length > 0 ? mediaCount : 30;
  const barPaperworkCount = tools.length > 0 ? paperworkCount : 7;
  const barSum = Math.max(barDevCount + barMediaCount + barPaperworkCount, 1);

  const invoiceSubtotal = 2400 + 1850 + (includeRush ? 450 : 0);
  const invoiceTax = includeTax ? Math.round(invoiceSubtotal * 0.1) : 0;
  const invoiceTotal = invoiceSubtotal + invoiceTax;
  const formatUsd = (amount: number) =>
    `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  // Exact DOM-measured Y centers relative to the SVG rail container (zero ResizeObserver).
  // Defaults match the SSR layout so there is zero jump on initial hydration.
  const leftColRef = useRef<HTMLDivElement | null>(null);
  const railBoxRef = useRef<HTMLDivElement | null>(null);
  const rightCardRef = useRef<HTMLDivElement | null>(null);
  const [railCoords, setRailCoords] = useState<{
    height: number;
    hubY: number;
    leftYs: number[];
    rightYs: number[];
  }>({
    height: 300,
    hubY: 150,
    leftYs: [26, 88, 150, 212, 274],
    rightYs: [93.25, 133.25, 173.25, 213.25],
  });

  useLayoutEffect(() => {
    const offsetTopWithin = (el: HTMLElement, ancestor: HTMLElement): number => {
      let top = 0;
      let node: HTMLElement | null = el;
      while (node && node !== ancestor) {
        top += node.offsetTop;
        node = node.offsetParent as HTMLElement | null;
      }
      return top;
    };

    const measure = () => {
      const railBox = railBoxRef.current;
      const leftCol = leftColRef.current;
      const rightCard = rightCardRef.current;
      if (!railBox || !leftCol || !rightCard) return;

      const boxRect = railBox.getBoundingClientRect();
      if (boxRect.height < 40) return;

      const leftButtons = Array.from(leftCol.querySelectorAll<HTMLButtonElement>("button"));
      const activePanel = rightCard.querySelector<HTMLElement>(`[data-flow-panel="${activeFlow.id}"]`);
      const rightButtons = activePanel
        ? Array.from(activePanel.querySelectorAll<HTMLButtonElement>("ul li button"))
        : [];
      if (leftButtons.length === 0 || rightButtons.length === 0) return;

      const leftColRect = leftCol.getBoundingClientRect();
      const rightCardRect = rightCard.getBoundingClientRect();

      const leftYs = leftButtons.map((btn) => {
        const y = leftColRect.top + offsetTopWithin(btn, leftCol) + btn.offsetHeight / 2 - boxRect.top;
        return +y.toFixed(2);
      });
      const rightYs = rightButtons.map((btn) => {
        const y = rightCardRect.top + offsetTopWithin(btn, rightCard) + btn.offsetHeight / 2 - boxRect.top;
        return +y.toFixed(2);
      });
      const height = +boxRect.height.toFixed(2);
      const hubY = +(height / 2).toFixed(2);

      setRailCoords((prev) => {
        const same =
          Math.abs(prev.height - height) < 0.5 &&
          prev.leftYs.length === leftYs.length &&
          prev.rightYs.length === rightYs.length &&
          prev.leftYs.every((v, i) => Math.abs(v - leftYs[i]) < 0.5) &&
          prev.rightYs.every((v, i) => Math.abs(v - rightYs[i]) < 0.5);
        return same ? prev : { height, hubY, leftYs, rightYs };
      });
    };

    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [activeFlow.id]);

  const { height: railHeight, hubY, leftYs: flowYs, rightYs: outputYs } = railCoords;

  return (
    <>
      {/* ================================================================= */}
      {/* LIVING DUAL-TRACK TOOL MARQUEE                                    */}
      {/* ================================================================= */}
      {rowOne.length > 0 ? (
        <section aria-label="Featured live tools" className="overflow-x-clip bg-card pt-5 pb-4">
          <div className={`${styles.marqueeGroup} ${styles.marqueeMask} space-y-3 py-2.5`}>
            <div className={`${styles.marqueeTrackLeft} gap-3`}>
              {[...rowOne, ...rowOne].map((tool, idx) => (
                <Link
                  key={`r1-${tool.toolId}-${idx}`}
                  className="inline-flex shrink-0 items-center gap-2.5 rounded-full bg-background/85 px-4 py-2 text-xs font-semibold text-foreground shadow-[0_6px_18px_-12px_rgba(0,102,255,0.22)] ring-1 ring-primary/10 transition-[transform,background-color,color] duration-150 hover:-translate-y-0.5 hover:bg-accent hover:text-primary"
                  href={tool.href}
                >
                  <MarqueeIcon icon={tool.icon} />
                  <span>{tool.name}</span>
                </Link>
              ))}
            </div>

            {rowTwo.length > 0 ? (
              <div className={`${styles.marqueeTrackRight} gap-3`}>
                {[...rowTwo, ...rowTwo].map((tool, idx) => (
                  <Link
                    key={`r2-${tool.toolId}-${idx}`}
                    className="inline-flex shrink-0 items-center gap-2.5 rounded-full bg-background/85 px-4 py-2 text-xs font-semibold text-foreground shadow-[0_6px_18px_-12px_rgba(0,102,255,0.22)] ring-1 ring-primary/10 transition-[transform,background-color,color] duration-150 hover:-translate-y-0.5 hover:bg-accent hover:text-primary"
                    href={tool.href}
                  >
                    <MarqueeIcon icon={tool.icon} />
                    <span>{tool.name}</span>
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* ================================================================= */}
      {/* FAST 3-SUITE QUICK SWITCHER & PRODUCT OVERVIEW                    */}
      {/* ================================================================= */}
      <SuiteQuickOverview locale={locale} suiteCopy={suiteCopy} tools={tools} />

      {/* ================================================================= */}
      {/* INTERACTIVE INFOGRAPHIC: INPUT -> LOCAL ENGINE -> UNLOCKED TOOLS  */}
      {/* ================================================================= */}
      <section
        aria-labelledby="infographic-flow-heading"
        className={`${styles.infographicAura} overflow-hidden py-16 lg:py-22`}
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <Overline className="text-primary">HOW SMART UNLOCK WORKS</Overline>
            <H2
              className="mt-2.5 text-3xl font-extrabold tracking-[-0.035em] text-foreground sm:text-4xl"
              id="infographic-flow-heading"
            >
              One drop routes straight to the <span className={styles.cobaltTextGradient}>exact tools</span> you need.
            </H2>
            <Muted className="mt-3 text-sm sm:text-base">
              Pick any input to trace how SmartTools detects your file locally and hands it off with zero re-uploading.
            </Muted>
          </div>

          {/* Open Frameless Interactive SVG Flow Infographic */}
          <div className="mt-8 grid items-center gap-0 lg:mt-12 lg:grid-cols-[minmax(0,220px)_minmax(0,1fr)_minmax(0,290px)]">
            {/* LEFT COLUMN: Interactive Input Nodes */}
            <div
              ref={leftColRef}
              className="relative grid w-full grid-cols-2 gap-2 sm:grid-cols-3 lg:flex lg:h-[300px] lg:flex-col lg:justify-between lg:gap-2.5"
            >
              {INFOGRAPHIC_FLOWS.map((flow, index) => {
                const Icon = flow.icon;
                const active = index === activeFlowIndex;
                const isLastOdd = index === INFOGRAPHIC_FLOWS.length - 1 && INFOGRAPHIC_FLOWS.length % 2 === 1;
                return (
                  <button
                    key={flow.id}
                    className={`group flex min-w-0 w-full cursor-pointer items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left transition-[transform,background-color,box-shadow] duration-200 outline-none focus-visible:ring-2 focus-visible:ring-primary lg:h-[52px] lg:gap-3 lg:px-3.5 lg:py-0 ${
                      isLastOdd ? "col-span-2 sm:col-span-1" : ""
                    } ${active ? `${styles.glassSurface} lg:scale-[1.02]` : "bg-white/60 hover:bg-white/90"}`}
                    onClick={() => setActiveFlowIndex(index)}
                    type="button"
                  >
                    <span
                      className="flex size-8 shrink-0 items-center justify-center rounded-xl transition-transform group-hover:scale-105"
                      style={{
                        background: active
                          ? `linear-gradient(135deg, #0052cc, ${flow.accent})`
                          : "rgba(0, 102, 255, 0.08)",
                        color: active ? "#ffffff" : flow.accent,
                      }}
                    >
                      <Icon aria-hidden="true" className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-xs font-bold text-foreground">{flow.label}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{flow.sub}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* CENTER: Pixel-Centered SVG Bezier Rails + Travelling Light Beams + SmartTools Core Hub */}
            <div
              ref={railBoxRef}
              className="relative z-10 flex flex-col items-center justify-center py-0 lg:block lg:h-[300px]"
            >
              {/* Mobile vertical flow connector (inputs -> hub) */}
              <div aria-hidden="true" className="flex flex-col items-center lg:hidden">
                <span className="size-2 rounded-full bg-white ring-2 ring-primary/60" />
                <span className="h-7 w-[2px] bg-gradient-to-b from-primary/35 via-primary to-primary/80" />
              </div>
              <svg
                aria-hidden="true"
                className="hidden h-[300px] w-full lg:block"
                fill="none"
                preserveAspectRatio="none"
                viewBox={`0 0 440 ${railHeight}`}
              >
                <defs>
                  <linearGradient id="smartRailActive" x1="0%" x2="100%" y1="0%" y2="0%">
                    <stop offset="0%" stopColor="#0052CC" stopOpacity="0.32" />
                    <stop offset="50%" stopColor="#0066FF" stopOpacity="0.82" />
                    <stop offset="100%" stopColor="#2B85FF" stopOpacity="0.45" />
                  </linearGradient>
                  <linearGradient id="smartBeamGlow" x1="0%" x2="100%" y1="0%" y2="0%">
                    <stop offset="0%" stopColor="#66A8FF" stopOpacity="0" />
                    <stop offset="50%" stopColor="#0066FF" stopOpacity="1" />
                    <stop offset="100%" stopColor="#80B8FF" stopOpacity="0.95" />
                  </linearGradient>
                  <linearGradient id="smartRailMuted" x1="0%" x2="100%" y1="0%" y2="0%">
                    <stop offset="0%" stopColor="#0066FF" stopOpacity="0.1" />
                    <stop offset="100%" stopColor="#0066FF" stopOpacity="0.18" />
                  </linearGradient>
                </defs>

                {/* Left input rails -> Exact Center Hub (220, hubY) */}
                {flowYs.map((y, index) => {
                  const isCurrent = index === activeFlowIndex;
                  const pathD = `M 0 ${y} C 102 ${y}, 126 ${hubY}, 220 ${hubY}`;
                  return (
                    <g key={`in-${index}`}>
                      <path
                        d={pathD}
                        stroke={isCurrent ? "url(#smartRailActive)" : "url(#smartRailMuted)"}
                        strokeLinecap="round"
                        strokeWidth={isCurrent ? 2 : 1.25}
                        vectorEffect="non-scaling-stroke"
                      />
                      {isCurrent ? (
                        <path
                          className={styles.flowBeam}
                          d={pathD}
                          pathLength={320}
                          stroke="url(#smartBeamGlow)"
                          strokeLinecap="round"
                          strokeWidth="3"
                          vectorEffect="non-scaling-stroke"
                        />
                      ) : null}
                    </g>
                  );
                })}

                {/* Exact Center Hub (220, hubY) -> Right unlocked tool rails */}
                {outputYs.map((y, index) => {
                  const pathD = `M 220 ${hubY} C 314 ${hubY}, 338 ${y}, 440 ${y}`;
                  return (
                    <g key={`out-${index}`}>
                      <path
                        d={pathD}
                        stroke="url(#smartRailActive)"
                        strokeLinecap="round"
                        strokeOpacity="0.55"
                        strokeWidth="1.75"
                        vectorEffect="non-scaling-stroke"
                      />
                      <path
                        className={styles.flowBeamSlow}
                        d={pathD}
                        pathLength={320}
                        stroke="url(#smartBeamGlow)"
                        strokeLinecap="round"
                        strokeWidth="2.6"
                        style={{ animationDelay: `${index * 0.28}s` }}
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  );
                })}
              </svg>

              {/* True round HTML anchor dots (never stretched by SVG aspect scaling, always above card edges) */}
              <div aria-hidden="true" className="pointer-events-none hidden lg:block">
                {flowYs.map((y, index) => {
                  const isCurrent = index === activeFlowIndex;
                  return (
                    <span
                      key={`dot-in-${index}`}
                      className={`absolute left-0 z-20 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white transition-all duration-200 ${
                        isCurrent
                          ? "size-2.5 ring-2 ring-primary shadow-[0_0_10px_rgba(0,102,255,0.45)]"
                          : "size-1.5 ring-1 ring-primary/30"
                      }`}
                      style={{ top: `${(y / railHeight) * 100}%` }}
                    />
                  );
                })}
                {outputYs.map((y, index) => (
                  <span
                    key={`dot-out-${index}`}
                    className="absolute right-0 z-20 size-2 translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-2 ring-primary/70"
                    style={{ top: `${(y / railHeight) * 100}%` }}
                  />
                ))}
              </div>

              {/* Subtle radial dot-matrix halo behind the core hub (Odama Dribbble inspiration) */}
              <div
                aria-hidden="true"
                className="pointer-events-none hidden size-52 rounded-full opacity-55 lg:absolute lg:top-1/2 lg:left-1/2 lg:block lg:-translate-x-1/2 lg:-translate-y-1/2"
                style={{
                  backgroundImage: "radial-gradient(rgba(0, 102, 255, 0.24) 1px, transparent 1px)",
                  backgroundSize: "10px 10px",
                  maskImage: "radial-gradient(circle, #000 18%, transparent 68%)",
                  WebkitMaskImage: "radial-gradient(circle, #000 18%, transparent 68%)",
                }}
              />

              {/* SmartTools Core Hub — anchored at exact (50%, 50%) so every line meets dead-center */}
              <div className="relative z-10 flex size-16 items-center justify-center lg:absolute lg:top-1/2 lg:left-1/2 lg:size-24 lg:-translate-x-1/2 lg:-translate-y-1/2">
                <span
                  aria-hidden="true"
                  className={`${styles.hubRipple} pointer-events-none absolute -inset-2.5 rounded-full border border-primary/20 lg:-inset-3`}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-1 rounded-full bg-[radial-gradient(circle,rgba(0,102,255,0.2)_0%,transparent_70%)] blur-md"
                />
                <div className="relative flex size-16 items-center justify-center rounded-full bg-[linear-gradient(145deg,#0052cc_0%,#0066ff_55%,#66a8ff_100%)] p-[1.5px] shadow-[0_14px_34px_-12px_rgba(0,102,255,0.34)] lg:size-20">
                  <div className="flex size-full items-center justify-center rounded-full bg-white shadow-[inset_0_2px_10px_rgba(0,102,255,0.06)]">
                    <SmartToolsLogoMark aria-hidden="true" className="size-7 lg:size-8" height={32} width={32} />
                  </div>
                </div>
              </div>

              {/* Telemetry pill positioned independently below the centered hub */}
              <div className="relative z-10 mt-2.5 inline-flex items-center gap-2 rounded-full bg-white/95 px-3.5 py-1 text-[11px] font-semibold whitespace-nowrap text-foreground shadow-[0_6px_18px_-8px_rgba(0,102,255,0.22)] ring-1 ring-primary/12 lg:absolute lg:top-[calc(50%+54px)] lg:left-1/2 lg:mt-0 lg:-translate-x-1/2">
                <span className="inline-flex items-center gap-1 font-mono text-primary">
                  <Zap aria-hidden="true" className="size-3" />
                  &lt;5ms
                </span>
                <span aria-hidden="true" className="text-border">
                  ·
                </span>
                <span>Local</span>
                <span aria-hidden="true" className="text-border">
                  ·
                </span>
                <span className="text-success">0 KB sent</span>
              </div>

              {/* Mobile vertical flow connector (hub -> unlocked tools card) */}
              <div aria-hidden="true" className="flex flex-col items-center lg:hidden">
                <span className="h-7 w-[2px] bg-gradient-to-b from-primary/80 via-primary to-primary/35" />
                <span className="size-2 rounded-full bg-white ring-2 ring-primary/70" />
              </div>
            </div>

            {/* RIGHT COLUMN: Live Unlocked Output Fan with crisp cross-fade & zero vertical drift */}
            <div ref={rightCardRef} className={`${styles.glassSurface} relative rounded-3xl p-5`}>
              <AnimatePresence initial={false} mode="wait">
                <motion.div
                  key={activeFlow.id}
                  animate={{ opacity: 1, x: 0 }}
                  data-flow-panel={activeFlow.id}
                  exit={{ opacity: 0, x: -4 }}
                  initial={reduced ? false : { opacity: 0, x: 4 }}
                  transition={{ duration: 0.16, ease: EASE }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-primary uppercase">
                      {activeFlow.unlockedCount} tools unlock
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-success">
                      <ShieldCheck aria-hidden="true" className="size-3.5" />
                      Pre-loaded
                    </span>
                  </div>

                  <p className="mt-1.5 truncate text-xs font-medium text-muted-foreground">{activeFlow.insight}</p>

                  <ul className="mt-4 space-y-2">
                    {activeFlow.outputs.map((toolName, itemIndex) => (
                      <motion.li
                        key={toolName}
                        animate={{ opacity: 1, x: 0 }}
                        initial={reduced ? false : { opacity: 0, x: 6 }}
                        transition={{ duration: 0.16, delay: reduced ? 0 : itemIndex * 0.025, ease: EASE }}
                      >
                        <button
                          className="group flex w-full cursor-pointer items-center justify-between rounded-xl bg-white/85 px-3 py-2 text-xs font-semibold text-foreground shadow-[0_2px_8px_-4px_rgba(0,102,255,0.1)] transition-colors hover:bg-accent/70 hover:text-primary"
                          onClick={() => onTrySample(activeFlow.id)}
                          type="button"
                        >
                          <span>{toolName}</span>
                          <ArrowRight
                            aria-hidden="true"
                            className="size-3.5 text-primary transition-transform group-hover:translate-x-0.5"
                          />
                        </button>
                      </motion.li>
                    ))}
                  </ul>

                  <Button
                    className={`${styles.gradientButton} mt-4 w-full rounded-full border-0`}
                    onClick={() => onTrySample(activeFlow.id)}
                    size="sm"
                    type="button"
                  >
                    <Sparkles aria-hidden="true" />
                    Run {activeFlow.label} live above
                  </Button>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>

          {/* Micro-Infographic Telemetry Strip (Pure Canopy Cobalt) */}
          <div className="mt-14 grid grid-cols-1 gap-8 border-t border-primary/10 pt-8 sm:grid-cols-2 lg:grid-cols-4">
            {/* 1. Live browser tools + segmented suite ratio bar */}
            <div className="flex flex-col items-start">
              <div className="flex items-baseline gap-2.5">
                <span
                  className={`${styles.cobaltTextGradient} font-heading text-3xl font-extrabold tracking-tight tabular-nums`}
                >
                  {totalToolCount}
                </span>
                <span className="text-xs font-semibold text-foreground">Live browser tools</span>
              </div>
              <div aria-hidden="true" className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-primary/10">
                <span className="h-full bg-[#0066FF]" style={{ width: `${(barDevCount / barSum) * 100}%` }} />
                <span
                  className="h-full bg-[#2B85FF] border-l border-white/80"
                  style={{ width: `${(barMediaCount / barSum) * 100}%` }}
                />
                <span
                  className="h-full bg-[#12A150] border-l border-white/80"
                  style={{ width: `${(barPaperworkCount / barSum) * 100}%` }}
                />
              </div>
              <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-[#0066FF]" />
                  {barDevCount} Dev &amp; Design
                </span>
                <span aria-hidden="true" className="text-border">
                  ·
                </span>
                <span className="inline-flex items-center gap-1">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-[#2B85FF]" />
                  {barMediaCount} Media &amp; PDF
                </span>
                <span aria-hidden="true" className="text-border">
                  ·
                </span>
                <span className="inline-flex items-center gap-1">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-[#12A150]" />
                  {barPaperworkCount} Paperwork
                </span>
              </p>
            </div>

            {/* 2. Formats auto-detected + muted format pills */}
            <div className="flex flex-col items-start">
              <div className="flex items-baseline gap-2.5">
                <span className={`${styles.cobaltTextGradient} font-heading text-3xl font-extrabold tracking-tight`}>
                  24+
                </span>
                <span className="text-xs font-semibold text-foreground">Formats auto-detected</span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {DETECTED_FORMAT_PILLS.map((fmt) => (
                  <span
                    key={fmt}
                    className="rounded-md bg-primary/[0.06] px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wide text-primary/85 ring-1 ring-primary/12"
                  >
                    {fmt}
                  </span>
                ))}
              </div>
            </div>

            {/* 3. Uploaded for local tools + emerald shield micro-badge */}
            <div className="flex flex-col items-start">
              <div className="flex items-baseline gap-2.5">
                <span className="bg-[linear-gradient(115deg,#0d8a43,#12a150)] bg-clip-text font-heading text-3xl font-extrabold tracking-tight text-transparent">
                  0 KB
                </span>
                <span className="text-xs font-semibold text-foreground">Uploaded for local tools</span>
              </div>
              <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-success-soft px-2.5 py-1 font-mono text-[11px] font-semibold text-success ring-1 ring-success/20">
                <ShieldCheck aria-hidden="true" className="size-3.5" />
                100% client-side
              </span>
            </div>

            {/* 4. Routing latency + miniature flat-line sparkline SVG */}
            <div className="flex flex-col items-start">
              <div className="flex items-baseline gap-2.5">
                <span
                  className={`${styles.cobaltTextGradient} font-heading text-3xl font-extrabold tracking-tight tabular-nums`}
                >
                  &lt;5ms
                </span>
                <span className="text-xs font-semibold text-foreground">Routing latency</span>
              </div>
              <div className="mt-2.5 flex w-full items-center gap-2.5">
                <svg aria-hidden="true" className="h-5 w-24 shrink-0 overflow-visible" fill="none" viewBox="0 0 96 20">
                  <defs>
                    <linearGradient id="sparklineAreaGrad" x1="0%" x2="0%" y1="0%" y2="100%">
                      <stop offset="0%" stopColor="#0066FF" stopOpacity="0.22" />
                      <stop offset="100%" stopColor="#0066FF" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M 2 15 L 22 14.5 L 34 15 L 44 13.5 L 54 15 L 76 14.5 L 92 15 L 92 20 L 2 20 Z"
                    fill="url(#sparklineAreaGrad)"
                  />
                  <path
                    d="M 2 15 L 22 14.5 L 34 15 L 44 13.5 L 54 15 L 76 14.5 L 92 15"
                    stroke="#0066FF"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.75"
                  />
                  <circle cx="92" cy="15" fill="#0066FF" r="2.5" />
                  <circle cx="92" cy="15" fill="#0066FF" opacity="0.25" r="5" />
                </svg>
                <span className="font-mono text-[11px] font-medium text-muted-foreground">Zero cloud roundtrip</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* ASYMMETRIC INTERACTIVE CRAFT GALLERY                              */}
      {/* Act 01: Full-width split dev transformer                          */}
      {/* Act 02: 62/38 draggable before/after media lens                   */}
      {/* Act 03: 42/58 live composable paperwork invoice studio            */}
      {/* ================================================================= */}
      <section aria-labelledby="suites-showcase-heading" className="overflow-hidden bg-card">
        <div className="mx-auto max-w-7xl space-y-24 px-4 py-16 sm:px-6 lg:space-y-32 lg:px-8 lg:py-24">
          {/* =============================================================== */}
          {/* ACT 01 — FULL-WIDTH SPLIT DEVELOPER TRANSFORMER                 */}
          {/* =============================================================== */}
          <div>
            {/* Wide editorial header row */}
            <motion.div
              className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between"
              initial={reduced ? false : { opacity: 0, y: 16 }}
              transition={{ duration: 0.42, ease: EASE }}
              viewport={{ once: true, amount: 0.3 }}
              whileInView={{ opacity: 1, y: 0 }}
            >
              <div className="max-w-2xl">
                <div className="flex items-center gap-3">
                  <Overline className="text-primary">01 · DEVELOPER SUITE</Overline>
                  <span className="font-mono text-xs text-muted-foreground">{devCount} tools</span>
                </div>
                <H2
                  className="mt-3 text-3xl font-extrabold tracking-[-0.035em] text-foreground sm:text-4xl"
                  id="suites-showcase-heading"
                >
                  Code, tokens, and data — transformed live.
                </H2>
                <Muted className="mt-3 text-[15px] leading-relaxed">
                  Switch transforms below to preview real browser-side conversions — JSON to strict TypeScript, JWT
                  claims, cURL to Fetch, and human-readable cron runs.
                </Muted>
              </div>

              <div className="flex flex-wrap items-center gap-3 lg:shrink-0">
                <Button
                  className={`${styles.gradientButton} rounded-full border-0 px-5`}
                  onClick={() => onTrySample("json")}
                  size="default"
                  type="button"
                >
                  <Sparkles aria-hidden="true" />
                  Try JSON unlock live
                </Button>
                <Button asChild className="rounded-full" size="default" variant="ghost">
                  <Link href={localizeHref("/devtools", locale)}>
                    Explore {devCount} Devtools <ArrowUpRight aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </motion.div>

            {/* Full-width luminous frosted workbench */}
            <motion.div
              className="relative mt-8"
              initial={reduced ? false : { opacity: 0, y: 18 }}
              transition={{ duration: 0.48, delay: 0.06, ease: EASE }}
              viewport={{ once: true, amount: 0.2 }}
              whileInView={{ opacity: 1, y: 0 }}
            >
              <div
                aria-hidden="true"
                className={`${styles.sceneWashCobalt} pointer-events-none absolute -inset-10 rounded-full blur-3xl`}
              />

              <div className={`${styles.glassSurface} relative rounded-3xl p-5 sm:p-6`}>
                {/* Top preset tab bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-primary/10 pb-4">
                  <div
                    aria-label="Developer transformation presets"
                    className="flex flex-wrap items-center gap-1 rounded-full bg-background/90 p-1 ring-1 ring-black/[0.06]"
                    role="tablist"
                  >
                    {DEV_TRANSFORM_PRESETS.map((preset) => {
                      const active = preset.id === devPreset.id;
                      return (
                        <button
                          key={preset.id}
                          aria-selected={active}
                          className={`relative cursor-pointer rounded-full px-3.5 py-1.5 font-mono text-xs font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                            active ? "text-white" : "text-muted-foreground hover:text-foreground"
                          }`}
                          onClick={() => setDevPresetId(preset.id)}
                          role="tab"
                          type="button"
                        >
                          {active ? (
                            <motion.span
                              className="absolute inset-0 rounded-full bg-primary shadow-xs"
                              layoutId="dev-transform-tab"
                              transition={{ type: "spring", stiffness: 420, damping: 32 }}
                            />
                          ) : null}
                          <span className="relative z-10">{preset.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-primary/[0.06] px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/12 focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
                    onClick={() => onTrySample(devPreset.sampleId)}
                    type="button"
                  >
                    <Sparkles aria-hidden="true" className="size-3.5" />
                    Load sample in Smart Unlock
                  </button>
                </div>

                {/* Split dual-pane grid */}
                <div className="mt-5 grid items-stretch gap-4 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:gap-5">
                  {/* Left Pane: Source Input */}
                  <div className="flex min-w-0 flex-col">
                    <div className="mb-2 flex items-center justify-between gap-2 px-1">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-primary uppercase">
                          Input
                        </span>
                        <span className="font-mono text-xs font-semibold text-foreground">{devPreset.inputLabel}</span>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                        {devPreset.inputCode.length} B
                      </span>
                    </div>

                    <div className="flex-1 overflow-hidden rounded-2xl bg-white/95 text-foreground ring-1 ring-black/[0.05]">
                      <SmoothHeight duration={0.28} watchKey={devPreset.id}>
                        <AnimatePresence initial={false} mode="popLayout">
                          <motion.div
                            key={`in-${devPreset.id}`}
                            animate={{ opacity: 1, y: 0 }}
                            className="p-4"
                            exit={{ opacity: 0, y: -4 }}
                            initial={reduced ? false : { opacity: 0, y: 5 }}
                            transition={{ duration: 0.16, ease: EASE }}
                          >
                            <pre className="overflow-x-auto font-mono text-xs leading-relaxed sm:text-[13px]">
                              <SyntaxHighlight code={devPreset.inputCode} language={devPreset.inputLang} />
                            </pre>
                          </motion.div>
                        </AnimatePresence>
                      </SmoothHeight>
                    </div>
                  </div>

                  {/* Center Bridge: Vertical cobalt hairline + circular Cobalt arrow pill + <2ms */}
                  <div className="flex flex-row items-center justify-center gap-2 py-1 lg:flex-col lg:py-0">
                    <span
                      aria-hidden="true"
                      className="h-px flex-1 bg-gradient-to-r from-primary/10 via-primary/35 to-primary/10 lg:h-auto lg:w-px lg:bg-gradient-to-b"
                    />
                    <div className="flex flex-row items-center gap-2 lg:flex-col lg:gap-1.5">
                      <span className="flex size-9 items-center justify-center rounded-full bg-[linear-gradient(135deg,#0052cc_0%,#0066ff_65%,#2b85ff_100%)] text-white shadow-[0_8px_20px_-8px_rgba(0,102,255,0.5)]">
                        <ArrowRight aria-hidden="true" className="size-4 rotate-90 lg:rotate-0" />
                      </span>
                      <span className="font-mono text-[11px] font-bold tabular-nums text-primary">
                        {devPreset.latency}
                      </span>
                    </div>
                    <span
                      aria-hidden="true"
                      className="h-px flex-1 bg-gradient-to-r from-primary/10 via-primary/35 to-primary/10 lg:h-auto lg:w-px lg:bg-gradient-to-b"
                    />
                  </div>

                  {/* Right Pane: Transformed Output + Copy */}
                  <div className="flex min-w-0 flex-col">
                    <div className="mb-2 flex items-center justify-between gap-2 px-1">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-success-soft px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-success uppercase">
                          Output
                        </span>
                        <span className="font-mono text-xs font-semibold text-foreground">{devPreset.outputLabel}</span>
                      </div>

                      <button
                        aria-label={`Copy ${devPreset.outputLabel}`}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-foreground shadow-xs ring-1 ring-black/[0.08] transition-colors hover:bg-accent/70 hover:text-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
                        onClick={handleCopyOutput}
                        type="button"
                      >
                        {copiedPresetId === devPreset.id ? (
                          <>
                            <Check aria-hidden="true" className="size-3.5 text-success" />
                            <span className="text-success">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy aria-hidden="true" className="size-3.5 text-primary" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="flex-1 overflow-hidden rounded-2xl bg-white/95 text-foreground shadow-[0_8px_24px_-16px_rgba(0,102,255,0.2)] ring-1 ring-primary/15">
                      <SmoothHeight duration={0.28} watchKey={devPreset.id}>
                        <AnimatePresence initial={false} mode="popLayout">
                          <motion.div
                            key={`out-${devPreset.id}`}
                            animate={{ opacity: 1, y: 0 }}
                            className="p-4"
                            exit={{ opacity: 0, y: -4 }}
                            initial={reduced ? false : { opacity: 0, y: 5 }}
                            transition={{ duration: 0.16, ease: EASE }}
                          >
                            <pre className="overflow-x-auto font-mono text-xs leading-relaxed sm:text-[13px]">
                              <SyntaxHighlight code={devPreset.outputCode} language={devPreset.outputLang} />
                            </pre>
                          </motion.div>
                        </AnimatePresence>
                      </SmoothHeight>
                    </div>
                  </div>
                </div>

                {/* Bottom telemetry bar */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-primary/10 pt-3.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <AnimatePresence initial={false} mode="wait">
                      <motion.span
                        key={devPreset.note}
                        animate={{ opacity: 1, y: 0 }}
                        className="inline-flex items-center gap-1.5 font-semibold text-foreground"
                        exit={{ opacity: 0, y: -2 }}
                        initial={reduced ? false : { opacity: 0, y: 2 }}
                        transition={{ duration: 0.16, ease: EASE }}
                      >
                        <Check aria-hidden="true" className="size-3.5 text-success" />
                        {devPreset.note}
                      </motion.span>
                    </AnimatePresence>
                    <span className="hidden font-mono text-[11px] tabular-nums text-muted-foreground sm:inline">
                      ({devPreset.inputCode.length} B → {devPreset.outputCode.length} B)
                    </span>
                  </div>

                  <Link
                    className="inline-flex items-center gap-1 font-semibold text-primary transition-colors hover:text-[#0047B3]"
                    href={localizeHref(devPreset.href, locale)}
                  >
                    Open full tool
                    <ArrowUpRight aria-hidden="true" className="size-3.5" />
                  </Link>
                </div>
              </div>
            </motion.div>
          </div>

          {/* =============================================================== */}
          {/* ACT 02 — ASYMMETRIC 62/38 DRAGGABLE BEFORE/AFTER MEDIA LENS     */}
          {/* =============================================================== */}
          <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)] lg:gap-14">
            {/* Left Wide Interactive Stage */}
            <motion.div
              className="relative order-2 lg:order-1"
              initial={reduced ? false : { opacity: 0, y: 18 }}
              transition={{ duration: 0.48, ease: EASE }}
              viewport={{ once: true, amount: 0.25 }}
              whileInView={{ opacity: 1, y: 0 }}
            >
              <div
                aria-hidden="true"
                className={`${styles.sceneWashSky} pointer-events-none absolute -inset-12 rounded-full blur-3xl`}
              />

              <div className={`${styles.glassSurface} relative rounded-[2rem] p-5 sm:p-6`}>
                {/* Stage Header: Label + Aspect Ratio Pill Switcher + Live Savings Badge */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 pb-4">
                  <span className="font-mono text-xs font-semibold text-primary">Before / After WebP Lens</span>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 rounded-full bg-background/90 p-1 ring-1 ring-black/[0.06]">
                      {(["16:9", "1:1", "4:5"] as const).map((ratio) => {
                        const active = mediaRatio === ratio;
                        return (
                          <button
                            key={ratio}
                            className={`relative cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                              active ? "text-white" : "text-muted-foreground hover:text-foreground"
                            }`}
                            onClick={() => setMediaRatio(ratio)}
                            type="button"
                          >
                            {active ? (
                              <motion.span
                                className="absolute inset-0 rounded-full bg-primary shadow-xs"
                                layoutId="media-ratio-pill"
                                transition={{ type: "spring", stiffness: 420, damping: 32 }}
                              />
                            ) : null}
                            <span className="relative z-10">{ratio}</span>
                          </button>
                        );
                      })}
                    </div>

                    <span className="rounded-full bg-success-soft px-2.5 py-1 font-mono text-[11px] font-bold text-success ring-1 ring-success/20">
                      -{ratioSpec.savedPct}% smaller
                    </span>
                  </div>
                </div>

                {/* REAL DRAGGABLE BEFORE/AFTER COMPARISON SLIDER (drag strictly via handle button) */}
                <div
                  ref={lensContainerRef}
                  className="relative h-[236px] overflow-hidden rounded-2xl ring-1 ring-primary/15 select-none"
                >
                  {/* Base Layer (Right Side — Optimized WebP) */}
                  <div className="pointer-events-none absolute inset-0 bg-[#dceaff]">
                    <img
                      alt={ratioSpec.photoAlt}
                      className="size-full object-cover contrast-[1.04] saturate-[1.08]"
                      decoding="async"
                      height={800}
                      loading="eager"
                      src={ratioSpec.photoUrl}
                      width={1200}
                    />

                    {/* Subtle aspect-ratio crop frame preview responding to pill toggle */}
                    <div className="absolute inset-0 flex items-center justify-center p-4">
                      <motion.div
                        animate={{ width: ratioSpec.width, height: ratioSpec.height }}
                        className="relative rounded-xl border border-dashed border-white/80 shadow-[0_0_0_9999px_rgba(17,18,20,0.16)]"
                        transition={{ type: "spring", stiffness: 300, damping: 28 }}
                      >
                        <span className="absolute -top-0.5 -left-0.5 size-2.5 rounded-tl-sm border-t-2 border-l-2 border-white" />
                        <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-tr-sm border-t-2 border-r-2 border-white" />
                        <span className="absolute -bottom-0.5 -left-0.5 size-2.5 rounded-bl-sm border-b-2 border-l-2 border-white" />
                        <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-br-sm border-r-2 border-b-2 border-white" />
                      </motion.div>
                    </div>
                  </div>

                  {/* Clipped Top Layer (Left Side — Original PNG) */}
                  <div
                    className="pointer-events-none absolute inset-0 bg-[#e8f0ff]"
                    style={{ clipPath: `inset(0 ${100 - lensPos}% 0 0)` }}
                  >
                    <img
                      alt=""
                      aria-hidden="true"
                      className="size-full object-cover brightness-[1.03] contrast-[0.9] saturate-[0.65]"
                      decoding="async"
                      height={800}
                      loading="eager"
                      src={ratioSpec.photoUrl}
                      width={1200}
                    />
                    <div className={`${styles.checkerboardTint} absolute inset-0 opacity-55`} />
                  </div>

                  {/* Top-left Original PNG + EXIF pills (never sliced mid-character by clipPath) */}
                  <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center rounded-full bg-white/92 px-3 py-1 font-mono text-[11px] font-bold text-foreground shadow-sm ring-1 ring-black/[0.08]">
                      Original PNG · {ratioSpec.origKb} KB
                    </span>
                    <span className="inline-flex items-center rounded-full bg-white/88 px-2 py-1 font-mono text-[10px] font-semibold text-primary ring-1 ring-primary/15">
                      GPS · EXIF
                    </span>
                  </div>

                  {/* Bottom-right Emerald WebP pill */}
                  <div className="pointer-events-none absolute right-3 bottom-3 z-10 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1 font-mono text-[11px] font-bold text-success shadow-sm ring-1 ring-success/25">
                    <ShieldCheck aria-hidden="true" className="size-3.5" />
                    WebP · {ratioSpec.outKb} KB · EXIF stripped
                  </div>

                  {/* Vertical Divider Line + Interactive Draggable Handle Button */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 z-20 -translate-x-1/2"
                    style={{ left: `${lensPos}%` }}
                  >
                    <div className="h-full w-0.5 bg-white shadow-[0_0_12px_rgba(0,102,255,0.45)]" />
                  </div>
                  <button
                    aria-label="Drag handle to compare original PNG and compressed WebP"
                    aria-valuemax={86}
                    aria-valuemin={14}
                    aria-valuenow={Math.round(lensPos)}
                    className="absolute top-1/2 z-30 flex size-9 -translate-x-1/2 -translate-y-1/2 touch-none cursor-grab items-center justify-center rounded-full bg-white text-primary shadow-md ring-2 ring-primary/30 transition-[transform,box-shadow] duration-150 outline-none hover:scale-110 hover:ring-primary/50 focus-visible:ring-2 focus-visible:ring-primary active:scale-95 active:cursor-grabbing"
                    onKeyDown={handleLensKeyDown}
                    onPointerCancel={handleLensPointerEnd}
                    onPointerDown={handleLensPointerDown}
                    onPointerMove={handleLensPointerMove}
                    onPointerUp={handleLensPointerEnd}
                    role="slider"
                    style={{ left: `${lensPos}%` }}
                    type="button"
                  >
                    <MoveHorizontal aria-hidden="true" className="size-4" />
                  </button>
                </div>

                {/* Bottom Compact Compression Bar */}
                <div className="mt-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-mono">
                      <span className="text-muted-foreground">PNG {ratioSpec.origKb} KB</span>
                      <ArrowRight aria-hidden="true" className="size-3 text-primary" />
                      <span className="font-bold text-primary">WebP {ratioSpec.outKb} KB</span>
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {ratioSpec.dims} · drag handle to compare
                    </span>
                  </div>
                  <div className="relative h-2 w-full overflow-hidden rounded-full bg-primary/10">
                    <motion.div
                      animate={{ width: `${Math.round((ratioSpec.outKb / ratioSpec.origKb) * 100)}%` }}
                      className="h-full rounded-full bg-[linear-gradient(90deg,#0052cc,#0066ff,#12a150)]"
                      transition={{ type: "spring", stiffness: 260, damping: 24 }}
                    />
                  </div>
                </div>
              </div>
            </motion.div>

            {/* Right Editorial Narrative */}
            <motion.div
              className="order-1 lg:order-2"
              initial={reduced ? false : { opacity: 0, y: 16 }}
              transition={{ duration: 0.42, delay: 0.06, ease: EASE }}
              viewport={{ once: true, amount: 0.3 }}
              whileInView={{ opacity: 1, y: 0 }}
            >
              <div className="flex items-center gap-3">
                <Overline className="text-primary">02 · MEDIA &amp; PDF STUDIO</Overline>
                <span className="font-mono text-xs text-muted-foreground">{mediaCount} tools</span>
              </div>
              <H2 className="mt-3 text-3xl font-extrabold tracking-[-0.035em] text-foreground sm:text-4xl">
                Private PDFs and images that never leave your device.
              </H2>
              <Muted className="mt-4 text-[15px] leading-relaxed">
                Split, merge, compress, rotate, or watermark multi-page PDFs. Convert PNG, JPG, WebP, and HEIC or strip
                EXIF camera data — all inside your browser.
              </Muted>

              <div className="mt-7 flex flex-wrap items-center gap-2.5">
                <Button
                  className={`${styles.gradientButton} rounded-full border-0 px-5`}
                  onClick={() => onTrySample("image")}
                  size="default"
                  type="button"
                >
                  <FileImage aria-hidden="true" />
                  Drop sample PNG
                </Button>
                <Button
                  className="rounded-full px-5"
                  onClick={() => onTrySample("pdf")}
                  size="default"
                  type="button"
                  variant="outline"
                >
                  <FileText aria-hidden="true" />
                  Drop sample PDF
                </Button>
                <Button asChild className="rounded-full" size="default" variant="ghost">
                  <Link href={localizeHref("/media", locale)}>
                    All {mediaCount} Media tools <ArrowUpRight aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </motion.div>
          </div>

          {/* =============================================================== */}
          {/* ACT 03 — ASYMMETRIC 42/58 LIVE COMPOSABLE PAPERWORK INVOICE     */}
          {/* =============================================================== */}
          <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)] lg:gap-14">
            {/* Left Narrative */}
            <motion.div
              initial={reduced ? false : { opacity: 0, y: 16 }}
              transition={{ duration: 0.42, ease: EASE }}
              viewport={{ once: true, amount: 0.3 }}
              whileInView={{ opacity: 1, y: 0 }}
            >
              <div className="flex items-center gap-3">
                <Overline className="text-primary">03 · PAPERWORK</Overline>
                <span className="font-mono text-xs text-muted-foreground">{paperworkCount} tools</span>
              </div>
              <H2 className="mt-3 text-3xl font-extrabold tracking-[-0.035em] text-foreground sm:text-4xl">
                Client-ready invoices and receipts in thirty seconds.
              </H2>
              <Muted className="mt-4 text-[15px] leading-relaxed">
                Save your studio details locally, calculate taxes and line items cleanly, and export crisp print-ready
                PDFs — zero watermarks, zero monthly fee.
              </Muted>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Button asChild className={`${styles.gradientButton} rounded-full border-0 px-5`} size="default">
                  <Link href={localizeHref("/paperwork/invoice-generator", locale)}>
                    Build an invoice <ArrowUpRight aria-hidden="true" />
                  </Link>
                </Button>
                <Button asChild className="rounded-full" size="default" variant="ghost">
                  <Link href={localizeHref("/paperwork", locale)}>
                    Browse Paperwork <ArrowUpRight aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </motion.div>

            {/* Right Tactile Fanned Paper Desk */}
            <motion.div
              className="relative"
              initial={reduced ? false : { opacity: 0, y: 18 }}
              transition={{ duration: 0.48, delay: 0.06, ease: EASE }}
              viewport={{ once: true, amount: 0.25 }}
              whileInView={{ opacity: 1, y: 0 }}
            >
              <div
                aria-hidden="true"
                className={`${styles.sceneWashMint} pointer-events-none absolute -inset-12 rounded-full blur-3xl`}
              />

              {/* Two crisp subtly-rotated stacked paper sheets behind the main invoice */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-4 top-3 bottom-0 mx-auto max-w-xl rotate-[2.6deg] rounded-[2rem] bg-white/60 shadow-[0_18px_40px_-24px_rgba(0,82,204,0.16)] ring-1 ring-primary/10"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-2 top-1.5 bottom-0 mx-auto max-w-xl -rotate-[1.8deg] rounded-[2rem] bg-white/80 shadow-[0_14px_34px_-22px_rgba(0,82,204,0.14)] ring-1 ring-black/[0.05]"
              />

              <motion.div
                className={`${styles.glassSurface} relative mx-auto max-w-xl rounded-[2rem] p-6 sm:p-7`}
                transition={{ type: "spring", stiffness: 260, damping: 24 }}
                whileHover={reduced ? undefined : { y: -3 }}
              >
                {/* Interactive quick-composer control pills on top of the invoice desk */}
                <div className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-primary/[0.04] p-2 ring-1 ring-primary/10">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      aria-pressed={includeRush}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition-all outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                        includeRush
                          ? "bg-primary text-white shadow-xs"
                          : "bg-white/95 text-foreground ring-1 ring-black/[0.07] hover:bg-accent/60 hover:text-primary"
                      }`}
                      onClick={() => setIncludeRush((v) => !v)}
                      type="button"
                    >
                      {includeRush ? (
                        <Check aria-hidden="true" className="size-3.5" />
                      ) : (
                        <Plus aria-hidden="true" className="size-3.5 text-primary" />
                      )}
                      {includeRush ? "Rush delivery" : "Rush delivery ($450)"}
                    </button>

                    <button
                      aria-pressed={includeTax}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition-all outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                        includeTax
                          ? "bg-primary text-white shadow-xs"
                          : "bg-white/95 text-foreground ring-1 ring-black/[0.07] hover:bg-accent/60 hover:text-primary"
                      }`}
                      onClick={() => setIncludeTax((v) => !v)}
                      type="button"
                    >
                      {includeTax ? (
                        <Check aria-hidden="true" className="size-3.5" />
                      ) : (
                        <Plus aria-hidden="true" className="size-3.5 text-primary" />
                      )}
                      10% Tax
                    </button>
                  </div>

                  <button
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 font-mono text-[11px] font-bold uppercase transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                      invoicePaid
                        ? "bg-success-soft text-success hover:bg-success/15"
                        : "bg-accent text-accent-foreground hover:bg-primary/15"
                    }`}
                    onClick={() => setInvoicePaid((v) => !v)}
                    type="button"
                  >
                    <FileCheck2 aria-hidden="true" className="size-3.5" />
                    {invoicePaid ? "Paid" : "Due"}
                  </button>
                </div>

                {/* Invoice Title Block */}
                <div className="flex items-start justify-between gap-4 border-b border-border/70 pb-4">
                  <div>
                    <span className="font-mono text-[11px] font-semibold tracking-wider text-primary uppercase">
                      INVOICE #INV-2048
                    </span>
                    <p className="mt-1 font-heading text-lg font-bold text-foreground">Northstar Studio LLC</p>
                    <p className="text-xs text-muted-foreground">Issued Dec 10, 2026 · Net 15 · USD</p>
                  </div>

                  <span className="rounded-lg bg-primary/[0.06] px-2.5 py-1 font-mono text-[11px] font-semibold text-primary">
                    {includeRush ? "3 items" : "2 items"}
                  </span>
                </div>

                {/* Smooth Height-Animated Dynamic Line Items + Live Totals */}
                <SmoothHeight duration={0.26} watchKey={`${includeRush}-${includeTax}`}>
                  <div className="mt-4 space-y-2.5 text-sm">
                    <div className="flex items-center justify-between gap-4 text-muted-foreground">
                      <span>Design System &amp; Interactive Hero</span>
                      <span className="font-mono font-medium tabular-nums text-foreground">$2,400.00</span>
                    </div>
                    <div className="flex items-center justify-between gap-4 text-muted-foreground">
                      <span>Frontend Engineering Sprint</span>
                      <span className="font-mono font-medium tabular-nums text-foreground">$1,850.00</span>
                    </div>

                    <AnimatePresence initial={false}>
                      {includeRush ? (
                        <motion.div
                          key="rush-line"
                          animate={{ opacity: 1, y: 0 }}
                          className="flex items-center justify-between gap-4 text-primary"
                          exit={{ opacity: 0, y: -4 }}
                          initial={reduced ? false : { opacity: 0, y: -4 }}
                          transition={{ duration: 0.18, ease: EASE }}
                        >
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />
                            Rush Delivery &amp; Priority Handoff
                          </span>
                          <span className="font-mono font-semibold tabular-nums">$450.00</span>
                        </motion.div>
                      ) : null}

                      {includeTax ? (
                        <motion.div
                          key="tax-line"
                          animate={{ opacity: 1, y: 0 }}
                          className="flex items-center justify-between gap-4 border-t border-dashed border-border/70 pt-2.5 text-xs text-muted-foreground"
                          exit={{ opacity: 0, y: -4 }}
                          initial={reduced ? false : { opacity: 0, y: -4 }}
                          transition={{ duration: 0.18, ease: EASE }}
                        >
                          <span>Subtotal ({formatUsd(invoiceSubtotal)}) · Tax 10%</span>
                          <span className="font-mono font-medium tabular-nums text-foreground">
                            {formatUsd(invoiceTax)}
                          </span>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>

                    <div className="flex items-center justify-between border-t border-border/70 pt-3 font-heading text-base font-bold text-foreground">
                      <span>Total</span>
                      <span className={`${styles.cobaltTextGradient} font-mono tabular-nums`}>
                        {formatUsd(invoiceTotal)}
                      </span>
                    </div>
                  </div>
                </SmoothHeight>

                {/* Bottom Row: Handwritten Script Hint + Clickable SVG Settlement Ring */}
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                  <span className="font-script text-lg text-primary">toggle invoice status →</span>
                  <button
                    className="flex cursor-pointer items-center gap-2.5 rounded-full bg-white/95 py-1.5 pr-3.5 pl-2 shadow-xs ring-1 ring-primary/12 transition-all hover:bg-accent/50 hover:ring-primary/30 focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
                    onClick={() => setInvoicePaid((v) => !v)}
                    type="button"
                  >
                    <svg aria-hidden="true" className="size-7 -rotate-90" viewBox="0 0 36 36">
                      <circle cx="18" cy="18" fill="none" r="14" stroke="#E8F0FF" strokeWidth="4" />
                      <motion.circle
                        animate={{ strokeDashoffset: invoicePaid ? 0 : 38 }}
                        cx="18"
                        cy="18"
                        fill="none"
                        r="14"
                        stroke={invoicePaid ? "#12A150" : "#0066FF"}
                        strokeDasharray="88"
                        strokeLinecap="round"
                        strokeWidth="4"
                        transition={{ duration: 0.45, ease: EASE }}
                      />
                    </svg>
                    <AnimatePresence initial={false} mode="wait">
                      <motion.span
                        key={invoicePaid ? "settled" : "deposit"}
                        animate={{ opacity: 1, y: 0 }}
                        className="font-mono text-[11px] font-bold text-foreground"
                        exit={{ opacity: 0, y: -2 }}
                        initial={reduced ? false : { opacity: 0, y: 2 }}
                        transition={{ duration: 0.16, ease: EASE }}
                      >
                        {invoicePaid ? "100% Settled · PDF" : "56% Deposit · PDF"}
                      </motion.span>
                    </AnimatePresence>
                  </button>
                </div>
              </motion.div>
            </motion.div>
          </div>
        </div>
      </section>
    </>
  );
}
