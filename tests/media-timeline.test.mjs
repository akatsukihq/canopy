import { expect, test } from "vitest";
import {
  computeRangeSettingsPatch,
  computeRulerTicks,
  detectTimelineRangeMode,
  formatSettingTimestamp,
  formatTimecode,
  readTimelineRange,
  resolveMediaKind,
  slideTimelineRange,
} from "../lib/tool-framework/media/timeline.ts";
import { parseTimelineTimestamp } from "../utils/mediaTimestamp.ts";

test("resolveMediaKind detects video, audio, and image from MIME and filename", () => {
  expect(resolveMediaKind({ type: "video/quicktime", name: "Screen Recording.mov" })).toBe("video");
  expect(resolveMediaKind({ mime: "audio/mpeg", name: "track.mp3" })).toBe("audio");
  expect(resolveMediaKind({ mime: "image/gif", name: "clip.gif" })).toBe("image");
  expect(resolveMediaKind({ type: "", name: "voice.flac" })).toBe("audio");
  expect(resolveMediaKind({ type: "", name: "demo.webm" })).toBe("video");
});

test("detectTimelineRangeMode distinguishes start-end, start-duration, and scrub-only tools", () => {
  expect(
    detectTimelineRangeMode({
      fields: {
        startTime: { kind: "text", label: "Start", default: "00:00" },
        endTime: { kind: "text", label: "End", default: "00:10" },
      },
    }),
  ).toEqual({ kind: "start-end", minSpan: 0.2 });

  expect(
    detectTimelineRangeMode({
      fields: {
        startTime: { kind: "text", label: "Start", default: "0" },
        duration: { kind: "number", label: "Duration", default: 5, min: 1, max: 30, step: 1 },
      },
    }),
  ).toEqual({ kind: "start-duration", minDuration: 1, maxDuration: 30, step: 1 });

  expect(
    detectTimelineRangeMode({
      fields: {
        quality: { kind: "select", label: "Quality", default: "balanced", choices: [] },
      },
    }),
  ).toEqual({ kind: "none" });
});

test("timestamp parsing and formatting round-trip cleanly", () => {
  expect(parseTimelineTimestamp("5")).toBe(5);
  expect(parseTimelineTimestamp("00:10.5")).toBe(10.5);
  expect(parseTimelineTimestamp("01:02:15")).toBe(3735);
  expect(parseTimelineTimestamp("bad")).toBeNull();
  expect(parseTimelineTimestamp("00:75")).toBeNull();

  expect(formatTimecode(4.24)).toBe("00:04.2");
  expect(formatTimecode(30, { showDecimal: false })).toBe("00:30");
  expect(formatSettingTimestamp(5)).toBe("00:05");
  expect(formatSettingTimestamp(5.5)).toBe("00:05.5");
  expect(formatSettingTimestamp(3735)).toBe("01:02:15");
});

test("readTimelineRange and computeRangeSettingsPatch keep start-end clips valid", () => {
  const mode = { kind: "start-end", minSpan: 0.2 };
  expect(readTimelineRange(mode, { startTime: "00:02", endTime: "00:10" }, 30)).toEqual({ start: 2, end: 10 });
  expect(readTimelineRange(mode, { startTime: "00:00", endTime: "00:40" }, 12)).toEqual({ start: 0, end: 12 });

  // Dragging start past end clamps to end - minSpan
  expect(computeRangeSettingsPatch(mode, 11, 10, 30, "start")).toEqual({
    startTime: "00:09.8",
    endTime: "00:10",
  });

  // Dragging end below start clamps to start + minSpan
  expect(computeRangeSettingsPatch(mode, 5, 4, 30, "end")).toEqual({
    startTime: "00:05",
    endTime: "00:05.2",
  });
});

test("start-duration range mode enforces video-to-gif bounds and step snapping", () => {
  const mode = { kind: "start-duration", minDuration: 1, maxDuration: 30, step: 1 };
  expect(readTimelineRange(mode, { startTime: "00:05", duration: 6 }, 40)).toEqual({ start: 5, end: 11 });

  // Dragging end handle 35s past start clamps to maxDuration 30
  expect(computeRangeSettingsPatch(mode, 2, 37, 60, "end")).toEqual({
    startTime: "00:02",
    duration: 30,
  });

  // Dragging start handle snaps duration to whole seconds within bounds
  expect(computeRangeSettingsPatch(mode, 4.4, 10, 60, "start")).toEqual({
    startTime: "00:04",
    duration: 6,
  });
});

test("slideTimelineRange moves the window without altering clip length", () => {
  expect(slideTimelineRange({ start: 5, end: 15 }, 4, 30)).toEqual({ start: 9, end: 19 });
  expect(slideTimelineRange({ start: 5, end: 15 }, -10, 30)).toEqual({ start: 0, end: 10 });
  expect(slideTimelineRange({ start: 5, end: 15 }, 25, 30)).toEqual({ start: 20, end: 30 });
});

test("computeRulerTicks generates evenly spaced readable intervals", () => {
  expect(computeRulerTicks(0)).toEqual([]);
  expect(computeRulerTicks(30, 8)).toEqual([0, 5, 10, 15, 20, 25, 30]);
  expect(computeRulerTicks(6, 8)).toEqual([0, 1, 2, 3, 4, 5, 6]);
});
