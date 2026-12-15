import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";

import { parseToolSpec } from "../lib/tool-framework/specSchema.ts";
import { buildOverlayFilterGraph, groupCueOverlayWindows } from "../tools/subtitle-editor/burnIn.ts";
import { run } from "../tools/subtitle-editor/run.ts";
import {
  SAMPLE_SRT,
  analyzeCueQa,
  autoWrapCueText,
  findActiveCue,
  findNextCueSlot,
  fixOverlaps,
  formatSrtTimestamp,
  formatVttTimestamp,
  mergeCueWithNext,
  parseSrt,
  parseSubtitleTimestamp,
  parseSubtitles,
  parseVtt,
  serializeSrt,
  serializeTranscript,
  serializeVtt,
  shiftCues,
  splitCueAt,
  summarizeQa,
  twoPointResync,
} from "../tools/subtitle-editor/subtitles.ts";

describe("subtitle timestamp parsing & formatting", () => {
  test("parses HH:MM:SS,mmm, HH:MM:SS.mmm, MM:SS.mmm, and short decimals", () => {
    expect(parseSubtitleTimestamp("00:00:01,250")).toBe(1250);
    expect(parseSubtitleTimestamp("01:02:03.045")).toBe(3_723_045);
    expect(parseSubtitleTimestamp("02:15.5")).toBe(135_500);
    expect(parseSubtitleTimestamp("00:09,25")).toBe(9250);
    expect(parseSubtitleTimestamp("00:10")).toBe(10_000);
    expect(parseSubtitleTimestamp("01:65:00,000")).toBeNull();
    expect(parseSubtitleTimestamp("invalid")).toBeNull();
  });

  test("formats SRT and WebVTT timestamps cleanly and clamps negatives", () => {
    expect(formatSrtTimestamp(3_723_045)).toBe("01:02:03,045");
    expect(formatVttTimestamp(3_723_045)).toBe("01:02:03.045");
    expect(formatSrtTimestamp(-500)).toBe("00:00:00,000");
  });
});

describe("SRT and WebVTT parsing & round-trip serialization", () => {
  test("parses SRT with UTF-8 BOM, CRLF line endings, dot/comma decimals, and multi-line cues", () => {
    const raw =
      "\uFEFF1\r\n00:00:00,500 --> 00:00:03,200 X1:0\r\nHello world\r\nSecond line\r\n\r\n2\r\n00:00:04.000 --> 00:00:06.750\r\nDot decimal works too\r\n";
    const parsed = parseSrt(raw);
    expect(parsed.format).toBe("srt");
    expect(parsed.warnings).toEqual([]);
    expect(parsed.cues).toHaveLength(2);
    expect(parsed.cues[0]).toMatchObject({
      startMs: 500,
      endMs: 3200,
      text: "Hello world\nSecond line",
    });
    expect(parsed.cues[1]).toMatchObject({
      startMs: 4000,
      endMs: 6750,
      text: "Dot decimal works too",
    });

    const roundTrip = parseSrt(serializeSrt(parsed.cues));
    expect(roundTrip.cues.map(({ startMs, endMs, text }) => ({ startMs, endMs, text }))).toEqual(
      parsed.cues.map(({ startMs, endMs, text }) => ({ startMs, endMs, text })),
    );
  });

  test("parses WebVTT with header metadata, NOTE/STYLE blocks, cue IDs, and MM:SS.mmm timestamps", () => {
    const raw = [
      "\uFEFFWEBVTT - Demo Track",
      "Kind: captions",
      "",
      "NOTE This comment should be ignored",
      "across multiple lines",
      "",
      "STYLE",
      "::cue { color: white; }",
      "",
      "intro-1",
      "00:01.250 --> 00:04.500 align:center",
      "Welcome aboard!",
      "",
      "00:00:05.000 --> 00:00:08.125",
      "Line one",
      "Line two",
    ].join("\r\n");

    const parsed = parseSubtitles(raw, "captions.vtt");
    expect(parsed.format).toBe("vtt");
    expect(parsed.warnings).toEqual([]);
    expect(parsed.cues).toHaveLength(2);
    expect(parsed.cues[0]).toMatchObject({
      identifier: "intro-1",
      startMs: 1250,
      endMs: 4500,
      text: "Welcome aboard!",
    });
    expect(parsed.cues[1]).toMatchObject({
      startMs: 5000,
      endMs: 8125,
      text: "Line one\nLine two",
    });

    const vttOut = serializeVtt(parsed.cues);
    expect(vttOut.startsWith("WEBVTT\n\n")).toBe(true);
    const reParsed = parseVtt(vttOut);
    expect(reParsed.cues).toEqual(parsed.cues);
  });

  test("exports clean plain-text transcripts with optional timestamps", () => {
    const { cues } = parseSrt(SAMPLE_SRT);
    const plain = serializeTranscript(cues);
    expect(plain).toContain("Welcome to Subtitle & Caption Studio. Everything runs locally in your browser.");
    expect(plain).not.toContain("-->");

    const stamped = serializeTranscript(cues, { includeTimestamps: true });
    expect(stamped).toContain("[00:00.500] Welcome to Subtitle & Caption Studio.");
  });
});

describe("QA validator (CPS, line length, line count, duration, overlaps)", () => {
  test("flags high CPS, long line, >2 lines, short/long duration, and overlaps", () => {
    const prev = { id: "c1", startMs: 0, endMs: 2500, text: "Previous line" };
    const fastLong = {
      id: "c2",
      startMs: 2000, // overlaps prev
      endMs: 2400, // 0.4s (< 0.5s) and super high CPS
      text: "This single subtitle line is definitely longer than forty two characters!\nLine two\nLine three",
    };
    const next = { id: "c3", startMs: 2300, endMs: 11_000, text: "Stays on screen over seven seconds" };

    const report = analyzeCueQa(fastLong, prev, next);
    expect(report.durationMs).toBe(400);
    expect(report.lineCount).toBe(3);
    expect(report.maxLineLength).toBeGreaterThan(42);
    expect(report.cps).toBeGreaterThan(20);
    expect(report.overlapsPrev).toBe(true);
    expect(report.overlapsNext).toBe(true);

    const codes = report.warnings.map((w) => w.code);
    expect(codes).toEqual(
      expect.arrayContaining(["high-cps", "long-line", "too-many-lines", "too-short", "overlap-prev", "overlap-next"]),
    );

    const nextReport = analyzeCueQa(next, fastLong, null);
    expect(nextReport.warnings.map((w) => w.code)).toContain("too-long");

    const summary = summarizeQa([prev, fastLong, next]);
    expect(summary.overlapCount).toBe(2);
    expect(summary.cuesWithWarnings).toBe(3);
  });
});

describe("Editing & sync operations", () => {
  test("shiftCues shifts timestamps positively and clamps negatively at 0", () => {
    const cues = [
      { id: "a", startMs: 500, endMs: 2000, text: "First" },
      { id: "b", startMs: 3000, endMs: 5000, text: "Second" },
    ];
    expect(shiftCues(cues, 1250)).toEqual([
      { id: "a", startMs: 1750, endMs: 3250, text: "First" },
      { id: "b", startMs: 4250, endMs: 6250, text: "Second" },
    ]);
    expect(shiftCues(cues, -1000)).toEqual([
      { id: "a", startMs: 0, endMs: 1000, text: "First" },
      { id: "b", startMs: 2000, endMs: 4000, text: "Second" },
    ]);
  });

  test("twoPointResync linearly stretches and shifts cues for FPS drift", () => {
    const cues = [
      { id: "a", startMs: 1000, endMs: 2000, text: "Start" },
      { id: "b", startMs: 6000, endMs: 7000, text: "Middle" },
      { id: "c", startMs: 11_000, endMs: 12_000, text: "End" },
    ];
    // Map first cue 1000 -> 2000, last cue 11000 -> 22000 (2x speed stretch + shift)
    const resynced = twoPointResync(cues, 2000, 22_000);
    expect(resynced[0]).toMatchObject({ startMs: 2000, endMs: 4000 });
    expect(resynced[1]).toMatchObject({ startMs: 12_000, endMs: 14_000 });
    expect(resynced[2]).toMatchObject({ startMs: 22_000, endMs: 24_000 });
  });

  test("fixOverlaps enforces minGapMs across overlapping and simultaneous cues", () => {
    const cues = [
      { id: "a", startMs: 0, endMs: 3000, text: "A" },
      { id: "b", startMs: 2500, endMs: 5000, text: "B" },
      { id: "c", startMs: 2500, endMs: 4000, text: "C" },
    ];
    const fixed = fixOverlaps(cues, 50);
    for (let i = 0; i < fixed.length - 1; i += 1) {
      expect(fixed[i].endMs).toBeLessThanOrEqual(fixed[i + 1].startMs);
      expect(fixed[i + 1].startMs - fixed[i].endMs).toBeGreaterThanOrEqual(50);
    }
  });

  test("splitCueAt divides text proportionally near word boundaries and mergeCueWithNext combines cleanly", () => {
    const cues = [{ id: "c1", startMs: 1000, endMs: 5000, text: "One two three four five six" }];
    const split = splitCueAt(cues, "c1", 3000);
    expect(split).toHaveLength(2);
    expect(split[0].startMs).toBe(1000);
    expect(split[0].endMs).toBe(3000);
    expect(split[1].startMs).toBe(3000);
    expect(split[1].endMs).toBe(5000);
    expect(`${split[0].text} ${split[1].text}`).toBe("One two three four five six");

    // Out-of-bounds split is a safe no-op
    expect(splitCueAt(cues, "c1", 500)).toHaveLength(1);

    const merged = mergeCueWithNext(split, split[0].id);
    expect(merged).toHaveLength(1);
    expect(merged[0].startMs).toBe(1000);
    expect(merged[0].endMs).toBe(5000);
    expect(merged[0].text).toBe(`${split[0].text}\n${split[1].text}`);
  });

  test("autoWrapCueText balances lines within 42 chars and findActiveCue locates cue at playhead", () => {
    const wrapped = autoWrapCueText("Drop any MP4, WebM, or MOV video alongside an SRT or WebVTT track.", 42);
    const lines = wrapped.split("\n");
    expect(lines.length).toBe(2);
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(42);
    }

    const { cues } = parseSrt(SAMPLE_SRT);
    expect(findActiveCue(cues, 499)).toBeNull();
    expect(findActiveCue(cues, 500)?.id).toBe(cues[0].id);
    expect(findActiveCue(cues, 3400)).toBeNull();
    expect(findActiveCue(cues, 3600)?.id).toBe(cues[1].id);
  });

  test("findNextCueSlot schedules non-overlapping slots across empty, repeated, colliding, and gapped timelines", () => {
    // Empty list starts cleanly at anchor
    expect(findNextCueSlot([], { anchorMs: 0 })).toEqual({ startMs: 0, endMs: 2500 });
    expect(findNextCueSlot([], { anchorMs: 1200, maxDurationMs: 3000 })).toEqual({ startMs: 1200, endMs: 3000 });

    // Repeated additions anchored at 0 never overlap
    const sequential = [];
    for (let i = 0; i < 3; i += 1) {
      const slot = findNextCueSlot(sequential, { anchorMs: 0 });
      sequential.push({ id: `s${i}`, startMs: slot.startMs, endMs: slot.endMs, text: `Cue ${i + 1}` });
    }
    expect(sequential.map(({ startMs, endMs }) => [startMs, endMs])).toEqual([
      [0, 2500],
      [2600, 5100],
      [5200, 7700],
    ]);
    expect(summarizeQa(sequential).overlapCount).toBe(0);

    // Playhead inside an existing cue advances cleanly past it with gapMs
    const gapped = [
      { id: "c1", startMs: 1000, endMs: 3000, text: "One" },
      { id: "c2", startMs: 7000, endMs: 9000, text: "Two" },
    ];
    expect(findNextCueSlot(gapped, { anchorMs: 1800 })).toEqual({ startMs: 3100, endMs: 5600 });

    // Fits directly into an open gap when anchor is free
    expect(findNextCueSlot(gapped, { anchorMs: 3500 })).toEqual({ startMs: 3500, endMs: 6000 });

    // Clamps before the next cue without overlapping when remaining gap is shorter than defaultDurationMs
    expect(findNextCueSlot(gapped, { anchorMs: 5500 })).toEqual({ startMs: 5500, endMs: 6900 });

    // Skips a gap that is too narrow for minDurationMs + gapMs
    expect(findNextCueSlot(gapped, { anchorMs: 6800 })).toEqual({ startMs: 9100, endMs: 11_600 });
  });
});

describe("FFmpeg burn-in overlay filter graph generation", () => {
  test("groups repeated cue text into combined between() windows and builds valid overlay chain", () => {
    const cues = [
      { id: "1", startMs: 500, endMs: 2000, text: "Subscribe!" },
      { id: "2", startMs: 3000, endMs: 5500, text: "Main point" },
      { id: "3", startMs: 8000, endMs: 9500, text: "Subscribe!" },
    ];
    const entries = groupCueOverlayWindows(cues);
    expect(entries).toHaveLength(2);
    expect(entries[0].windows).toEqual([
      { startSec: 0.5, endSec: 2 },
      { startSec: 8, endSec: 9.5 },
    ]);

    const { filterComplex, outputLabel } = buildOverlayFilterGraph(entries);
    expect(outputLabel).toBe("[v2]");
    expect(filterComplex).toContain(
      "[0:v][1:v]overlay=0:0:eof_action=pass:enable='between(t,0.500,2.000)+between(t,8.000,9.500)'[v1]",
    );
    expect(filterComplex).toContain("[v1][2:v]overlay=0:0:eof_action=pass:enable='between(t,3.000,5.500)'[v2]");
  });
});

describe("run.ts text exports & migration spec validation", () => {
  function makeContext(overrides = {}) {
    const written = [];
    const ctx = {
      input: { text: SAMPLE_SRT, files: [] },
      settings: { exportMode: "srt" },
      signal: new AbortController().signal,
      progress: () => {},
      writeArtifact: async (artifact) => {
        const stored = {
          id: `art_${written.length + 1}`,
          name: artifact.name,
          mime: artifact.mime,
          size: artifact.source instanceof Uint8Array ? artifact.source.byteLength : 0,
          bytes: artifact.source,
        };
        written.push(stored);
        return stored;
      },
      ...overrides,
    };
    return { ctx, written };
  }

  test("exports SRT, VTT, and TXT artifacts with typed stats", async () => {
    for (const mode of ["srt", "vtt", "txt"]) {
      const { ctx, written } = makeContext({ settings: { exportMode: mode } });
      const result = await run(ctx);
      expect(result.render).toBe("files");
      expect(result.files).toHaveLength(1);
      expect(written[0].name.endsWith(`.${mode}`)).toBe(true);
      const text = new TextDecoder().decode(written[0].bytes);
      if (mode === "vtt") expect(text.startsWith("WEBVTT\n\n")).toBe(true);
      if (mode === "srt") expect(text).toContain("00:00:00,500 --> 00:00:03,400");
      if (mode === "txt") expect(text).not.toContain("-->");
      expect(result.stats?.find((s) => s.label === "Cues")?.value).toBe("6");
    }
  });

  test("throws clear ToolError when no cues or no video for MP4 export", async () => {
    const empty = makeContext({ input: { text: "", files: [] } });
    await expect(run(empty.ctx)).rejects.toMatchObject({ code: "no-cues" });

    const missingVideo = makeContext({ settings: { exportMode: "soft-mp4" } });
    await expect(run(missingVideo.ctx)).rejects.toMatchObject({ code: "no-video" });
  });

  test("migration JSON spec passes strict parseToolSpec validation", async () => {
    const raw = await readFile(
      new URL("../tools/subtitle-editor/migrations/20261214_01_create_subtitle_editor.json", import.meta.url),
      "utf8",
    );
    const migration = JSON.parse(raw);
    expect(migration.tool_id).toBe("media.subtitle-editor");
    const parsed = parseToolSpec(migration.operations[0].data.spec);
    expect(parsed.ok, parsed.ok ? "" : parsed.issues.join("; ")).toBe(true);
  });
});
