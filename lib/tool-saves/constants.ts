import type { ToolSaveReportReason, ToolSaveVisibility } from "@/db/schema";

export const ANON_SAVE_LIMIT = 5;
export const SIGNED_IN_SAVE_LIMIT = 10;
export const MAX_SAVE_PAYLOAD_BYTES = 256 * 1024; // 256 KiB

export const MAX_TITLE_LENGTH = 100;
export const MAX_DESCRIPTION_LENGTH = 500;
export const MAX_TAGS = 5;
export const MAX_TAG_LENGTH = 32;
export const MAX_REPORT_NOTE_LENGTH = 300;

export const ANON_TTL_DAYS = 30;
export const ANON_TTL_SECONDS = ANON_TTL_DAYS * 24 * 60 * 60;
export const ANON_TTL_MS = ANON_TTL_SECONDS * 1000;
export const TOUCH_THROTTLE_MS = 24 * 60 * 60 * 1000;
export const SOFT_DELETE_RETENTION_DAYS = 7;

export const CREATE_BURST_LIMIT = 5;
export const CREATE_BURST_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const CREATE_DAILY_LIMIT = 20;
export const CREATE_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours

export const REPORT_RATE_LIMIT = 10;
export const REPORT_RATE_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const AUTO_FLAG_REPORT_THRESHOLD = 3;

export const SAVE_COOKIE_NAME = "canopy_save_session";
export const SAVE_SLUG_LENGTH = 10;
export const SAVE_SLUG_PATTERN = /^[0-9A-Za-z]{10}$/;
export const ANON_TOKEN_PATTERN = /^[a-f0-9]{64}$/;
export const ANON_HASH_PREFIX = "anon_v1_";
export const TAG_PATTERN = /^[a-z0-9][a-z0-9._+-]{0,31}$/;

export const TOOL_SAVE_VISIBILITIES: readonly ToolSaveVisibility[] = ["public", "unlisted", "private"];
export const TOOL_SAVE_REPORT_REASONS: readonly ToolSaveReportReason[] = [
  "spam",
  "phishing",
  "malware",
  "illegal",
  "other",
];
