export type FileTreeFolderNode<TFile> = {
  readonly kind: "folder";
  readonly name: string;
  readonly path: string;
  readonly children: FileTreeNode<TFile>[];
};

export type FileTreeFileNode<TFile> = {
  readonly kind: "file";
  readonly name: string;
  readonly path: string;
  readonly file: TFile;
};

export type FileTreeNode<TFile> = FileTreeFolderNode<TFile> | FileTreeFileNode<TFile>;

export type FolderNameValidationResult =
  { readonly ok: true; readonly path: string } | { readonly ok: false; readonly error: string };

export type ValidateFolderNameOptions = {
  /** Allow spaces inside folder segment names (e.g. "Meeting Notes"). Defaults to false. */
  readonly allowSpaces?: boolean;
  /** Optional existing file names/paths that cannot share a name with a folder. */
  readonly existingFiles?: readonly string[];
  /** Maximum total path length. Defaults to 64. */
  readonly maxLength?: number;
  /** Example shown in the empty-input error message. */
  readonly placeholderExample?: string;
};

export type BuildFileTreeOptions<TFile> = {
  /** Return the display name for a file (or its full relative path when `getFolder` is omitted). */
  readonly getName: (file: TFile) => string;
  /** Optional folder path containing this file (e.g. `"docs/specs"` or `""` for root). */
  readonly getFolder?: (file: TFile) => string | undefined;
  /** Optional explicit node path (defaults to `folder ? "${folder}/${name}" : name`). */
  readonly getPath?: (file: TFile) => string;
  /** Explicit (possibly empty) folder paths to ensure appear in the tree. */
  readonly folders?: readonly string[];
  /** Optional comparator for sibling files (defaults to case-insensitive alphabetical by name). */
  readonly sortFiles?: (a: FileTreeFileNode<TFile>, b: FileTreeFileNode<TFile>) => number;
};

/** Normalizes a relative folder path into clean `/`-separated segments with no leading/trailing slashes. */
export function normalizeFolderPath(rawPath: string | undefined): string {
  if (typeof rawPath !== "string") return "";
  return rawPath
    .replace(/\\/g, "/")
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => Boolean(segment) && segment !== "." && segment !== "..")
    .join("/");
}

/** Validates a relative folder name or nested folder path (e.g. `components` or `docs/specs`). */
export function validateFolderName(
  rawName: string,
  existingFolders: readonly string[] = [],
  options: ValidateFolderNameOptions = {},
): FolderNameValidationResult {
  const {
    allowSpaces = false,
    existingFiles = [],
    maxLength = 64,
    placeholderExample = "components or utils",
  } = options;

  const trimmed = rawName
    .trim()
    .replace(/^\.\/+/, "")
    .replace(/\/+$/, "");

  if (!trimmed) {
    return { ok: false, error: `Enter a folder name such as ${placeholderExample}.` };
  }
  if (trimmed.length > maxLength) {
    return { ok: false, error: `Folder name must be ${maxLength} characters or fewer.` };
  }
  if (trimmed.startsWith("/") || trimmed.includes("\\") || trimmed.includes("..")) {
    return { ok: false, error: "Use a relative folder name without leading slashes or '..'." };
  }
  if (trimmed.includes("//")) {
    return {
      ok: false,
      error: allowSpaces
        ? "Use letters, numbers, spaces, dots, hyphens, underscores, or '/'."
        : "Use letters, numbers, dots, hyphens, underscores, or '/'.",
    };
  }

  if (allowSpaces) {
    const segments = trimmed.split("/");
    const valid = segments.every(
      (segment) => segment.length > 0 && segment.trim() === segment && /^[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(segment),
    );
    if (!valid) {
      return { ok: false, error: "Use letters, numbers, spaces, dots, hyphens, underscores, or '/'." };
    }
  } else if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(trimmed)) {
    return { ok: false, error: "Use letters, numbers, dots, hyphens, underscores, or '/'." };
  }

  const lower = trimmed.toLowerCase();
  if (existingFolders.some((folder) => normalizeFolderPath(folder).toLowerCase() === lower)) {
    return { ok: false, error: `Folder "${trimmed}" already exists.` };
  }
  if (existingFiles.some((file) => file.toLowerCase() === lower)) {
    return { ok: false, error: `A file named "${trimmed}" already exists.` };
  }

  return { ok: true, path: trimmed };
}

/** Builds a sorted folder-first tree from files and explicit (possibly empty) folders. */
export function buildFileTree<TFile>(
  files: readonly TFile[],
  options: BuildFileTreeOptions<TFile>,
): FileTreeNode<TFile>[] {
  const root: FileTreeNode<TFile>[] = [];

  const ensureFolder = (folderPath: string): FileTreeFolderNode<TFile> => {
    const parts = folderPath.split("/").filter(Boolean);
    let currentList = root;
    let currentPath = "";
    let node!: FileTreeFolderNode<TFile>;
    for (const part of parts) {
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      let existing = currentList.find(
        (entry): entry is FileTreeFolderNode<TFile> =>
          entry.kind === "folder" && entry.path.toLowerCase() === currentPath.toLowerCase(),
      );
      if (!existing) {
        existing = { kind: "folder", name: part, path: currentPath, children: [] };
        currentList.push(existing);
      }
      node = existing;
      currentList = existing.children;
    }
    return node;
  };

  for (const folder of options.folders ?? []) {
    const clean = normalizeFolderPath(folder);
    if (clean) ensureFolder(clean);
  }

  for (const file of files) {
    if (options.getFolder) {
      const folderPath = normalizeFolderPath(options.getFolder(file));
      const fileName = options.getName(file);
      const filePath = options.getPath ? options.getPath(file) : folderPath ? `${folderPath}/${fileName}` : fileName;
      const fileNode: FileTreeFileNode<TFile> = { kind: "file", name: fileName, path: filePath, file };
      if (folderPath) {
        ensureFolder(folderPath).children.push(fileNode);
      } else {
        root.push(fileNode);
      }
    } else {
      const rawName = options.getName(file);
      const parts = rawName.split("/").filter(Boolean);
      if (parts.length === 0) continue;
      const fileName = parts[parts.length - 1]!;
      const filePath = options.getPath ? options.getPath(file) : rawName;
      const fileNode: FileTreeFileNode<TFile> = { kind: "file", name: fileName, path: filePath, file };
      if (parts.length === 1) {
        root.push(fileNode);
      } else {
        ensureFolder(parts.slice(0, -1).join("/")).children.push(fileNode);
      }
    }
  }

  const sortNodes = (nodes: FileTreeNode<TFile>[]): FileTreeNode<TFile>[] => {
    nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
      if (a.kind === "file" && b.kind === "file" && options.sortFiles) {
        return options.sortFiles(a, b);
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
    for (const node of nodes) {
      if (node.kind === "folder") sortNodes(node.children);
    }
    return nodes;
  };

  return sortNodes(root);
}
