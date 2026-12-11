import type { ToolErrorDetails } from "../run.ts";

type QpdfModule = {
  FS: {
    readFile(path: string): Uint8Array;
    unlink(path: string): void;
    writeFile(path: string, data: Uint8Array): void;
  };
  callMain(arguments_: string[]): number;
};

export type PreservePdfOptions = {
  jobId: string;
  removeMetadata: boolean;
};

export type PdfEncryptionBits = 128 | 256;
export type PdfPrintPermission = "full" | "low" | "none";
export type PdfModifyPermission = "all" | "annotate" | "form" | "assembly" | "none";

export type ProtectPdfOptions = {
  jobId: string;
  userPassword: string;
  ownerPassword: string;
  bits: PdfEncryptionBits;
  print: PdfPrintPermission;
  modify: PdfModifyPermission;
  extract: boolean;
  accessibility: boolean;
};

export type UnlockPdfOptions = {
  jobId: string;
  password: string;
};

export type UnlockPdfResult = {
  buffer: ArrayBuffer;
  hadOpenPassword: boolean;
  wasPermissionsOnly: boolean;
};

export type QpdfAdapterErrorCode =
  "qpdf-failed" | "qpdf-unavailable" | "already-encrypted" | "not-encrypted" | "wrong-password" | "password-required";

export class QpdfAdapterError extends Error {
  readonly code: QpdfAdapterErrorCode;
  readonly details?: ToolErrorDetails;

  constructor(code: QpdfAdapterErrorCode, message: string, details?: ToolErrorDetails) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

let modulePromise: Promise<QpdfModule> | null = null;
let activeStderr: string[] | null = null;
let qpdfQueue: Promise<unknown> = Promise.resolve();

function serializeQpdf<T>(task: () => Promise<T>): Promise<T> {
  const next = qpdfQueue.then(task, task);
  qpdfQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function sanitizeJobId(jobId: string): string {
  const safeJobId = jobId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  if (!safeJobId) {
    throw new QpdfAdapterError("qpdf-failed", "The qpdf job identifier is invalid.", {
      messageRef: { key: "media.pdf.qpdfFailed" },
    });
  }
  return safeJobId;
}

function copyUint8ArrayBuffer(data: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

async function runQpdfCommand(qpdf: QpdfModule, args: string[]): Promise<{ status: number; stderr: string }> {
  const stderr: string[] = [];
  activeStderr = stderr;
  try {
    const status = await Promise.resolve(qpdf.callMain(args));
    return { status, stderr: stderr.join("\n") };
  } finally {
    activeStderr = null;
  }
}

export async function preservePdfWithQpdf(input: ArrayBuffer, options: PreservePdfOptions) {
  assertQpdfEnvironment("preserve");
  const safeJobId = sanitizeJobId(options.jobId);
  const inputPath = `/input-${safeJobId}.pdf`;
  const outputPath = `/output-${safeJobId}.pdf`;

  return serializeQpdf(async () => {
    const qpdf = await getQpdfModule("preserve");
    try {
      qpdf.FS.writeFile(inputPath, new Uint8Array(input));
      const { status } = await runQpdfCommand(qpdf, buildQpdfArguments(inputPath, outputPath, options.removeMetadata));
      if (status !== 0) {
        throw new QpdfAdapterError(
          "qpdf-failed",
          "qpdf could not rewrite this document. The original file was not changed.",
          { messageRef: { key: "media.pdf.qpdfFailed2" } },
        );
      }
      return copyUint8ArrayBuffer(new Uint8Array(qpdf.FS.readFile(outputPath)));
    } catch (error) {
      if (error instanceof QpdfAdapterError) throw error;
      throw new QpdfAdapterError(
        "qpdf-failed",
        "qpdf could not rewrite this document. The original file was not changed.",
        { messageRef: { key: "media.pdf.qpdfFailed2" } },
      );
    } finally {
      unlinkIfPresent(qpdf, inputPath);
      unlinkIfPresent(qpdf, outputPath);
    }
  });
}

export function buildQpdfArguments(inputPath: string, outputPath: string, removeMetadata: boolean) {
  return [
    inputPath,
    "--object-streams=generate",
    "--stream-data=compress",
    "--recompress-flate",
    "--compression-level=9",
    ...(removeMetadata ? ["--remove-info", "--remove-metadata"] : []),
    outputPath,
  ];
}

export function buildProtectPdfArguments(
  inputPath: string,
  outputPath: string,
  options: Omit<ProtectPdfOptions, "jobId">,
): string[] {
  const userPassword = options.userPassword;
  // QPDF rejects a non-empty user password with an empty owner password under 256-bit AES
  // because the document could be opened without a password. Reuse the open password as the
  // owner password unless the caller explicitly sets a separate owner password.
  const ownerPassword =
    options.ownerPassword.length > 0 ? options.ownerPassword : userPassword.length > 0 ? userPassword : "";
  const encryptArgs: string[] = [
    "--encrypt",
    `--user-password=${userPassword}`,
    `--owner-password=${ownerPassword}`,
    `--bits=${options.bits}`,
    ...(options.bits === 128 ? ["--use-aes=y"] : []),
    `--print=${options.print}`,
    `--modify=${options.modify}`,
    `--extract=${options.extract ? "y" : "n"}`,
    `--accessibility=${options.accessibility ? "y" : "n"}`,
    "--",
  ];
  return [inputPath, "--warning-exit-0", ...encryptArgs, outputPath];
}

export function buildUnlockPdfArguments(inputPath: string, outputPath: string, passwordFilePath?: string): string[] {
  return [
    ...(passwordFilePath ? [`--password-file=${passwordFilePath}`] : []),
    "--decrypt",
    "--warning-exit-0",
    inputPath,
    outputPath,
  ];
}

export async function protectPdfWithQpdf(input: ArrayBuffer, options: ProtectPdfOptions): Promise<ArrayBuffer> {
  if (!options.userPassword && !options.ownerPassword) {
    throw new QpdfAdapterError(
      "password-required",
      "Enter an open password or an owner password to protect this PDF.",
      {
        messageRef: { key: "media.pdf.passwordRequired" },
      },
    );
  }
  assertQpdfEnvironment("security");
  const safeJobId = sanitizeJobId(options.jobId);
  const inputPath = `/protect-in-${safeJobId}.pdf`;
  const outputPath = `/protect-out-${safeJobId}.pdf`;

  return serializeQpdf(async () => {
    const qpdf = await getQpdfModule("security");
    const inputBytes = new Uint8Array(input);
    const hasEncryptHint = detectPdfEncryptionHint(inputBytes);
    try {
      qpdf.FS.writeFile(inputPath, inputBytes);
      // qpdf --requires-password returns 3 for permissions-only encrypted PDFs, and 2 for
      // unencrypted, open-password-protected (without password), or malformed PDFs.
      const check = await runQpdfCommand(qpdf, ["--requires-password", inputPath]);
      if (check.status === 0 || check.status === 3) {
        throw new QpdfAdapterError(
          "already-encrypted",
          "This PDF is already password-protected or encrypted. Unlock it first before setting a new password.",
          { messageRef: { key: "media.pdf.alreadyEncrypted" } },
        );
      }
      if (hasEncryptHint) {
        const validityCheck = await runQpdfCommand(qpdf, ["--warning-exit-0", "--check", inputPath]);
        if (validityCheck.status !== 0) {
          throw new QpdfAdapterError(
            "already-encrypted",
            "This PDF is already password-protected or encrypted. Unlock it first before setting a new password.",
            { messageRef: { key: "media.pdf.alreadyEncrypted" } },
          );
        }
      }

      const args = buildProtectPdfArguments(inputPath, outputPath, options);
      const { status } = await runQpdfCommand(qpdf, args);
      if (status !== 0) {
        throw new QpdfAdapterError("qpdf-failed", "Could not encrypt this PDF. The original file was not changed.", {
          messageRef: { key: "media.pdf.qpdfEncryptFailed" },
        });
      }
      return copyUint8ArrayBuffer(new Uint8Array(qpdf.FS.readFile(outputPath)));
    } catch (error) {
      if (error instanceof QpdfAdapterError) throw error;
      throw new QpdfAdapterError("qpdf-failed", "Could not encrypt this PDF. The original file was not changed.", {
        messageRef: { key: "media.pdf.qpdfEncryptFailed" },
      });
    } finally {
      unlinkIfPresent(qpdf, inputPath);
      unlinkIfPresent(qpdf, outputPath);
    }
  });
}

export async function unlockPdfWithQpdf(input: ArrayBuffer, options: UnlockPdfOptions): Promise<UnlockPdfResult> {
  assertQpdfEnvironment("security");
  const safeJobId = sanitizeJobId(options.jobId);
  const inputPath = `/unlock-in-${safeJobId}.pdf`;
  const outputPath = `/unlock-out-${safeJobId}.pdf`;
  const passwordPath = `/unlock-pw-${safeJobId}.txt`;
  const hasPassword = options.password.length > 0;

  return serializeQpdf(async () => {
    const qpdf = await getQpdfModule("security");
    const inputBytes = new Uint8Array(input);
    const hasEncryptHint = detectPdfEncryptionHint(inputBytes);
    try {
      qpdf.FS.writeFile(inputPath, inputBytes);
      // qpdf --requires-password without a password returns:
      //   3: encrypted with empty user password (permissions-only restrictions)
      //   0: encrypted and requires a password (in CLI builds that don't error first)
      //   2: unencrypted, OR open-password-protected (qpdf-wasm exits 2 on invalid password), OR malformed
      const openCheck = await runQpdfCommand(qpdf, ["--requires-password", inputPath]);
      const wasPermissionsOnly = openCheck.status === 3;

      if (!wasPermissionsOnly && openCheck.status === 2) {
        const validityCheck = await runQpdfCommand(qpdf, ["--warning-exit-0", "--check", inputPath]);
        if (validityCheck.status === 0) {
          throw new QpdfAdapterError(
            "not-encrypted",
            "This PDF is not password-protected or encrypted. No changes are needed.",
            { messageRef: { key: "media.pdf.notEncrypted" } },
          );
        }
      }

      const hadOpenPassword = !wasPermissionsOnly;
      if (hadOpenPassword && !hasPassword) {
        if (hasEncryptHint) {
          throw new QpdfAdapterError(
            "password-required",
            "This PDF requires a password to open. Enter the password and try again.",
            { messageRef: { key: "media.pdf.unlockPasswordRequired" } },
          );
        }
        throw new QpdfAdapterError("qpdf-failed", "Could not unlock this PDF. The original file was not changed.", {
          messageRef: { key: "media.pdf.qpdfDecryptFailed" },
        });
      }

      if (hasPassword) {
        qpdf.FS.writeFile(passwordPath, new TextEncoder().encode(options.password));
      }

      const args = buildUnlockPdfArguments(inputPath, outputPath, hasPassword ? passwordPath : undefined);
      const { status, stderr } = await runQpdfCommand(qpdf, args);
      if (status !== 0) {
        if (/invalid password/i.test(stderr) || (hadOpenPassword && hasEncryptHint)) {
          throw new QpdfAdapterError("wrong-password", "The password is incorrect.", {
            messageRef: { key: "media.pdf.wrongPassword" },
          });
        }
        throw new QpdfAdapterError("qpdf-failed", "Could not unlock this PDF. The original file was not changed.", {
          messageRef: { key: "media.pdf.qpdfDecryptFailed" },
        });
      }

      return {
        buffer: copyUint8ArrayBuffer(new Uint8Array(qpdf.FS.readFile(outputPath))),
        hadOpenPassword,
        wasPermissionsOnly,
      };
    } catch (error) {
      if (error instanceof QpdfAdapterError) throw error;
      throw new QpdfAdapterError("qpdf-failed", "Could not unlock this PDF. The original file was not changed.", {
        messageRef: { key: "media.pdf.qpdfDecryptFailed" },
      });
    } finally {
      unlinkIfPresent(qpdf, inputPath);
      unlinkIfPresent(qpdf, outputPath);
      unlinkIfPresent(qpdf, passwordPath);
    }
  });
}

/**
 * Lightweight byte-level check for a PDF `/Encrypt` dictionary reference in the
 * file header/trailer regions. Used only as a non-authoritative UI hint (for
 * example to flag permissions-only PDFs that still render in PDF.js); qpdf in
 * the worker remains the authoritative encryption check.
 */
export function detectPdfEncryptionHint(bytes: Uint8Array): boolean {
  const windowSize = 262_144;
  const decoder = new TextDecoder("latin1");
  const pattern = /\/Encrypt\s+(?:\d+\s+\d+\s+R|<<)/;
  if (bytes.byteLength <= windowSize * 2) {
    return pattern.test(decoder.decode(bytes));
  }
  const head = decoder.decode(bytes.subarray(0, windowSize));
  if (pattern.test(head)) return true;
  const tail = decoder.decode(bytes.subarray(bytes.byteLength - windowSize));
  return pattern.test(tail);
}

function assertQpdfEnvironment(feature: "preserve" | "security") {
  if (globalThis.crossOriginIsolated !== true || typeof globalThis.SharedArrayBuffer === "undefined") {
    if (feature === "security") {
      throw new QpdfAdapterError(
        "qpdf-unavailable",
        "This browser blocked local PDF protection. Reload the page or try a standard browser window.",
        { messageRef: { key: "media.pdf.qpdfSecurityUnavailable" } },
      );
    }
    throw new QpdfAdapterError(
      "qpdf-unavailable",
      "Preserve Document compression requires a cross-origin-isolated browser. No fallback was applied.",
      { messageRef: { key: "media.pdf.qpdfUnavailable" } },
    );
  }
}

async function getQpdfModule(feature: "preserve" | "security") {
  try {
    modulePromise ??= createQpdfModule();
    return await modulePromise;
  } catch {
    modulePromise = null;
    if (feature === "security") {
      throw new QpdfAdapterError("qpdf-unavailable", "PDF encryption and unlocking are unavailable in this browser.", {
        messageRef: { key: "media.pdf.qpdfSecurityUnavailable2" },
      });
    }
    throw new QpdfAdapterError(
      "qpdf-unavailable",
      "Preserve Document compression is unavailable in this browser. No fallback was applied.",
      { messageRef: { key: "media.pdf.qpdfUnavailable2" } },
    );
  }
}

async function createQpdfModule() {
  const { default: createQpdf } = await import("qpdf-wasm");
  return createQpdf({
    locateFile: (file) => `/media/vendor/qpdf/${file}`,
    noInitialRun: true,
    print: () => undefined,
    printErr: (message: string) => {
      activeStderr?.push(message);
    },
  });
}

function unlinkIfPresent(qpdf: QpdfModule, path: string) {
  try {
    qpdf.FS.unlink(path);
  } catch {
    // The virtual file is absent after an initialization or qpdf failure.
  }
}
