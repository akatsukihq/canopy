import { readToolFile } from "../../lib/tool-framework/media/fileBytes.ts";
import { validatePdfInput } from "../../lib/tool-framework/media/pdfDocument.ts";
import { QpdfAdapterError, unlockPdfWithQpdf } from "../../lib/tool-framework/media/qpdf.ts";
import { createOutputFilename, validatePdfSelection } from "../../lib/tool-framework/media/validation.ts";
import type { ToolResult } from "../../lib/tool-framework/result.ts";
import { ToolError, type ToolRun } from "../../lib/tool-framework/run.ts";
import { validate, type UnlockPdfSettings } from "./hooks.ts";

export const run: ToolRun<UnlockPdfSettings> = async (ctx): Promise<ToolResult> => {
  const input = ctx.input.files[0];
  if (!input) {
    throw new ToolError("no-files", "Choose a PDF to unlock.", undefined, {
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
      stage: "Unlocking PDF",
      stageMessage: { key: "progress.decryptingPdf" },
    });
    const unlocked = await unlockPdfWithQpdf(data, {
      jobId: crypto.randomUUID(),
      password: ctx.settings.password ?? "",
    });
    ctx.signal.throwIfAborted();

    ctx.progress({
      completed: 1,
      total: 1,
      stage: "Unlock complete",
      stageMessage: { key: "progress.unlockComplete" },
    });

    const output = await ctx.writeArtifact({
      name: createOutputFilename(input.name, "pdf", "unlocked"),
      mime: "application/pdf",
      source: new Uint8Array(unlocked.buffer),
    });

    return {
      render: "files",
      files: [output],
      inputBytes: input.size,
      outputBytes: output.size,
      stats: [
        { label: "Status", value: "Unlocked" },
        {
          label: "Removed",
          value: unlocked.wasPermissionsOnly ? "Permission restrictions" : "Password & restrictions",
        },
      ],
    };
  } catch (error) {
    if (error instanceof QpdfAdapterError) {
      let recovery: string | undefined;
      let recoveryKey: string | undefined;
      if (error.code === "wrong-password") {
        recovery = "Check spelling and Caps Lock, or try the owner password if this PDF uses two passwords.";
        recoveryKey = "recovery.wrongPassword";
      } else if (error.code === "not-encrypted") {
        recovery = "This PDF already opens without restrictions, so no unlocked copy is needed.";
        recoveryKey = "recovery.notEncrypted";
      } else if (error.code === "password-required") {
        recovery = "Enter the PDF open password and run Unlock PDF again.";
        recoveryKey = "recovery.passwordRequired";
      }
      throw new ToolError(error.code, error.message, recovery, {
        ...error.details,
        ...(recoveryKey ? { recoveryMessage: { key: recoveryKey } } : {}),
      });
    }
    throw error;
  }
};

export default run;
