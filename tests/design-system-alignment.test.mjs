import { test, expect } from "vitest";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);

async function source(path) {
  return readFile(new URL(path, root), "utf8");
}

test("shared UI exposes the exact design-system foundation tokens", async () => {
  const css = await source("components/ui/theme.css");

  for (const token of [
    "--background: #f6f7f9",
    "--foreground: #1a1a1a",
    "--card: #ffffff",
    "--primary: #0066ff",
    "--accent: #e8f0ff",
    "--success: #12a150",
    "--surface-ink: #111214",
    "--on-ink-muted: #a7adb5",
    "--border: #eaecef",
    "--input: #d6d9de",
    "--shadow-sm: 0 1px 2px #0000000d",
    "--shadow-lg: 0 2px 4px #00000008, 0 12px 32px #0000000f",
  ]) {
    expect(css).toMatch(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});

test("shared controls retain design-system dimensions and states", async () => {
  const [button, checkbox, input, radio, select, switchSource, tabs] = await Promise.all([
    source("components/ui/components/button.tsx"),
    source("components/ui/components/checkbox.tsx"),
    source("components/ui/components/input.tsx"),
    source("components/ui/components/radio-group.tsx"),
    source("components/ui/components/select.tsx"),
    source("components/ui/components/switch.tsx"),
    source("components/ui/components/tabs.tsx"),
  ]);
  expect(button).toMatch(/hover:bg-\[#0052CC\].*active:bg-\[#003D99\]/);
  expect(checkbox).toMatch(/rounded-\[4px\]/);
  expect(checkbox).toMatch(/default: "size-4 \[&_svg\]:size-3/);
  expect(checkbox).toMatch(/md: "size-5 \[&_svg\]:size-4/);
  for (const expected of [
    /xs: "h-7 px-2 text-\[11px\]"/,
    /sm: "h-8 px-2\.5 text-\[11px\]"/,
    /default: "h-9 px-3 text-\[13px\]"/,
    /md: "h-11 px-4 text-sm"/,
    /lg: "h-12 px-\[18px\] text-\[15px\]"/,
  ]) {
    expect(input).toMatch(expected);
  }
  for (const expected of [
    /xs: "h-7 px-2 text-\[11px\]"/,
    /sm: "h-8 px-2\.5 text-\[11px\]"/,
    /default: "h-9 px-3 text-\[13px\]"/,
    /md: "h-11 px-4 text-sm"/,
    /lg: "h-12 px-\[18px\] text-\[15px\]"/,
  ]) {
    expect(select).toMatch(expected);
  }
  expect(select).toMatch(/function findOptionLabel\b/);
  expect(select).toMatch(/\{findOptionLabel\(children, selectedValue\)\}/);
  for (const expected of [
    /xs: "size-3 border/,
    /sm: "size-3\.5 border/,
    /default: "size-4 border-2/,
    /md: "size-5 border-2/,
    /lg: "size-\[22px\] border-2/,
  ]) {
    expect(radio).toMatch(expected);
  }
  expect(radio).toMatch(/before:absolute before:content-\[''\]/);
  expect(radio).toMatch(/md: "size-5 border-2 before:inset-\[-12px\]"/);
  expect(switchSource).toMatch(/h-\[26px\].*w-11/);
  expect(tabs).toMatch(/segmented: "rounded-lg bg-muted p-1"/);
});

test("the admin design-system page demonstrates every design-backed form-control size", async () => {
  const page = await source("app/admin/(protected)/design-system/page.tsx");

  for (const size of ["xs", "sm", "default", "md", "lg"]) {
    expect(page).toMatch(new RegExp(`\\["${size}",`));
  }
  expect(page).toMatch(/<Input[\s\S]*?size=\{size\}/);
  expect(page).toMatch(/<SelectTrigger[^>]+size=\{size\}/s);
  expect(page).toMatch(/<RadioGroupItem[\s\S]*?size=\{size\}/);
  expect(page).toMatch(/Switch defaultChecked id="switch-default"/);
});

test("reusable tool patterns cover the design-system component set", async () => {
  const patterns = await source("components/ui/components/patterns.tsx");

  for (const component of [
    "IconTile",
    "MetricCard",
    "SidebarNavItem",
    "ToolPageIntro",
    "FileUploadZone",
    "FileQueueItem",
    "ProcessingStatus",
    "DownloadResult",
    "ToolOptionsPanel",
    "HowItWorks",
    "CompactAction",
    "InlineGuidance",
    "RightPanelProcessing",
    "RightPanelResult",
    "UniversalProductHeader",
    "InlineProductHeader",
    "ProductFooter",
  ]) {
    expect(patterns).toMatch(new RegExp(`function ${component}\\b`));
  }
});

test("every reusable design.pen component has a named code implementation", async () => {
  const [manifest, compatibilityComponents, index] = await Promise.all([
    source("components/ui/design-system-manifest.ts"),
    source("components/ui/components/design-system-components.tsx"),
    source("components/ui/index.tsx"),
  ]);
  const designIds = [...manifest.matchAll(/designId: "([^"]+)"/g)].map((match) => match[1]);

  expect(designIds.length).toBe(71);
  expect(new Set(designIds).size).toBe(71);

  for (const designId of [
    "wm1rh",
    "o5XSq",
    "v7W41",
    "buMbq",
    "vqrFa",
    "vfXW1",
    "KhiTv",
    "TjqJu",
    "p8sMCK",
    "LYbwR",
    "n0hbD",
    "U33OrB",
    "XX92d",
    "ANemK",
    "RqQtP",
    "vD5uC",
    "KYa0C",
    "M0akV",
    "T4Nkey",
    "rUGqU",
    "vRUj9",
    "nqd2l",
    "NcoS9",
    "LV8j8",
    "F1Cpx",
    "wsb4b",
    "zfYOu",
    "FDvYe",
    "Hvwjy",
    "J0wTF9",
    "VSDn7",
    "zbKIJ",
    "dV2U8",
    "rAWA1",
    "Z22Y1n",
    "dvTGe",
    "p6bKLP",
    "hZUnl",
    "vTel8",
    "WNQ3F",
    "s7j05",
    "DHoar",
    "b55XX",
    "xWzlR",
    "x9bDiO",
    "g9TdB",
    "NnxxQ",
    "vMbTZ",
    "A3D8lv",
    "kfEw4",
    "wFMb0",
    "QQ11z",
    "eAeak",
    "ODEcI",
    "e8vqr",
    "ngC1X",
    "Mncoc",
    "hGI6k",
    "bWOKG",
    "FM7qR",
  ]) {
    expect(designIds.includes(designId), `missing design component ${designId}`).toBeTruthy();
  }

  for (const component of [
    "SegmentedControl",
    "Tag",
    "Toast",
    "WorkbenchShell",
    "JsonFormatterWorkbench",
    "DataConversionWorkbench",
    "UtilityWorkbench",
    "ToolPageSystemControls",
  ]) {
    expect(compatibilityComponents).toMatch(new RegExp(`function ${component}\\b`));
  }
  expect(index).toMatch(/function AuthField\b/);
  expect(index).toMatch(/function ToolCard\b/);
});

test("tool routes share the design-system page shell", async () => {
  // Both `[slug]` routes now render through `components/ToolPage.tsx`, whose
  // workbench frame owns the shell — so that is where the shell is asserted.
  const [index, workbench] = await Promise.all([
    source("components/ui/index.tsx"),
    source("components/UniversalWorkbench.tsx"),
  ]);

  expect(index).toMatch(/function ToolPageShell\b/);
  expect(index).toMatch(/<ProductHeader[\s\S]*?sticky=\{false\}/);
  expect(index).not.toMatch(/<ProductHeader[\s\S]*?className="sticky top-0 z-50/);
  expect(index).toMatch(/<ToolPageIntro/);
  expect(index).toMatch(/systemControls/);
  expect(workbench).toMatch(/<ToolPageShell/);
  expect(workbench).not.toMatch(/function ToolBreadcrumb\b/);
});
