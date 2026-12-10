import { randomBytes } from "node:crypto";
import { SAVE_SLUG_LENGTH } from "./constants.ts";

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ALPHABET_LENGTH = ALPHABET.length; // 62
const MAX_UNBIASED_BYTE = Math.floor(256 / ALPHABET_LENGTH) * ALPHABET_LENGTH; // 248

/** Generates an unbiased 10-character base62 public slug (~59.5 bits of entropy). */
export function generateSaveSlug(length = SAVE_SLUG_LENGTH): string {
  const chars: string[] = [];
  while (chars.length < length) {
    const bytes = randomBytes(length * 2);
    for (let i = 0; i < bytes.length && chars.length < length; i++) {
      const byte = bytes[i]!;
      if (byte < MAX_UNBIASED_BYTE) {
        chars.push(ALPHABET[byte % ALPHABET_LENGTH]!);
      }
    }
  }
  return chars.join("");
}
