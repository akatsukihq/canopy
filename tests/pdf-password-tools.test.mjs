import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import { toolSpec } from "./helpers/toolSpec.mjs";

import {
  buildProtectPdfArguments,
  buildUnlockPdfArguments,
  detectPdfEncryptionHint,
  protectPdfWithQpdf,
  QpdfAdapterError,
  unlockPdfWithQpdf,
} from "../lib/tool-framework/media/qpdf.ts";
import { parseToolSpec } from "../lib/tool-framework/specSchema.ts";
import { parseToolJsonMigration } from "../lib/tool-migrations/schema.ts";
import { evaluatePasswordStrength, validate as validateProtect } from "../tools/protect-pdf/hooks.ts";
import { validate as validateUnlock } from "../tools/unlock-pdf/hooks.ts";

const baseProtectSettings = {
  userPassword: "StrongPassword123!",
  confirmPassword: "StrongPassword123!",
  encryptionLevel: "256",
  restrictPermissions: false,
  ownerPassword: "",
  printPermission: "full",
  modifyPermission: "all",
  allowExtract: true,
  allowAccessibility: true,
};

test("buildProtectPdfArguments defaults owner password to user password for AES-256", () => {
  const args = buildProtectPdfArguments("/in.pdf", "/out.pdf", {
    userPassword: "-dash-secret",
    ownerPassword: "",
    bits: 256,
    print: "full",
    modify: "all",
    extract: true,
    accessibility: true,
  });

  expect(args).toEqual([
    "/in.pdf",
    "--warning-exit-0",
    "--encrypt",
    "--user-password=-dash-secret",
    "--owner-password=-dash-secret",
    "--bits=256",
    "--print=full",
    "--modify=all",
    "--extract=y",
    "--accessibility=y",
    "--",
    "/out.pdf",
  ]);
  expect(args).not.toContain("--use-aes=y");
});

test("buildProtectPdfArguments includes --use-aes=y for AES-128 and honors owner-only restrictions", () => {
  const args = buildProtectPdfArguments("/in.pdf", "/out.pdf", {
    userPassword: "",
    ownerPassword: "owner-only-99",
    bits: 128,
    print: "none",
    modify: "form",
    extract: false,
    accessibility: true,
  });

  expect(args).toEqual([
    "/in.pdf",
    "--warning-exit-0",
    "--encrypt",
    "--user-password=",
    "--owner-password=owner-only-99",
    "--bits=128",
    "--use-aes=y",
    "--print=none",
    "--modify=form",
    "--extract=n",
    "--accessibility=y",
    "--",
    "/out.pdf",
  ]);
});

test("buildUnlockPdfArguments attaches password file only when supplied", () => {
  expect(buildUnlockPdfArguments("/in.pdf", "/out.pdf", "/pw.txt")).toEqual([
    "--password-file=/pw.txt",
    "--decrypt",
    "--warning-exit-0",
    "/in.pdf",
    "/out.pdf",
  ]);
  expect(buildUnlockPdfArguments("/in.pdf", "/out.pdf")).toEqual([
    "--decrypt",
    "--warning-exit-0",
    "/in.pdf",
    "/out.pdf",
  ]);
});

test("protectPdfWithQpdf and unlockPdfWithQpdf fail closed outside cross-origin isolation", async () => {
  await expect(
    protectPdfWithQpdf(new ArrayBuffer(0), {
      jobId: "test",
      userPassword: "",
      ownerPassword: "",
      bits: 256,
      print: "full",
      modify: "all",
      extract: true,
      accessibility: true,
    }),
  ).rejects.toSatisfy((error) => error instanceof QpdfAdapterError && error.code === "password-required");

  const previous = Object.getOwnPropertyDescriptor(globalThis, "crossOriginIsolated");
  Object.defineProperty(globalThis, "crossOriginIsolated", { configurable: true, value: false });
  try {
    await expect(
      protectPdfWithQpdf(new ArrayBuffer(0), {
        jobId: "test",
        userPassword: "secret",
        ownerPassword: "",
        bits: 256,
        print: "full",
        modify: "all",
        extract: true,
        accessibility: true,
      }),
    ).rejects.toSatisfy((error) => error instanceof QpdfAdapterError && error.code === "qpdf-unavailable");
    await expect(
      unlockPdfWithQpdf(new ArrayBuffer(0), {
        jobId: "test",
        password: "secret",
      }),
    ).rejects.toSatisfy((error) => error instanceof QpdfAdapterError && error.code === "qpdf-unavailable");
  } finally {
    if (previous) Object.defineProperty(globalThis, "crossOriginIsolated", previous);
    else delete globalThis.crossOriginIsolated;
  }
});

test("detectPdfEncryptionHint identifies /Encrypt markers without false positives", () => {
  const enc = (text) => new TextEncoder().encode(text);
  expect(detectPdfEncryptionHint(enc("%PDF-1.7\ntrailer << /Size 12 /Root 1 0 R /Encrypt 9 0 R >>"))).toBe(true);
  expect(detectPdfEncryptionHint(enc("%PDF-2.0\n/Encrypt << /Filter /Standard /V 5 >>"))).toBe(true);
  expect(detectPdfEncryptionHint(enc("%PDF-1.7\ntrailer << /Size 12 /Root 1 0 R >>"))).toBe(false);
});

test("protect-pdf hooks enforce password matching, length, control characters, and AES-128 ASCII rules", () => {
  expect(validateProtect(baseProtectSettings, [])).toBe(null);

  const missingPw = validateProtect({ ...baseProtectSettings, userPassword: "", confirmPassword: "" }, []);
  expect(missingPw?.messageRef.key).toBe("readiness.passwordRequired");

  const mismatch = validateProtect({ ...baseProtectSettings, confirmPassword: "different" }, []);
  expect(mismatch?.messageRef.key).toBe("readiness.passwordMismatch");

  const ownerOnly = validateProtect(
    {
      ...baseProtectSettings,
      userPassword: "",
      confirmPassword: "",
      restrictPermissions: true,
      ownerPassword: "OwnerLock42!",
    },
    [],
  );
  expect(ownerOnly).toBe(null);

  const missingBothWithRestrictions = validateProtect(
    {
      ...baseProtectSettings,
      userPassword: "",
      confirmPassword: "",
      restrictPermissions: true,
      ownerPassword: "",
    },
    [],
  );
  expect(missingBothWithRestrictions?.messageRef.key).toBe("readiness.passwordOrOwnerRequired");

  const unicode256 = validateProtect(
    {
      ...baseProtectSettings,
      userPassword: "pässwörd-🔐",
      confirmPassword: "pässwörd-🔐",
      encryptionLevel: "256",
    },
    [],
  );
  expect(unicode256).toBe(null);

  const unicode128 = validateProtect(
    {
      ...baseProtectSettings,
      userPassword: "pässwörd",
      confirmPassword: "pässwörd",
      encryptionLevel: "128",
    },
    [],
  );
  expect(unicode128?.messageRef.key).toBe("readiness.asciiOnlyFor128");

  const control = validateProtect(
    {
      ...baseProtectSettings,
      userPassword: "bad\npassword",
      confirmPassword: "bad\npassword",
    },
    [],
  );
  expect(control?.messageRef.key).toBe("readiness.controlChars");

  const tooLong = validateProtect(
    {
      ...baseProtectSettings,
      userPassword: "a".repeat(128),
      confirmPassword: "a".repeat(128),
    },
    [],
  );
  expect(tooLong?.messageRef.key).toBe("readiness.passwordTooLong");

  expect(evaluatePasswordStrength("")).toBe(null);
  expect(evaluatePasswordStrength("abc")?.level).toBe("weak");
  expect(evaluatePasswordStrength("password1")?.level).toBe("fair");
  expect(evaluatePasswordStrength("Password12")?.level).toBe("good");
  expect(evaluatePasswordStrength("Correct-Horse-99!")?.level).toBe("strong");
});

test("unlock-pdf hooks allow empty password for permissions-only PDFs and reject control characters", () => {
  expect(validateUnlock({ password: "" }, [])).toBe(null);
  expect(validateUnlock({ password: "  leading-and-trailing  " }, [])).toBe(null);
  expect(validateUnlock({ password: "pässwörd-🔐" }, [])).toBe(null);
  expect(validateUnlock({ password: "bad\npass" }, [])?.messageRef.key).toBe("readiness.controlChars");
});

test("protect-pdf and unlock-pdf tool migrations validate cleanly against migration and spec schemas", async () => {
  for (const [slug, path] of [
    ["protect-pdf", "tools/protect-pdf/migrations/20261211_01_create_protect_pdf.json"],
    ["unlock-pdf", "tools/unlock-pdf/migrations/20261211_01_create_unlock_pdf.json"],
  ]) {
    const raw = JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), "utf8"));
    const parsedMigration = parseToolJsonMigration(raw);
    expect(parsedMigration.ok, `${path}: ${parsedMigration.ok ? "" : parsedMigration.issues.join("; ")}`).toBe(true);
    const createOp = parsedMigration.migration.operations[0];
    expect(createOp.op).toBe("create");
    expect(createOp.on).toBe("managed_tools");

    const liveSpec = await toolSpec(slug);
    expect(liveSpec.app).toBe("pdf");
    expect(liveSpec.category).toBe("pdf-optimization");
    const parsedSpec = parseToolSpec(liveSpec);
    expect(parsedSpec.ok, `${slug} spec: ${parsedSpec.ok ? "" : parsedSpec.issues.join("; ")}`).toBe(true);
  }
});
