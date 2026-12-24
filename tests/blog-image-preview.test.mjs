import { afterAll, expect, test, vi } from "vitest";

const state = { values: [], index: 0 };
globalThis.__blogImagePreviewTest = state;

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal()),
  useState: (initial) => {
    const s = globalThis.__blogImagePreviewTest;
    const i = s.index++;
    if (!(i in s.values)) s.values[i] = typeof initial === "function" ? initial() : initial;
    return [s.values[i], (value) => (s.values[i] = typeof value === "function" ? value(s.values[i]) : value)];
  },
  useEffect: () => {},
  useRef: (initial) => ({ current: initial }),
}));
vi.mock("@/components/ui/index.tsx", () => ({
  Button: "button",
  MediaPreview: "media-preview",
  PreviewZoomControls: "preview-zoom-controls",
  Tooltip: "tooltip",
  TooltipContent: "tooltip-content",
  TooltipProvider: "provider",
  TooltipTrigger: "trigger",
  usePreviewPinchZoom: () => {},
}));

const { ImagePreviewOverlay, ImagePreview } = await import("../components/content/ImagePreview.tsx");
afterAll(() => {
  delete globalThis.__blogImagePreviewTest;
});

const walk = (node) =>
  Array.isArray(node) ? node.flatMap(walk) : node?.props ? [node, ...walk(node.props.children)] : [];

function renderOverlay(props) {
  state.index = 0;
  return walk(ImagePreviewOverlay(props));
}

test("image preview overlay opens MediaPreview with alt/caption and closes cleanly", () => {
  const props = {
    src: "https://res.cloudinary.com/demo/image/upload/sample.jpg",
    alt: "Workflow architecture diagram",
    caption: "171 nodes across 6 families",
  };
  state.values = [false];
  const closedNodes = renderOverlay(props);
  expect(closedNodes.some((node) => node.type === ImagePreview)).toBe(false);

  const trigger = closedNodes.find((node) => node.type === "button");
  expect(trigger.props["aria-label"]).toBe("Open full-size image: Workflow architecture diagram");
  trigger.props.onClick();

  const openNodes = renderOverlay(props);
  const preview = openNodes.find((node) => node.type === ImagePreview);
  expect(preview).toBeTruthy();
  expect(preview.props.src).toBe(props.src);
  expect(preview.props.alt).toBe(props.alt);
  expect(preview.props.caption).toBe(props.caption);

  state.values = [0, null, { width: 1200, height: 800 }, { width: 600, height: 400 }, null, false, false];
  state.index = 0;
  const dialogNodes = walk(ImagePreview({ ...props, onClose: preview.props.onClose }));
  const mediaPreview = dialogNodes.find((node) => node.type === "media-preview");
  expect(mediaPreview.props.title).toBe("Workflow architecture diagram");
  expect(mediaPreview.props.description).toBe("171 nodes across 6 families");
  const img = dialogNodes.find((node) => node.type === "img");
  expect(img.props.src).toBe(props.src);
  expect(img.props.alt).toBe(props.alt);

  state.values = [0, null, { width: 1200, height: 800 }, { width: 600, height: 400 }, null, false, false];
  state.index = 0;
  const noCaptionDialog = walk(
    ImagePreview({ src: props.src, alt: props.alt, caption: null, onClose: preview.props.onClose }),
  ).find((node) => node.type === "media-preview");
  expect(noCaptionDialog.props.description).toBeUndefined();

  const galleryItems = [
    { src: "https://res.cloudinary.com/demo/image/upload/cover.jpg", alt: "Cover photo", caption: null },
    { src: "https://res.cloudinary.com/demo/image/upload/diagram.jpg", alt: "Architecture diagram", caption: "Flow" },
  ];
  state.values = [0, null, { width: 1200, height: 800 }, { width: 600, height: 400 }, null, false, false];
  state.index = 0;
  const multiNodes = walk(
    ImagePreview({ ...galleryItems[0], items: galleryItems, initialIndex: 0, onClose: preview.props.onClose }),
  );
  const thumbButtons = multiNodes.filter(
    (node) =>
      node.type === "button" &&
      typeof node.props["aria-label"] === "string" &&
      node.props["aria-label"].startsWith("Preview image"),
  );
  expect(thumbButtons).toHaveLength(2);
  thumbButtons[1].props.onClick();
  state.index = 0;
  const afterSelect = walk(
    ImagePreview({ ...galleryItems[0], items: galleryItems, initialIndex: 0, onClose: preview.props.onClose }),
  );
  const activePreview = afterSelect.find((node) => node.type === "media-preview");
  expect(activePreview.props.title).toBe("Architecture diagram");
  expect(activePreview.props.description).toBe("2 of 2 · Flow");

  state.values = [{ items: [props], index: 0 }];
  preview.props.onClose();
  expect(renderOverlay(props).some((node) => node.type === ImagePreview)).toBe(false);
});
