/**
 * Parses a non-negative media timestamp in `SS`, `MM:SS`, or `HH:MM:SS` format
 * (with optional fractional seconds) into seconds. Returns `null` when invalid.
 */
export function parseMediaTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const secondsOnly = /^(\d+(?:\.\d+)?)$/.exec(trimmed);
  if (secondsOnly) {
    const value = Number(secondsOnly[1]);
    return Number.isFinite(value) && value >= 0 ? value : null;
  }

  const mmss = /^(\d+):([0-5]?\d(?:\.\d+)?)$/.exec(trimmed);
  if (mmss) {
    const minutes = Number(mmss[1]);
    const seconds = Number(mmss[2]);
    if (!Number.isFinite(minutes) || !Number.isFinite(seconds) || seconds >= 60) return null;
    return minutes * 60 + seconds;
  }

  const hhmmss = /^(\d+):([0-5]?\d):([0-5]?\d(?:\.\d+)?)$/.exec(trimmed);
  if (hhmmss) {
    const hours = Number(hhmmss[1]);
    const minutes = Number(hhmmss[2]);
    const seconds = Number(hhmmss[3]);
    if (
      !Number.isFinite(hours) ||
      !Number.isFinite(minutes) ||
      !Number.isFinite(seconds) ||
      minutes >= 60 ||
      seconds >= 60
    ) {
      return null;
    }
    return hours * 3600 + minutes * 60 + seconds;
  }

  return null;
}

export function formatSecondsArg(seconds: number): string {
  return seconds.toFixed(3).replace(/\.?0+$/, "");
}
