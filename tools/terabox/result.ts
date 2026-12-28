import {
  isSafeUpstreamUrl,
  type TeraBoxFileItem,
  type TeraBoxResolveResponse,
} from "../../lib/downloaders/terabox/contracts.ts";
import type { ToolNoneRender, ToolResult } from "../../lib/tool-framework/result.ts";

/** The resolved share rides on a `none` render: the workspace, not a shared renderer, presents it. */
export type TeraBoxResult = ToolNoneRender & { readonly teraBox: TeraBoxResolveResponse };

const MEDIA_PATH = "/api/downloads/terabox/media/";
const FILE_KINDS = new Set(["video", "audio", "image", "pdf", "other"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Only this site's signed media proxy may end up in a player `src` or download link. */
function mediaUrl(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.startsWith(MEDIA_PATH));
}

/** Thumbnails load straight from TeraBox's CDN, so only an HTTPS TeraBox host may reach an `<img>` or `poster`. */
function thumbnailUrl(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && isSafeUpstreamUrl(value));
}

function isFile(value: unknown): value is TeraBoxFileItem {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.sizeBytes === "number" &&
    typeof value.extension === "string" &&
    typeof value.playableInline === "boolean" &&
    FILE_KINDS.has(value.kind as string) &&
    thumbnailUrl(value.thumbnailUrl) &&
    mediaUrl(value.streamUrl) &&
    mediaUrl(value.downloadUrl) &&
    mediaUrl(value.hlsUrl)
  );
}

export function readTeraBoxShare(result: ToolResult | null): TeraBoxResolveResponse | null {
  if (!result || result.render !== "none" || !("teraBox" in result)) return null;
  const share: unknown = result.teraBox;
  if (
    !isRecord(share) ||
    typeof share.expiresAt !== "string" ||
    !Array.isArray(share.files) ||
    share.files.length === 0 ||
    !share.files.every(isFile)
  ) {
    return null;
  }
  return share as unknown as TeraBoxResolveResponse;
}
