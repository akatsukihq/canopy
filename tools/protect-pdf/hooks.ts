/**
 * Pre-run hooks for Protect PDF: pure, React-free, zero heavy dependencies.
 */

import type { ToolValidate } from "../../lib/tool-framework/run.ts";

export type ProtectPdfSettings = {
  readonly userPassword: string;
  readonly confirmPassword: string;
  readonly encryptionLevel: string;
  readonly restrictPermissions: boolean;
  readonly ownerPassword: string;
  readonly printPermission: string;
  readonly modifyPermission: string;
  readonly allowExtract: boolean;
  readonly allowAccessibility: boolean;
};

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const NON_PRINTABLE_ASCII_PATTERN = /[^\x20-\x7e]/;
const MAX_PASSWORD_UTF8_BYTES = 127;

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

export type PasswordStrength = {
  readonly score: 1 | 2 | 3 | 4;
  readonly level: "weak" | "fair" | "good" | "strong";
};

export function evaluatePasswordStrength(password: string): PasswordStrength | null {
  if (!password) return null;
  let points = 0;
  if (password.length >= 8) points += 1;
  if (password.length >= 12) points += 1;
  if (password.length >= 16) points += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) points += 1;
  if (/\d/.test(password)) points += 1;
  if (/[^a-zA-Z0-9]/.test(password)) points += 1;

  if (password.length < 6 || points <= 1) return { score: 1, level: "weak" };
  if (points <= 2) return { score: 2, level: "fair" };
  if (points <= 4) return { score: 3, level: "good" };
  return { score: 4, level: "strong" };
}

export const validate: ToolValidate<ProtectPdfSettings> = (settings) => {
  const userPassword = settings.userPassword ?? "";
  const confirmPassword = settings.confirmPassword ?? "";
  const ownerPassword = settings.restrictPermissions ? (settings.ownerPassword ?? "") : "";
  const isAes128 = settings.encryptionLevel === "128";

  if (!userPassword && !ownerPassword) {
    return settings.restrictPermissions
      ? {
          message: "Enter an open password or an owner password.",
          messageRef: { key: "readiness.passwordOrOwnerRequired" },
        }
      : {
          message: "Enter a password to protect this PDF.",
          messageRef: { key: "readiness.passwordRequired" },
        };
  }

  if (CONTROL_CHAR_PATTERN.test(userPassword) || CONTROL_CHAR_PATTERN.test(ownerPassword)) {
    return {
      message: "Passwords cannot contain line breaks or control characters.",
      messageRef: { key: "readiness.controlChars" },
    };
  }

  if (
    utf8ByteLength(userPassword) > MAX_PASSWORD_UTF8_BYTES ||
    utf8ByteLength(ownerPassword) > MAX_PASSWORD_UTF8_BYTES
  ) {
    return {
      message: "Passwords must be 127 bytes or shorter.",
      messageRef: { key: "readiness.passwordTooLong" },
    };
  }

  if (userPassword && userPassword !== confirmPassword) {
    return {
      message: "Open password and confirmation do not match.",
      messageRef: { key: "readiness.passwordMismatch" },
    };
  }

  if (isAes128 && (NON_PRINTABLE_ASCII_PATTERN.test(userPassword) || NON_PRINTABLE_ASCII_PATTERN.test(ownerPassword))) {
    return {
      message: "AES-128 supports standard ASCII characters only. Switch to AES-256 for Unicode passwords.",
      messageRef: { key: "readiness.asciiOnlyFor128" },
    };
  }

  return null;
};
