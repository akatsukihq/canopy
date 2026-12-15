export interface SilenceDetectOptions {
  /** RMS silence threshold in dBFS, typically between -50 and -20 dB. */
  readonly thresholdDb: number;
  /** Minimum contiguous quiet duration in milliseconds (200 to 2000 ms). */
  readonly minSilenceMs: number;
  /** Breath / room-tone padding kept at each edge of a speech boundary (50 to 300 ms). */
  readonly paddingMs: number;
  /** Analysis frame window in milliseconds (default 20 ms). */
  readonly windowMs?: number;
}

export interface DetectedSilence {
  readonly start: number;
  readonly end: number;
  readonly durationSec: number;
  readonly rmsDb: number;
}

export interface SamplePodcastWav {
  readonly bytes: Uint8Array;
  readonly durationSec: number;
  readonly sampleRate: number;
  readonly filename: string;
}

const MIN_RESULT_CUT_SEC = 0.05;
const FLOOR_LINEAR = 1e-10;

export function linearToDb(amplitude: number): number {
  return 20 * Math.log10(Math.max(Math.abs(amplitude), FLOOR_LINEAR));
}

/**
 * Averages one or more channel buffers into a single mono Float32Array.
 */
export function mixDownToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0];
  const length = channels[0].length;
  const mono = new Float32Array(length);
  const scale = 1 / channels.length;
  for (let ch = 0; ch < channels.length; ch += 1) {
    const buf = channels[ch];
    const limit = Math.min(length, buf.length);
    for (let i = 0; i < limit; i += 1) {
      mono[i] += buf[i] * scale;
    }
  }
  return mono;
}

/**
 * Downsamples PCM audio into `bucketCount` peak amplitude bars in `[0, 1]`
 * for crisp high-DPI canvas rendering even on long podcast recordings.
 */
export function extractPeakBuckets(samples: Float32Array, bucketCount: number): Float32Array {
  const safeCount = Math.max(1, Math.floor(bucketCount));
  const peaks = new Float32Array(safeCount);
  if (samples.length === 0) return peaks;

  const samplesPerBucket = samples.length / safeCount;
  let globalMax = 0;

  for (let b = 0; b < safeCount; b += 1) {
    const start = Math.floor(b * samplesPerBucket);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((b + 1) * samplesPerBucket)));
    // Stride large buckets on 30-min+ files so extraction stays near-instant.
    const stride = Math.max(1, Math.floor((end - start) / 256));
    let bucketPeak = 0;
    for (let i = start; i < end; i += stride) {
      const amp = Math.abs(samples[i]);
      if (amp > bucketPeak) bucketPeak = amp;
    }
    peaks[b] = bucketPeak;
    if (bucketPeak > globalMax) globalMax = bucketPeak;
  }

  if (globalMax > 0.001) {
    const norm = 1 / globalMax;
    for (let b = 0; b < safeCount; b += 1) {
      peaks[b] = Math.min(1, peaks[b] * norm);
    }
  }

  return peaks;
}

/**
 * Pure-JS RMS dBFS silence detector over mono PCM samples.
 *
 * Slides a fixed analysis window (default 20 ms), marks contiguous runs below
 * `thresholdDb` lasting at least `minSilenceMs`, then trims inward by
 * `paddingMs` around speech boundaries so natural breath and room tone remain.
 */
export function detectSilencesFromPcm(
  samples: Float32Array,
  sampleRate: number,
  options: SilenceDetectOptions,
): DetectedSilence[] {
  if (samples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return [];
  }

  const thresholdDb = Math.max(-60, Math.min(-5, options.thresholdDb));
  const minSilenceSec = Math.max(0.1, options.minSilenceMs / 1000);
  const paddingSec = Math.max(0, options.paddingMs / 1000);
  const windowMs = Math.max(5, Math.min(100, options.windowMs ?? 20));
  const windowSize = Math.max(1, Math.round((sampleRate * windowMs) / 1000));
  const totalDurationSec = samples.length / sampleRate;

  const frameCount = Math.ceil(samples.length / windowSize);
  const frameRmsDb = new Float32Array(frameCount);

  for (let frame = 0; frame < frameCount; frame += 1) {
    const start = frame * windowSize;
    const end = Math.min(samples.length, start + windowSize);
    let sumSq = 0;
    for (let i = start; i < end; i += 1) {
      const s = samples[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    frameRmsDb[frame] = linearToDb(rms);
  }

  const detected: DetectedSilence[] = [];
  let runStartFrame = -1;

  const flushRun = (endFrameExclusive: number) => {
    if (runStartFrame < 0) return;
    const rawStartSec = (runStartFrame * windowSize) / sampleRate;
    const rawEndSec = Math.min(totalDurationSec, (endFrameExclusive * windowSize) / sampleRate);
    const rawDuration = rawEndSec - rawStartSec;

    if (rawDuration >= minSilenceSec) {
      const atTrackStart = runStartFrame === 0;
      const atTrackEnd = endFrameExclusive >= frameCount;

      const paddedStart = atTrackStart ? rawStartSec : rawStartSec + paddingSec;
      const paddedEnd = atTrackEnd ? rawEndSec : rawEndSec - paddingSec;

      if (paddedEnd - paddedStart >= MIN_RESULT_CUT_SEC) {
        let sumDb = 0;
        const count = Math.max(1, endFrameExclusive - runStartFrame);
        for (let f = runStartFrame; f < endFrameExclusive; f += 1) {
          sumDb += frameRmsDb[f];
        }
        detected.push({
          start: Math.round(paddedStart * 1000) / 1000,
          end: Math.round(paddedEnd * 1000) / 1000,
          durationSec: Math.round((paddedEnd - paddedStart) * 1000) / 1000,
          rmsDb: Math.round((sumDb / count) * 10) / 10,
        });
      }
    }

    runStartFrame = -1;
  };

  for (let frame = 0; frame < frameCount; frame += 1) {
    if (frameRmsDb[frame] < thresholdDb) {
      if (runStartFrame < 0) runStartFrame = frame;
    } else {
      flushRun(frame);
    }
  }
  flushRun(frameCount);

  return detected;
}

/**
 * Encodes mono Float32 PCM samples (`-1..1`) into a standard 16-bit PCM RIFF/WAVE file.
 */
export function encodeMonoWavPcm16(samples: Float32Array, sampleRate: number): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

/**
 * Synthesizes a 12-second podcast-like WAV test clip client-side:
 * four warm speech-band harmonic phrases separated by three clear dead-air pauses
 * (plus a tiny trailing silence) so users can test waveform cutting and auto
 * silence detection immediately without uploading a file.
 */
export function synthesizeSamplePodcastWav(options?: {
  readonly durationSec?: number;
  readonly sampleRate?: number;
}): SamplePodcastWav {
  const durationSec = options?.durationSec ?? 12;
  const sampleRate = options?.sampleRate ?? 22050;
  const totalSamples = Math.round(durationSec * sampleRate);
  const samples = new Float32Array(totalSamples);

  // Speech segments scaled proportionally to durationSec (default 12s):
  // Burst 1: 0.30s – 2.20s  (then 1.25s silence)
  // Burst 2: 3.45s – 5.55s  (then 1.45s silence)
  // Burst 3: 7.00s – 8.95s  (then 1.20s silence)
  // Burst 4: 10.15s – 11.70s
  const scale = durationSec / 12;
  const bursts = [
    { start: 0.3 * scale, end: 2.2 * scale, baseHz: 145, syllRate: 4.3, gain: 0.56 },
    { start: 3.45 * scale, end: 5.55 * scale, baseHz: 162, syllRate: 3.9, gain: 0.62 },
    { start: 7.0 * scale, end: 8.95 * scale, baseHz: 138, syllRate: 4.6, gain: 0.52 },
    { start: 10.15 * scale, end: 11.7 * scale, baseHz: 154, syllRate: 3.7, gain: 0.6 },
  ];

  // Deterministic pseudo-noise generator for subtle -62 dB room floor.
  let seed = 0x12345678;
  const nextNoise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / sampleRate;
    let value = nextNoise() * 0.0007; // ~ -63 dB room tone

    for (const burst of bursts) {
      if (t >= burst.start && t <= burst.end) {
        const localT = t - burst.start;
        const span = burst.end - burst.start;

        // Smooth fade-in/out on phrase edges to prevent clicks.
        const edgeIn = Math.min(1, localT / 0.045);
        const edgeOut = Math.min(1, (span - localT) / 0.055);
        const phraseEnv = edgeIn * edgeOut;

        // Natural syllable cadence modulation (keeps RMS cleanly above -20 dB inside phrases).
        const syllMod = 0.52 + 0.48 * Math.pow(Math.abs(Math.sin(Math.PI * burst.syllRate * localT + 0.3)), 0.65);

        // Gentle pitch intonation curve.
        const f0 = burst.baseHz * (1 + 0.09 * Math.sin(2 * Math.PI * 0.85 * localT) - 0.05 * (localT / span));

        // Warm voice-like harmonic formant blend (120 Hz – 1.4 kHz).
        const h1 = Math.sin(2 * Math.PI * f0 * t);
        const h2 = 0.55 * Math.sin(2 * Math.PI * f0 * 2 * t + 0.4);
        const h3 = 0.34 * Math.sin(2 * Math.PI * f0 * 3 * t + 1.1);
        const h4 = 0.18 * Math.sin(2 * Math.PI * f0 * 4 * t + 0.7);
        const h5 = 0.09 * Math.sin(2 * Math.PI * f0 * 5 * t + 1.9);
        const breath = 0.03 * nextNoise();

        value += ((h1 + h2 + h3 + h4 + h5) * 0.46 + breath) * phraseEnv * syllMod * burst.gain;
        break;
      }
    }

    samples[i] = Math.max(-0.95, Math.min(0.95, value));
  }

  return {
    bytes: encodeMonoWavPcm16(samples, sampleRate),
    durationSec,
    sampleRate,
    filename: "sample-podcast-clip.wav",
  };
}
