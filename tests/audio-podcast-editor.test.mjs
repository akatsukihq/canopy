import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";

import { parseToolSpec } from "../lib/tool-framework/specSchema.ts";
import {
  buildAtempoChain,
  buildAudioFilterGraph,
  buildFfmpegArgs,
  computeEditSummary,
  computeKeptSegments,
  getLoudnessFilter,
  normalizeCutRegions,
  parseEditPlan,
  resolvePlaybackSkip,
  serializeEditPlan,
} from "../tools/audio-podcast-editor/audioPlan.ts";
import { run } from "../tools/audio-podcast-editor/run.ts";
import {
  detectSilencesFromPcm,
  extractPeakBuckets,
  mixDownToMono,
  synthesizeSamplePodcastWav,
} from "../tools/audio-podcast-editor/silenceDetect.ts";

function makeSyntheticPcm(sampleRate, segments) {
  const totalSamples = Math.round(segments.reduce((sum, s) => sum + s.durationSec, 0) * sampleRate);
  const pcm = new Float32Array(totalSamples);
  let cursor = 0;
  for (const seg of segments) {
    const count = Math.round(seg.durationSec * sampleRate);
    const amp = seg.amplitude;
    const freq = seg.freqHz ?? 220;
    for (let i = 0; i < count && cursor < totalSamples; i += 1, cursor += 1) {
      pcm[cursor] = amp > 0 ? Math.sin((2 * Math.PI * freq * i) / sampleRate) * amp : 0;
    }
  }
  return pcm;
}

function decodePcm16FromWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dataBytes = view.getUint32(40, true);
  const sampleCount = dataBytes / 2;
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = view.getInt16(44 + i * 2, true) / 32768;
  }
  return out;
}

describe("cut region normalization, merging & kept-segment inversion", () => {
  test("clamps out-of-bounds cuts, drops tiny/inverted spans, and merges overlapping or adjacent regions", () => {
    const normalized = normalizeCutRegions(
      [
        { start: 5, end: 7 },
        { start: -1, end: 1.2 },
        { start: 1.202, end: 2.5 }, // adjacent within epsilon -> merges with [0, 1.2]
        { start: 6.2, end: 8.4 }, // overlaps [5, 7] -> merges into [5, 8.4]
        { start: 9.0, end: 9.01 }, // too short (< 0.05s) -> dropped
        { start: 9.5, end: 9.2 }, // inverted -> dropped
        { start: 11.5, end: 15 }, // clamped to duration=12
      ],
      12,
    );

    expect(normalized).toEqual([
      { start: 0, end: 2.5 },
      { start: 5, end: 8.4 },
      { start: 11.5, end: 12 },
    ]);
  });

  test("inverts merged cuts into exact kept segments across interior, edge, and full-cut cases", () => {
    expect(computeKeptSegments(10, [])).toEqual([{ start: 0, end: 10 }]);

    expect(
      computeKeptSegments(12, [
        { start: 2, end: 4 },
        { start: 7, end: 8.5 },
      ]),
    ).toEqual([
      { start: 0, end: 2 },
      { start: 4, end: 7 },
      { start: 8.5, end: 12 },
    ]);

    // Leading and trailing cuts leave only the middle segment.
    expect(
      computeKeptSegments(10, [
        { start: 0, end: 1.5 },
        { start: 8.5, end: 10 },
      ]),
    ).toEqual([{ start: 1.5, end: 8.5 }]);

    // Full-clip cut yields empty kept segments.
    expect(computeKeptSegments(10, [{ start: 0, end: 10 }])).toEqual([]);
  });

  test("computes accurate edit duration summary with speed scaling", () => {
    const summary = computeEditSummary(
      20,
      [
        { start: 2, end: 5 },
        { start: 10, end: 12 },
      ],
      1.5,
    );
    expect(summary.originalSec).toBe(20);
    expect(summary.removedSec).toBeCloseTo(5, 3);
    expect(summary.editedSec).toBeCloseTo(15, 3);
    expect(summary.finalSec).toBeCloseTo(10, 3);
    expect(summary.cutCount).toBe(2);
    expect(summary.keptSegments).toHaveLength(3);
  });

  test("resolves live playback skip positions across cut boundaries", () => {
    const cuts = [
      { start: 2, end: 4 },
      { start: 9, end: 10 },
    ];
    expect(resolvePlaybackSkip(1.2, cuts, 10)).toEqual({ skipped: false, nextTimeSec: 1.2, ended: false });
    expect(resolvePlaybackSkip(2.5, cuts, 10)).toEqual({ skipped: true, nextTimeSec: 4, ended: false });
    expect(resolvePlaybackSkip(9.1, cuts, 10)).toEqual({ skipped: true, nextTimeSec: 10, ended: true });
    expect(resolvePlaybackSkip(10, cuts, 10)).toEqual({ skipped: false, nextTimeSec: 10, ended: true });
  });

  test("round-trips serialized edit plans and safely handles invalid JSON", () => {
    const raw = serializeEditPlan({
      durationSec: 12.3456,
      cuts: [
        { start: 1.25, end: 2.75 },
        { start: 6, end: 5 }, // invalid, filtered out
      ],
    });
    expect(parseEditPlan(raw)).toEqual({
      version: 1,
      durationSec: 12.346,
      cuts: [{ start: 1.25, end: 2.75 }],
    });
    expect(parseEditPlan("{not valid json")).toEqual({ version: 1, durationSec: 0, cuts: [] });
  });
});

describe("pure-JS RMS silence detection & peak extraction", () => {
  test("detects interior silence gaps above minSilenceMs and preserves inward padding", () => {
    const sampleRate = 16000;
    // 1.5s tone -> 1.2s silence -> 1.5s tone -> 0.3s short pause -> 1.5s tone
    const pcm = makeSyntheticPcm(sampleRate, [
      { durationSec: 1.5, amplitude: 0.5 },
      { durationSec: 1.2, amplitude: 0.0005 }, // ~ -69 dB
      { durationSec: 1.5, amplitude: 0.5 },
      { durationSec: 0.3, amplitude: 0.0005 }, // shorter than 500ms minSilenceMs
      { durationSec: 1.5, amplitude: 0.5 },
    ]);

    const silences = detectSilencesFromPcm(pcm, sampleRate, {
      thresholdDb: -38,
      minSilenceMs: 500,
      paddingMs: 100,
    });

    expect(silences).toHaveLength(1);
    expect(silences[0].start).toBeCloseTo(1.6, 1);
    expect(silences[0].end).toBeCloseTo(2.6, 1);
    expect(silences[0].durationSec).toBeCloseTo(1.0, 1);
    expect(silences[0].rmsDb).toBeLessThan(-50);
  });

  test("respects thresholdDb sensitivity on quiet room-tone sections", () => {
    const sampleRate = 16000;
    // Quiet hum at ~ -31 dB (amplitude 0.04 -> RMS 0.0283 -> -31 dB)
    const pcm = makeSyntheticPcm(sampleRate, [
      { durationSec: 1.0, amplitude: 0.6 },
      { durationSec: 1.0, amplitude: 0.04 },
      { durationSec: 1.0, amplitude: 0.6 },
    ]);

    const strict = detectSilencesFromPcm(pcm, sampleRate, {
      thresholdDb: -40,
      minSilenceMs: 400,
      paddingMs: 50,
    });
    expect(strict).toHaveLength(0);

    const sensitive = detectSilencesFromPcm(pcm, sampleRate, {
      thresholdDb: -25,
      minSilenceMs: 400,
      paddingMs: 50,
    });
    expect(sensitive).toHaveLength(1);
    expect(sensitive[0].start).toBeCloseTo(1.05, 1);
    expect(sensitive[0].end).toBeCloseTo(1.95, 1);
  });

  test("mixes stereo channels to mono and extracts normalized waveform peak buckets", () => {
    const left = new Float32Array([0.8, 0.8, 0, 0]);
    const right = new Float32Array([0.4, 0.4, 0, 0]);
    const mono = mixDownToMono([left, right]);
    expect(Array.from(mono).map((v) => Number(v.toFixed(2)))).toEqual([0.6, 0.6, 0, 0]);

    const peaks = extractPeakBuckets(mono, 2);
    expect(peaks).toHaveLength(2);
    expect(peaks[0]).toBeCloseTo(1, 3);
    expect(peaks[1]).toBeCloseTo(0, 3);
  });
});

describe("synthetic 12-second sample podcast WAV generator", () => {
  test("produces a valid 16-bit PCM RIFF/WAVE file with speech bursts and detectable dead-air gaps", () => {
    const sample = synthesizeSamplePodcastWav({ durationSec: 12, sampleRate: 22050 });
    expect(sample.filename).toBe("sample-podcast-clip.wav");
    expect(sample.durationSec).toBe(12);

    // Check RIFF/WAVE header fields.
    const ascii = (start, end) => String.fromCharCode(...sample.bytes.slice(start, end));
    expect(ascii(0, 4)).toBe("RIFF");
    expect(ascii(8, 12)).toBe("WAVE");
    expect(ascii(12, 16)).toBe("fmt ");
    expect(ascii(36, 40)).toBe("data");

    const view = new DataView(sample.bytes.buffer, sample.bytes.byteOffset, sample.bytes.byteLength);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // Mono
    expect(view.getUint32(24, true)).toBe(22050);
    expect(view.getUint16(34, true)).toBe(16);
    expect(sample.bytes.byteLength).toBe(44 + 12 * 22050 * 2);

    // Feed decoded PCM directly into the silence detector -> must find the 3 interior pauses!
    const pcm = decodePcm16FromWav(sample.bytes);
    const silences = detectSilencesFromPcm(pcm, sample.sampleRate, {
      thresholdDb: -38,
      minSilenceMs: 500,
      paddingMs: 100,
    });
    expect(silences.length).toBeGreaterThanOrEqual(3);
    const totalSaved = silences.reduce((sum, s) => sum + s.durationSec, 0);
    expect(totalSaved).toBeGreaterThan(2.5);
    expect(totalSaved).toBeLessThan(6.0);
  });
});

describe("FFmpeg audio filter graph & CLI args builder", () => {
  test("omits filter_complex for clean format-only conversion", () => {
    const graph = buildAudioFilterGraph({
      durationSec: 12,
      cuts: [],
      fadeInSec: 0,
      fadeOutSec: 0,
      speed: 1,
      loudness: "off",
    });
    expect(graph.filterComplex).toBeNull();
    expect(graph.outputMap).toBe("0:a");

    const args = buildFfmpegArgs("in.wav", "out.mp3", {
      durationSec: 12,
      cuts: [],
      fadeInSec: 0,
      fadeOutSec: 0,
      speed: 1,
      loudness: "off",
      format: "mp3",
      bitrate: "192k",
    });
    expect(args).toEqual(["-i", "in.wav", "-vn", "-c:a", "libmp3lame", "-b:a", "192k", "out.mp3"]);
  });

  test("builds atrim + concat + atempo + afade + loudnorm filter graph cleanly", () => {
    const graph = buildAudioFilterGraph({
      durationSec: 12,
      cuts: [
        { start: 2, end: 4 },
        { start: 8, end: 10 },
      ],
      fadeInSec: 0.5,
      fadeOutSec: 1.0,
      speed: 1.25,
      loudness: "podcast",
    });

    // Kept segments: [0,2], [4,8], [10,12] -> edited 8s -> at 1.25x = 6.4s final
    expect(graph.keptSegments).toEqual([
      { start: 0, end: 2 },
      { start: 4, end: 8 },
      { start: 10, end: 12 },
    ]);
    expect(graph.editedDurationSec).toBeCloseTo(8, 3);
    expect(graph.finalDurationSec).toBeCloseTo(6.4, 3);

    expect(graph.filterComplex).toContain("[0:a]atrim=start=0:end=2,asetpts=PTS-STARTPTS[s0]");
    expect(graph.filterComplex).toContain("[0:a]atrim=start=4:end=8,asetpts=PTS-STARTPTS[s1]");
    expect(graph.filterComplex).toContain("[0:a]atrim=start=10:end=12,asetpts=PTS-STARTPTS[s2]");
    expect(graph.filterComplex).toContain("[s0][s1][s2]concat=n=3:v=0:a=1[spliced]");
    expect(graph.filterComplex).toContain(
      "[spliced]atempo=1.25,afade=t=in:st=0:d=0.5,afade=t=out:st=5.4:d=1,loudnorm=I=-16:TP=-1.5:LRA=11[outa]",
    );
  });

  test("clamps overlapping fade-in and fade-out proportionally on short clips", () => {
    const graph = buildAudioFilterGraph({
      durationSec: 3,
      cuts: [],
      fadeInSec: 2,
      fadeOutSec: 4,
      speed: 1,
      loudness: "off",
    });
    expect(graph.effectiveFadeInSec).toBeCloseTo(1, 2);
    expect(graph.effectiveFadeOutSec).toBeCloseTo(2, 2);
    expect(graph.filterComplex).toBe("[0:a]afade=t=in:st=0:d=1,afade=t=out:st=1:d=2[outa]");
  });

  test("chains atempo filters cleanly within FFmpeg [0.5, 2.0] bounds and maps loudness presets", () => {
    expect(buildAtempoChain(1)).toEqual([]);
    expect(buildAtempoChain(0.5)).toEqual(["atempo=0.5"]);
    expect(buildAtempoChain(1.5)).toEqual(["atempo=1.5"]);
    expect(buildAtempoChain(2)).toEqual(["atempo=2"]);
    expect(buildAtempoChain(3)).toEqual(["atempo=2", "atempo=1.5"]);
    expect(buildAtempoChain(0.25)).toEqual(["atempo=0.5", "atempo=0.5"]);

    expect(getLoudnessFilter("off")).toBeNull();
    expect(getLoudnessFilter("podcast")).toContain("I=-16");
    expect(getLoudnessFilter("streaming")).toContain("I=-14");
    expect(getLoudnessFilter("broadcast")).toContain("I=-23");
  });

  test("produces proper codec arguments for MP3, WAV, M4A, OGG, and FLAC", () => {
    const base = {
      durationSec: 10,
      cuts: [],
      fadeInSec: 0,
      fadeOutSec: 0,
      speed: 1,
      loudness: "off",
      bitrate: "256k",
    };

    expect(buildFfmpegArgs("in.wav", "out.wav", { ...base, format: "wav" })).toContain("pcm_s16le");
    expect(buildFfmpegArgs("in.wav", "out.m4a", { ...base, format: "m4a" })).toEqual(
      expect.arrayContaining(["-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart"]),
    );
    expect(buildFfmpegArgs("in.wav", "out.ogg", { ...base, format: "ogg" })).toEqual(
      expect.arrayContaining(["-c:a", "libvorbis", "-b:a", "256k"]),
    );
    expect(buildFfmpegArgs("in.wav", "out.flac", { ...base, format: "flac" })).toEqual(
      expect.arrayContaining(["-c:a", "flac"]),
    );
  });

  test("throws when all audio is marked for removal", () => {
    expect(() =>
      buildAudioFilterGraph({
        durationSec: 8,
        cuts: [{ start: 0, end: 8 }],
        fadeInSec: 0,
        fadeOutSec: 0,
        speed: 1,
        loudness: "off",
      }),
    ).toThrow(/marked for removal/i);
  });
});

describe("run.ts validation, migration spec & Canopy UI hygiene", () => {
  function makeContext(overrides = {}) {
    return {
      input: { text: "", files: [] },
      settings: {
        format: "mp3",
        bitrate: "192k",
        fadeInSec: 0,
        fadeOutSec: 0,
        speed: 1,
        loudness: "off",
      },
      signal: new AbortController().signal,
      progress: () => {},
      writeArtifact: async () => {
        throw new Error("Should not write artifact on validation error");
      },
      ...overrides,
    };
  }

  test("throws typed ToolError when no file or when entire audio is cut", async () => {
    await expect(run(makeContext())).rejects.toMatchObject({ code: "no-files" });

    const sample = synthesizeSamplePodcastWav({ durationSec: 4, sampleRate: 8000 });
    const ctx = makeContext({
      input: {
        text: serializeEditPlan({ durationSec: 4, cuts: [{ start: 0, end: 4 }] }),
        files: [
          {
            id: "f1",
            name: sample.filename,
            mime: "audio/wav",
            size: sample.bytes.byteLength,
            source: new Blob([sample.bytes], { type: "audio/wav" }),
          },
        ],
      },
    });
    await expect(run(ctx)).rejects.toMatchObject({ code: "nothing-left" });
  });

  test("migration JSON passes strict parseToolSpec and avoids exposing internal engine names", async () => {
    const raw = await readFile(
      new URL("../tools/audio-podcast-editor/migrations/20261215_01_create_audio_podcast_editor.json", import.meta.url),
      "utf8",
    );
    const migration = JSON.parse(raw);
    expect(migration.tool_id).toBe("media.audio-podcast-editor");
    const row = migration.operations[0].data;
    expect(row.slug).toBe("audio-podcast-editor");
    expect(row.name).toBe("Audio & Podcast Editor");
    expect(row.description).toBe(
      "Cut sections, remove silence, add fades, and balance loudness on a waveform timeline.",
    );

    const parsed = parseToolSpec(row.spec);
    expect(parsed.ok, parsed.ok ? "" : parsed.issues.join("; ")).toBe(true);

    // Ensure no internal engine/library names leak into user-facing migration JSON.
    expect(raw).not.toMatch(/\b(ffmpeg|wasm|webassembly|webaudio|audioContext)\b/i);
  });

  test("workspace and timeline components follow Canopy UI & FFmpeg rules", async () => {
    const workspaceSrc = await readFile(
      new URL("../tools/audio-podcast-editor/workspace.tsx", import.meta.url),
      "utf8",
    );
    const timelineSrc = await readFile(
      new URL("../tools/audio-podcast-editor/WaveformTimeline.tsx", import.meta.url),
      "utf8",
    );
    const runSrc = await readFile(new URL("../tools/audio-podcast-editor/run.ts", import.meta.url), "utf8");

    // Never import raw @ffmpeg/ffmpeg directly.
    expect(runSrc).not.toContain("@ffmpeg/ffmpeg");
    expect(runSrc).toContain("lib/tool-framework/media/ffmpeg.ts");
    expect(workspaceSrc).not.toContain("@ffmpeg/ffmpeg");

    // Never use raw <select>, native title= tooltips on interactive/HTML elements, or dark: classes in UI.
    expect(workspaceSrc).not.toMatch(/<select[\s>]/);
    expect(timelineSrc).not.toMatch(/<select[\s>]/);
    expect(workspaceSrc).not.toMatch(/<(?:button|div|span|a|input|canvas|label|li|Button)\b[^>]*\btitle=/);
    expect(timelineSrc).not.toMatch(/\btitle=/);
    expect(workspaceSrc).not.toMatch(/\bdark:/);
    expect(timelineSrc).not.toMatch(/\bdark:/);
  });
});
