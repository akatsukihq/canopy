import { JSDOM } from "jsdom";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { DOMParser as ProseMirrorDOMParser } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";

import {
  MARKDOWN_DOCS_COLLECTION,
  MARKDOWN_META_COLLECTION,
  MARKDOWN_TEMPLATES,
  computeMarkdownStats,
  createBlankDoc,
  createDocFromTemplate,
  createFolder,
  createInitialDocState,
  deleteDoc,
  deleteFolder,
  deleteMarkdownDocument,
  duplicateDoc,
  importMarkdownFile,
  loadMarkdownDocState,
  renameDoc,
  saveAllMarkdownDocs,
  saveMarkdownDocument,
  saveMarkdownWorkspaceMeta,
  slugifyFilename,
  updateDocContent,
} from "../tools/markdown-editor/documents.ts";
import { buildFileTree, normalizeFolderPath, validateFolderName } from "../components/file-explorer/tree.ts";
import { buildStandaloneHtml } from "../tools/markdown-editor/export.ts";
import { run } from "../tools/markdown-editor/run.ts";
import { MemoryDbAdapter, createCollectionClient } from "../lib/client-db/adapter.ts";
import { IndexedDbAdapter, resolveClientDbAdapter } from "../lib/client-db/indexedDbAdapter.ts";
import { codeLowlight } from "../lib/markdown/codeHighlight.ts";
import { richFormattingExtensions } from "../components/rich-editor/formattingExtensions.ts";
import { RichBlockMath, RichInlineMath } from "../components/rich-editor/mathExtensions.ts";
import { RichTableCell, RichTableHeader } from "../components/rich-editor/tableEditing.ts";
import { MarkdownImageNode } from "../components/rich-editor/MarkdownImageNode.ts";
import { isSafeMarkdownImageSrc, markdownToEditorHtml } from "../components/rich-editor/markdownPaste.ts";
import { serializeRichDocToMarkdown } from "../components/rich-editor/markdownSerialize.ts";
import { getCodeBlockLanguageLabel, resolveCodeBlockLanguage } from "../components/rich-editor/RichCodeBlockView.tsx";
import { CODE_FENCE_INPUT_REGEX } from "../components/rich-editor/codeBlockExtension.ts";

function buildRichMarkdownSchema() {
  return getSchema([
    ...richFormattingExtensions,
    StarterKit.configure({
      codeBlock: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      link: { openOnClick: false },
    }),
    CodeBlockLowlight.configure({ lowlight: codeLowlight }),
    RichInlineMath,
    RichBlockMath,
    TableKit.configure({ tableCell: false, tableHeader: false }),
    RichTableCell,
    RichTableHeader,
    MarkdownImageNode,
  ]);
}

function roundTripMarkdown(schema, markdown) {
  const html = markdownToEditorHtml(markdown, { minHeadingLevel: 1, allowImages: true });
  const dom = new JSDOM(`<!DOCTYPE html><body><div id="root">${html}</div></body>`);
  const root = dom.window.document.getElementById("root");
  const parsed = ProseMirrorDOMParser.fromSchema(schema).parse(root);
  return { html, json: parsed.toJSON(), markdown: serializeRichDocToMarkdown(parsed.toJSON()) };
}

describe("markdown-editor documents", () => {
  it("starts with one blank Untitled document and empty content", () => {
    const state = createInitialDocState();
    expect(state.docs).toHaveLength(1);
    expect(state.docs[0].title).toBe("Untitled document");
    expect(state.docs[0].content).toBe("");
    expect(state.activeId).toBe(state.docs[0].id);
  });

  it("creates populated documents from all 4 templates and falls back for unknown ids", () => {
    expect(MARKDOWN_TEMPLATES).toHaveLength(4);
    for (const template of MARKDOWN_TEMPLATES) {
      const doc = createDocFromTemplate(template.id);
      expect(doc.id).toBeTruthy();
      expect(doc.title).toBe(template.title);
      expect(doc.content).toBe(template.content);
      expect(doc.content.trim().length).toBeGreaterThan(20);
    }

    const fallback = createDocFromTemplate("non-existent-template");
    expect(fallback.title).toBe("Untitled document");
    expect(fallback.content).toBe("");
  });

  it("supports updating, renaming, duplicating, and deleting documents", () => {
    let state = createInitialDocState();
    const firstId = state.activeId;

    state = updateDocContent(state, firstId, "# Release Plan\n\nShip v1.");
    expect(state.docs[0].content).toBe("# Release Plan\n\nShip v1.");

    state = renameDoc(state, firstId, "  Release Plan  ");
    expect(state.docs[0].title).toBe("Release Plan");

    // Blank rename normalizes back to default title
    state = renameDoc(state, firstId, "   ");
    expect(state.docs[0].title).toBe("Untitled document");

    state = renameDoc(state, firstId, "Release Plan");
    const copy = duplicateDoc(state.docs[0]);
    expect(copy.id).not.toBe(firstId);
    expect(copy.title).toBe("Release Plan (Copy)");
    expect(copy.content).toBe(state.docs[0].content);

    state = { docs: [state.docs[0], copy], activeId: copy.id };
    state = deleteDoc(state, copy.id);
    expect(state.docs).toHaveLength(1);
    expect(state.activeId).toBe(firstId);

    // Deleting the last document replaces it with a fresh blank document
    const afterLastDelete = deleteDoc(state, firstId);
    expect(afterLastDelete.docs).toHaveLength(1);
    expect(afterLastDelete.docs[0].id).not.toBe(firstId);
    expect(afterLastDelete.docs[0].title).toBe("Untitled document");
    expect(afterLastDelete.docs[0].content).toBe("");
    expect(afterLastDelete.activeId).toBe(afterLastDelete.docs[0].id);
  });

  it("cleans imported filenames into readable document titles", () => {
    expect(importMarkdownFile("folder/sub/api_design-guide.md", "# API").title).toBe("api design guide");
    expect(importMarkdownFile("C:\\notes\\meeting--notes.markdown", "Notes").title).toBe("meeting notes");
    expect(importMarkdownFile("draft.mdown", "A").title).toBe("draft");
    expect(importMarkdownFile("readme.mkd", "B").title).toBe("readme");
    expect(importMarkdownFile("plain_text.txt", "C").title).toBe("plain text");
    expect(importMarkdownFile(".md", "D").title).toBe("Untitled document");
  });

  it("computes accurate stats and ignores headings inside fenced code blocks", () => {
    expect(computeMarkdownStats("")).toEqual({
      words: 0,
      characters: 0,
      lines: 0,
      headings: 0,
      readingMinutes: 0,
    });

    const sample = [
      "# Real Heading 1",
      "",
      "Intro paragraph with five words.",
      "",
      "```bash",
      "# Not a heading inside backticks",
      "echo hello",
      "```",
      "",
      "~~~python",
      "## Not a heading inside tildes",
      "~~~",
      "",
      "## Real Heading 2",
      "### Real Heading 3",
    ].join("\n");

    const stats = computeMarkdownStats(sample);
    expect(stats.headings).toBe(3);
    expect(stats.lines).toBe(15);
    expect(stats.words).toBeGreaterThan(20);
    expect(stats.characters).toBe(sample.length);
    expect(stats.readingMinutes).toBe(1);

    const longContent = Array.from({ length: 450 }, () => "word").join(" ");
    expect(computeMarkdownStats(longContent).readingMinutes).toBe(3);
  });

  it("slugifies export filenames cleanly", () => {
    expect(slugifyFilename("Q1 Architecture Spec!", "pdf")).toBe("q1-architecture-spec.pdf");
    expect(slugifyFilename("   ", ".MD")).toBe("document.md");
  });
});

describe("client-db adapter & markdown-editor persistence", () => {
  it("supports full CRUD, cloning, and collection isolation on MemoryDbAdapter and createCollectionClient", async () => {
    const db = new MemoryDbAdapter();
    expect(db.kind).toBe("memory");

    const notes = createCollectionClient(db, "test:notes");
    const tags = createCollectionClient(db, "test:tags");

    const inputRecord = { id: "n1", label: "First" };
    await notes.put(inputRecord);
    inputRecord.label = "Mutated externally";

    expect(await notes.get("n1")).toEqual({ id: "n1", label: "First" });
    expect(await tags.get("n1")).toBeNull();

    await notes.putMany([
      { id: "n2", label: "Second" },
      { id: "n3", label: "Third" },
    ]);
    expect((await notes.list()).map((r) => r.id).sort()).toEqual(["n1", "n2", "n3"]);

    await notes.delete("n2");
    expect(await notes.get("n2")).toBeNull();
    expect(await notes.list()).toHaveLength(2);

    await notes.replaceAll([{ id: "n9", label: "Replaced" }]);
    expect(await notes.list()).toEqual([{ id: "n9", label: "Replaced" }]);

    await notes.clear();
    expect(await notes.list()).toEqual([]);
  });

  it("exposes IndexedDbAdapter and falls back to MemoryDbAdapter in Node", async () => {
    const idb = new IndexedDbAdapter({ dbName: "test-canopy-db" });
    expect(idb.kind).toBe("indexeddb");

    const resolved = await resolveClientDbAdapter();
    expect(resolved.kind).toBe("memory");
  });

  it("persists and restores Markdown documents, ordering, activeId, and deletions via documents.ts helpers", async () => {
    const db = new MemoryDbAdapter();

    // Empty database returns null
    expect(await loadMarkdownDocState(db)).toBeNull();

    const docA = { ...createBlankDoc("Alpha"), content: "# Alpha", createdAt: 1000, updatedAt: 1000 };
    const docB = { ...createBlankDoc("Beta"), content: "# Beta", createdAt: 2000, updatedAt: 2000 };
    const docC = { ...createBlankDoc("Gamma"), content: "# Gamma", createdAt: 3000, updatedAt: 3000 };

    await saveMarkdownDocument(db, docA, { activeId: docA.id, order: [docA.id] });
    await saveMarkdownDocument(db, docB, { activeId: docB.id, order: [docB.id, docA.id] });

    const loaded = await loadMarkdownDocState(db);
    expect(loaded).not.toBeNull();
    expect(loaded.docs.map((d) => d.id)).toEqual([docB.id, docA.id]);
    expect(loaded.activeId).toBe(docB.id);

    // Verify records live in the expected collections
    expect(await db.list(MARKDOWN_DOCS_COLLECTION)).toHaveLength(2);
    expect(await db.list(MARKDOWN_META_COLLECTION)).toHaveLength(1);

    // Switch active document and update order
    await saveMarkdownWorkspaceMeta(db, { activeId: docA.id, order: [docA.id, docB.id] });
    const afterSwitch = await loadMarkdownDocState(db);
    expect(afterSwitch.activeId).toBe(docA.id);
    expect(afterSwitch.docs.map((d) => d.id)).toEqual([docA.id, docB.id]);

    // Delete docA and verify activeId falls over to docB
    await deleteMarkdownDocument(db, docA.id, { activeId: docB.id, order: [docB.id] });
    const afterDelete = await loadMarkdownDocState(db);
    expect(afterDelete.docs.map((d) => d.id)).toEqual([docB.id]);
    expect(afterDelete.activeId).toBe(docB.id);

    // Replace all atomically
    await saveAllMarkdownDocs(db, { docs: [docC, docA], activeId: docC.id });
    const afterReplace = await loadMarkdownDocState(db);
    expect(afterReplace.docs.map((d) => d.id)).toEqual([docC.id, docA.id]);
    expect(afterReplace.activeId).toBe(docC.id);
    expect(afterReplace.folders).toEqual([]);
  });

  it("validates folder names and builds sorted nested trees via shared file-explorer helpers", () => {
    expect(normalizeFolderPath("/work//specs/")).toBe("work/specs");
    expect(normalizeFolderPath("a\\b\\..\\c")).toBe("a/b/c");
    expect(normalizeFolderPath("   ")).toBe("");

    // Strict code-style folder validation (default: no spaces)
    expect(validateFolderName("components/ui/", [])).toEqual({ ok: true, path: "components/ui" });
    expect(validateFolderName("my folder", []).ok).toBe(false);
    expect(validateFolderName("../escape", []).ok).toBe(false);
    expect(validateFolderName("components", ["Components"]).ok).toBe(false);
    expect(validateFolderName("App.tsx", [], { existingFiles: ["App.tsx"] }).ok).toBe(false);

    // Space-friendly document folder validation
    expect(validateFolderName("Meeting Notes/Q1 2026", [], { allowSpaces: true })).toEqual({
      ok: true,
      path: "Meeting Notes/Q1 2026",
    });
    expect(validateFolderName("Meeting Notes/Q1 2026", ["meeting notes/q1 2026"], { allowSpaces: true }).ok).toBe(
      false,
    );

    // Folder-first tree with explicit empty folders and separate getFolder accessor
    const rootDoc = createBlankDoc("Zebra");
    const alphaDoc = createBlankDoc("Alpha");
    const nestedDoc = createBlankDoc("Spec", "Work/Specs");
    const duplicateTitleDoc = createBlankDoc("Spec", "Work/Specs");
    const tree = buildFileTree([rootDoc, alphaDoc, nestedDoc, duplicateTitleDoc], {
      folders: ["Archive", "Work/Specs"],
      getFolder: (doc) => doc.folder,
      getName: (doc) => doc.title,
      getPath: (doc) => doc.id,
    });

    expect(tree.map((node) => `${node.kind}:${node.name}`)).toEqual([
      "folder:Archive",
      "folder:Work",
      "file:Alpha",
      "file:Zebra",
    ]);
    const workNode = tree[1];
    expect(workNode.kind).toBe("folder");
    if (workNode.kind === "folder") {
      expect(workNode.children.map((n) => `${n.kind}:${n.path}`)).toEqual(["folder:Work/Specs"]);
      const specsNode = workNode.children[0];
      expect(specsNode.kind).toBe("folder");
      if (specsNode.kind === "folder") {
        expect(specsNode.children).toHaveLength(2);
        expect(new Set(specsNode.children.map((n) => n.path)).size).toBe(2);
      }
    }
  });

  it("supports folder CRUD, folder-scoped document creation, and ClientDbAdapter folder persistence", async () => {
    const db = new MemoryDbAdapter();
    let state = createInitialDocState();
    expect(state.folders).toEqual([]);

    const created = createFolder(state, "Work/Specs");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    state = created.state;
    expect(state.folders).toEqual(["Work/Specs"]);

    // Reject duplicate folder or ancestor already present in tree
    expect(createFolder(state, "work/specs").ok).toBe(false);
    expect(createFolder(state, "Work").ok).toBe(false);

    const createdNotes = createFolder(state, "Meeting Notes");
    expect(createdNotes.ok).toBe(true);
    if (!createdNotes.ok) return;
    state = createdNotes.state;

    const specDoc = createDocFromTemplate("tech-spec", "Work/Specs");
    const importedDoc = importMarkdownFile("q1_review.md", "# Q1", "Meeting Notes");
    const copiedSpec = duplicateDoc(specDoc);
    expect(specDoc.folder).toBe("Work/Specs");
    expect(importedDoc.folder).toBe("Meeting Notes");
    expect(copiedSpec.folder).toBe("Work/Specs");

    state = {
      docs: [specDoc, copiedSpec, importedDoc, ...state.docs],
      activeId: specDoc.id,
      folders: state.folders,
    };

    await saveAllMarkdownDocs(db, state);
    const restored = await loadMarkdownDocState(db);
    expect(restored).not.toBeNull();
    expect(restored.folders).toEqual(["Work/Specs", "Meeting Notes"]);
    expect(restored.docs.find((d) => d.id === specDoc.id)?.folder).toBe("Work/Specs");
    expect(restored.docs.find((d) => d.id === importedDoc.id)?.folder).toBe("Meeting Notes");

    // Deleting a parent folder removes nested subfolders and all documents inside them
    const afterFolderDelete = deleteFolder(restored, "Work");
    expect(afterFolderDelete.folders).toEqual(["Meeting Notes"]);
    expect(afterFolderDelete.docs.some((d) => d.folder?.startsWith("Work"))).toBe(false);
    expect(afterFolderDelete.activeId).not.toBe(specDoc.id);

    // Persisting updated state reflects deleted folder
    await saveAllMarkdownDocs(db, afterFolderDelete);
    const reloaded = await loadMarkdownDocState(db);
    expect(reloaded.folders).toEqual(["Meeting Notes"]);
    expect(reloaded.docs.some((d) => d.folder?.startsWith("Work"))).toBe(false);

    // Deleting a folder containing the only document leaves a fresh root blank document
    const onlyNested = createBlankDoc("Solo", "Temp");
    const soloState = deleteFolder({ docs: [onlyNested], activeId: onlyNested.id, folders: ["Temp"] }, "Temp");
    expect(soloState.folders).toEqual([]);
    expect(soloState.docs).toHaveLength(1);
    expect(soloState.docs[0].title).toBe("Untitled document");
    expect(soloState.docs[0].folder).toBeUndefined();
  });
});

describe("rich editor markdownPaste + markdownSerialize round-trip & image safety", () => {
  const schema = buildRichMarkdownSchema();

  it("round-trips headings H1-H6, inline formatting, links, task lists, aligned tables, code blocks, math, and images", () => {
    const source = [
      "# Heading 1",
      "",
      "## Heading 2",
      "",
      "### Heading 3",
      "",
      "#### Heading 4",
      "",
      "##### Heading 5",
      "",
      "###### Heading 6",
      "",
      "Use **bold**, *italic*, ~~strike~~, `inline()`, ==highlighted==, and [Docs](https://example.com/docs).",
      "",
      "- [x] Completed task",
      "- [ ] Open task",
      "",
      "| Left | Center | Right |",
      "| :--- | :---: | ---: |",
      "| Alpha | Beta | 42 |",
      "",
      "```ts",
      "const total: number = 42;",
      "```",
      "",
      "Inline math $a^2 + b^2 = c^2$ in a sentence.",
      "",
      "$$",
      "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
      "$$",
      "",
      '![Architecture diagram](https://example.com/arch.png "System flow")',
    ].join("\n");

    const { markdown } = roundTripMarkdown(schema, source);

    expect(markdown).toContain("# Heading 1");
    expect(markdown).toContain("## Heading 2");
    expect(markdown).toContain("### Heading 3");
    expect(markdown).toContain("#### Heading 4");
    expect(markdown).toContain("##### Heading 5");
    expect(markdown).toContain("###### Heading 6");
    expect(markdown).toContain("**bold**");
    expect(markdown).toContain("*italic*");
    expect(markdown).toContain("~~strike~~");
    expect(markdown).toContain("`inline()`");
    expect(markdown).toContain("==highlighted==");
    expect(markdown).toContain("[Docs](https://example.com/docs)");
    expect(markdown).toContain("- [x] Completed task");
    expect(markdown).toContain("- [ ] Open task");
    expect(markdown).toContain("| Left | Center | Right |");
    expect(markdown).toContain("| :--- | :---: | ---: |");
    expect(markdown).toContain("| Alpha | Beta | 42 |");
    expect(markdown).toContain("```ts\nconst total: number = 42;\n```");
    expect(markdown).toContain("$a^2 + b^2 = c^2$");
    expect(markdown).toContain("$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$");
    expect(markdown).toContain('![Architecture diagram](https://example.com/arch.png "System flow")');
  });

  it("rejects XSS image sources while allowing safe URLs and raster data URLs", () => {
    expect(isSafeMarkdownImageSrc("https://example.com/pic.png")).toBe(true);
    expect(isSafeMarkdownImageSrc("http://example.com/pic.jpg")).toBe(true);
    expect(isSafeMarkdownImageSrc("/images/diagram.webp")).toBe(true);
    expect(isSafeMarkdownImageSrc("./diagram.png")).toBe(true);
    expect(isSafeMarkdownImageSrc("data:image/png;base64,iVBORw0KGgo=")).toBe(true);
    expect(isSafeMarkdownImageSrc("data:image/webp;base64,UklGRh4=")).toBe(true);

    // Unsafe / XSS vectors
    expect(isSafeMarkdownImageSrc("")).toBe(false);
    expect(isSafeMarkdownImageSrc("javascript:alert(1)")).toBe(false);
    expect(isSafeMarkdownImageSrc("JAVASCRIPT:alert(1)")).toBe(false);
    expect(isSafeMarkdownImageSrc("vbscript:msgbox(1)")).toBe(false);
    expect(isSafeMarkdownImageSrc("file:///etc/passwd")).toBe(false);
    expect(isSafeMarkdownImageSrc("data:image/svg+xml;base64,PHN2Zy8+")).toBe(false);
    expect(isSafeMarkdownImageSrc("data:text/html;base64,PHNjcmlwdD4=")).toBe(false);
    expect(isSafeMarkdownImageSrc("https://user:pass@example.com/secret.png")).toBe(false);
    expect(isSafeMarkdownImageSrc("//evil.example.com/track.png")).toBe(false);

    // Unsafe markdown image syntax must NOT emit an <img> tag
    const unsafeHtml = markdownToEditorHtml(
      "![xss](javascript:alert(1))\n\n![svg](data:image/svg+xml;base64,PHN2Zy8+)",
      { minHeadingLevel: 1, allowImages: true },
    );
    expect(unsafeHtml).not.toContain("<img");
  });
});

describe("markdown-editor export & tool run", () => {
  it("builds standalone HTML with escaped title, rendered blocks, print styles, and escaped raw scripts", () => {
    const html = buildStandaloneHtml(
      'Spec <script>alert("xss")</script>',
      "# Overview\n\n| Key | Value |\n| --- | --- |\n| Mode | Local |\n\n```js\nconst x = 1;\n```\n\n<script>evil()</script>",
    );

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("<title>Spec &lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;</title>");
    expect(html).toContain("<h1>Overview</h1>");
    expect(html).toContain("<table>");
    expect(html).toContain('class="language-js"');
    expect(html).toContain("@media print");
    expect(html).not.toContain("<script>evil()</script>");
    expect(html).toContain("&lt;script&gt;evil()&lt;/script&gt;");
  });

  it("returns a ready empty result for blank input and HTML + artifacts + stats for Markdown input", () => {
    const baseCtx = {
      settings: {},
      signal: new AbortController().signal,
      progress: () => {},
      writeArtifact: async () => {
        throw new Error("not used");
      },
    };

    const emptyResult = run({
      ...baseCtx,
      input: { text: "   ", files: [] },
    });
    expect(emptyResult.render).toBe("none");
    expect(emptyResult.verdict?.level).toBe("ok");
    expect(emptyResult.stats).toEqual([
      { label: "Words", value: "0" },
      { label: "Characters", value: "3" },
      { label: "Lines", value: "1" },
      { label: "Headings", value: "0" },
      { label: "Reading time", value: "0 min" },
    ]);

    const markdown = "# Launch Checklist\n\n- [x] Verify tests\n- [ ] Ship release\n";
    const populatedResult = run({
      ...baseCtx,
      input: { text: markdown, files: [] },
    });
    expect(populatedResult.render).toBe("html");
    if (populatedResult.render === "html") {
      expect(populatedResult.downloadName).toBe("launch-checklist.html");
      expect(populatedResult.html).toContain("<h1>Launch Checklist</h1>");
      expect(populatedResult.artifacts).toHaveLength(2);
      expect(populatedResult.artifacts?.[0]).toMatchObject({
        storage: "inline",
        name: "launch-checklist.md",
        mimeType: "text/markdown;charset=utf-8",
        content: markdown,
      });
      expect(populatedResult.artifacts?.[1]).toMatchObject({
        storage: "inline",
        name: "launch-checklist.html",
        mimeType: "text/html;charset=utf-8",
      });
      expect(populatedResult.stats?.find((s) => s.label === "Headings")?.value).toBe("1");
    }
  });

  it("normalizes common code fence language aliases to canonical labels", () => {
    expect(resolveCodeBlockLanguage("ts")).toBe("typescript");
    expect(getCodeBlockLanguageLabel("ts")).toBe("TypeScript");
    expect(resolveCodeBlockLanguage("TSX")).toBe("typescript");
    expect(resolveCodeBlockLanguage("sh")).toBe("bash");
    expect(getCodeBlockLanguageLabel("zsh")).toBe("Bash");
    expect(resolveCodeBlockLanguage("yml")).toBe("yaml");
    expect(getCodeBlockLanguageLabel("yml")).toBe("YAML");
    expect(resolveCodeBlockLanguage("mmd")).toBe("mermaid");
    expect(getCodeBlockLanguageLabel("Mermaid")).toBe("Mermaid");
    expect(getCodeBlockLanguageLabel("")).toBe("Plain text");
    expect(getCodeBlockLanguageLabel("plaintext")).toBe("Plain text");
    expect(resolveCodeBlockLanguage("elixir")).toBe("elixir");
    expect(getCodeBlockLanguageLabel("elixir")).toBe("elixir");

    expect("```\n".match(CODE_FENCE_INPUT_REGEX)?.[2]).toBeUndefined();
    expect("```ts ".match(CODE_FENCE_INPUT_REGEX)?.[2]).toBe("ts");
    expect("```c++\n".match(CODE_FENCE_INPUT_REGEX)?.[2]).toBe("c++");
    expect("```C#\n".match(CODE_FENCE_INPUT_REGEX)?.[2]).toBe("C#");
    expect("~~~robots.txt ".match(CODE_FENCE_INPUT_REGEX)?.[2]).toBe("robots.txt");
  });
});
