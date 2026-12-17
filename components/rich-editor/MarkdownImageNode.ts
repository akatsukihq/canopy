import { Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { isSafeMarkdownImageSrc } from "./markdownPaste";
import { MarkdownImageView } from "./MarkdownImageView";

export const MarkdownImageNode = Node.create({
  name: "markdownImage",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      src: { default: "" },
      alt: { default: "" },
      title: { default: null },
    };
  },
  parseHTML() {
    return [
      {
        tag: 'figure[data-type="markdown-image"]',
        getAttrs: (element) => {
          const img = element.querySelector("img");
          const src = img?.getAttribute("src")?.trim() ?? "";
          if (!isSafeMarkdownImageSrc(src)) return false;
          return {
            src,
            alt: img?.getAttribute("alt") ?? "",
            title: img?.getAttribute("title") || null,
          };
        },
      },
      {
        tag: "img[src]",
        getAttrs: (element) => {
          const src = element.getAttribute("src")?.trim() ?? "";
          if (!isSafeMarkdownImageSrc(src)) return false;
          return {
            src,
            alt: element.getAttribute("alt") ?? "",
            title: element.getAttribute("title") || null,
          };
        },
      },
    ];
  },
  renderHTML({ node, HTMLAttributes }) {
    const src = typeof node.attrs.src === "string" ? node.attrs.src.trim() : "";
    const safeSrc = isSafeMarkdownImageSrc(src) ? src : "";
    const alt = typeof node.attrs.alt === "string" ? node.attrs.alt : "";
    const title = typeof node.attrs.title === "string" && node.attrs.title.trim() ? node.attrs.title.trim() : undefined;
    return [
      "figure",
      mergeAttributes(HTMLAttributes, { "data-type": "markdown-image" }),
      ["img", { src: safeSrc, alt, ...(title ? { title } : {}) }],
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(MarkdownImageView);
  },
});
