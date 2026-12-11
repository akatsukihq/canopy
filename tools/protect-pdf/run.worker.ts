import { readToolFile } from "../../lib/tool-framework/media/fileBytes.ts";
import { validatePdfInput } from "../../lib/tool-framework/media/pdfDocument.ts";
import {
  protectPdfWithQpdf,
  QpdfAdapterError,
  type PdfEncryptionBits,
  type PdfModifyPermission,
  type PdfPrintPermission,
} from "../../lib/tool-framework/media/qpdf.ts";
import { createOutputFilename, validatePdfSelection } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { validate, type ProtectPdfSettings } from "./hooks.ts";

function encryptionBits(value: string): PdfEncryptionBits {
  return value === "128" ? 128 : 256;
}

function printPermission(value: string): PdfPrintPermission {
  if (value === "none" || value === "low") return value;
  return "full";
}

function modifyPermission(value: string): PdfModifyPermission {
  if (value === "none" || value === "assembly" || value === "form" || value === "annotate") return value;
  return "all";
}

export const run: ToolRun<ProtectPdfSettings> = async (ctx): Promise<ToolResult> => {
  const input = ctx.input.files[0];
  if (!input) {
    throw new ToolError("no-files", "Choose a PDF to protect.", undefined, {
      messageRef: { key: "errors.noFiles" },
    });
  }

  const selection = validatePdfSelection([{ size: input.size }]);
  if (!selection.ok) throw new ToolError(selection.code, selection.message, undefined, selection.details);
  await validatePdfInput(input);

  const issue = validate(ctx.settings, [input]);
  if (issue) {
    if (typeof issue === "string") throw new ToolError("invalid-settings", issue);
    throw new ToolError("invalid-settings", issue.message, undefined, { messageRef: issue.messageRef });
  }

  const bits = encryptionBits(ctx.settings.encryptionLevel);
  const restrict = ctx.settings.restrictPermissions === true;
  const userPassword = ctx.settings.userPassword;
  const ownerPassword = restrict ? ctx.settings.ownerPassword : "";
  const print: PdfPrintPermission = restrict ? printPermission(ctx.settings.printPermission) : "full";
  const modify: PdfModifyPermission = restrict ? modifyPermission(ctx.settings.modifyPermission) : "all";
  const extract = restrict ? ctx.settings.allowExtract !== false : true;
  const accessibility = restrict ? ctx.settings.allowAccessibility !== false : true;

  try {
    ctx.progress({
      completed: 0,
      total: 1,
      stage: "Reading PDF",
      stageMessage: { key: "progress.readingPdf" },
    });
    const data = await readToolFile(input);
    ctx.signal.throwIfAborted();

    ctx.progress({
      completed: 0,
      total: 1,
      stage: "Encrypting PDF",
      stageMessage: { key: "progress.encryptingPdf" },
    });
    const protectedBuffer = await protectPdfWithQpdf(data, {
      jobId: crypto.randomUUID(),
      userPassword,
      ownerPassword,
      bits,
      print,
      modify,
      extract,
      accessibility,
    });
    ctx.signal.throwIfAborted();

    ctx.progress({
      completed: 1,
      total: 1,
      stage: "Protection complete",
      stageMessage: { key: "progress.protectionComplete" },
    });

    const output = await ctx.writeArtifact({
      name: createOutputFilename(input.name, "pdf", "protected"),
      mime: "application/pdf",
      source: new Uint8Array(protectedBuffer),
    });

    return {
      render: "files",
      files: [output],
      inputBytes: input.size,
      outputBytes: output.size,
      stats: [
        { label: "Encryption", value: bits === 128 ? "AES-128" : "AES-256" },
        {
          label: "Access",
          value: userPassword ? (restrict ? "Open password & restrictions" : "Open password") : "Restrictions only",
        },
      ],
    };
  } catch (error) {
    if (error instanceof QpdfAdapterError) {
      const recovery =
        error.code === "already-encrypted"
          ? "Use Unlock PDF to remove the existing password first, then protect the unlocked copy."
          : undefined;
      throw new ToolError(error.code, error.message, recovery, {
        ...error.details,
        ...(error.code === "already-encrypted" ? { recoveryMessage: { key: "recovery.alreadyEncrypted" } } : {}),
      });
    }
    throw error;
  }
};

export default run;
