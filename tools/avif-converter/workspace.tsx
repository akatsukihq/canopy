"use client";

import { FileProcessorWorkspace } from "@/components/FileProcessorWorkspace";
import type { WorkspaceProps } from "@/components/ToolWorkspace";

/**
 * Bidirectional AVIF converter uses FileProcessorWorkspace directly so its own
 * `targetFormat` (AVIF / PNG / JPEG / WebP), `quality`, and `speed` settings
 * drive conversion without the fixed JPG/PNG/WebP sibling switcher.
 */
export default function AvifConverterWorkspace(props: WorkspaceProps) {
  return <FileProcessorWorkspace {...props} />;
}
