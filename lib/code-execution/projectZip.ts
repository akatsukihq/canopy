import { strToU8, zipSync } from "fflate";

import { ToolError } from "@/lib/tool-framework/run";

import { isValidProjectFileName } from "./projectFiles";

/**
 * Packages validated project files into a UTF-8 `.zip` archive.
 * Rejects empty lists, invalid/traversal paths, case-insensitive duplicates, and NUL bytes.
 */
export function createProjectZip(files: readonly { readonly name: string; readonly content: string }[]): Uint8Array {
  if (!Array.isArray(files) || files.length === 0) {
    throw new ToolError(
      "zip-empty",
      "At least one file is required to create a ZIP archive.",
      "Add a project file and try again.",
    );
  }

  const seen = new Set<string>();
  const entries: Record<string, Uint8Array> = Object.create(null);

  for (const file of files) {
    if (!file || typeof file.name !== "string" || !isValidProjectFileName(file.name)) {
      throw new ToolError(
        "file-name-invalid",
        `Invalid file name "${typeof file?.name === "string" ? file.name : ""}".`,
        "Use 1–64 characters from letters, numbers, '.', '_', '-', or '/' without leading slashes or '..'.",
      );
    }

    const lower = file.name.toLowerCase();
    if (seen.has(lower)) {
      throw new ToolError(
        "file-name-duplicate",
        `Duplicate file name "${file.name}".`,
        "Give every file a unique name (case-insensitive).",
      );
    }
    seen.add(lower);

    if (typeof file.content !== "string" || !file.content.isWellFormed()) {
      throw new ToolError(
        "source-encoding",
        `File "${file.name}" is not valid UTF-8 text.`,
        "Remove the unsupported characters and try again.",
      );
    }

    if (file.content.includes("\0")) {
      throw new ToolError(
        "source-nul",
        `File "${file.name}" contains a NUL character.`,
        "Remove the NUL (\\0) characters and try again.",
      );
    }

    entries[file.name] = strToU8(file.content);
  }

  return zipSync(entries, { level: 6 });
}

/** Sanitizes a tool slug into a safe `.zip` download filename (e.g. `python-compiler-project.zip`). */
export function toZipFileName(slug: string): string {
  const cleaned = (typeof slug === "string" ? slug : "")
    .trim()
    .toLowerCase()
    .replace(/\.zip$/i, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");

  if (!cleaned || cleaned === "project") return "project.zip";
  return `${cleaned}-project.zip`;
}
