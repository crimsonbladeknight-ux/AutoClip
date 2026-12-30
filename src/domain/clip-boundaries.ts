export interface TranscriptWord {
  word: string;
  startSec: number;
  endSec: number;
}

export interface CaptionChunk {
  text: string;
  startSec: number;
  endSec: number;
}

const SENTENCE_END_RE = /[.!?]["')\]]*$/;
const PAUSE_THRESHOLD_SEC = 0.35;

function fmtMmSs(sec: number): string {
  const clamped = Math.max(0, sec);
  const m = Math.floor(clamped / 60);
  const s = (clamped % 60).toFixed(1).padStart(4, '0');
  return `${String(m).padStart(2, '0')}:${s}`;
}

/**
 * Formats word-level transcript into timestamped sentence/phrase lines so LLMs
 * can pick exact sentence start/end timestamps instead of guessing blind.
 */
export function formatTimestampedTranscript(words: TranscriptWord[]): string {
  if (words.length === 0) return '';
  const lines: string[] = [];
  let buf: TranscriptWord[] = [];

  const flush = () => {
    if (buf.length === 0) return;
    const start = buf[0].startSec;
    const end = buf[buf.length - 1].endSec;
    const text = buf.map((w) => w.word).join(' ').trim();
    if (text) {
      lines.push(`[${fmtMmSs(start)} - ${fmtMmSs(end)}] ${text}`);
    }
    buf = [];
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    buf.push(w);
    const next = words[i + 1];
    const gap = next ? next.startSec - w.endSec : 0;
    const isSentenceEnd = SENTENCE_END_RE.test(w.word);
    const isLongChunk = buf.length >= 24;
    if (isSentenceEnd || gap >= PAUSE_THRESHOLD_SEC || isLongChunk) {
      flush();
    }
  }
  flush();
  return lines.join('\n');
}

/**
 * Snaps approximate clip [startMs, endMs] to the nearest natural sentence or pause
 * boundaries using word-level timestamps, preventing mid-word / mid-thought cuts.
 */
export function snapClipToSentenceBoundaries(params: {
  startMs: number;
  endMs: number;
  words: TranscriptWord[];
  minSec: number;
  maxSec: number;
}): { startMs: number; endMs: number; transcript: string } {
  const { words, minSec, maxSec } = params;
  if (words.length === 0) {
    return { startMs: params.startMs, endMs: params.endMs, transcript: '' };
  }

  const rawStartSec = params.startMs / 1000;
  const rawEndSec = params.endMs / 1000;
  const rawDurSec = rawEndSec - rawStartSec;
  if (rawDurSec < minSec || rawDurSec > maxSec) {
    return { startMs: params.startMs, endMs: params.endMs, transcript: '' };
  }
  const hasCoverage = words.some((w) => w.endSec >= rawStartSec && w.startSec <= rawEndSec);
  if (!hasCoverage) {
    return { startMs: params.startMs, endMs: params.endMs, transcript: '' };
  }

  // Identify natural sentence-start indices and sentence-end indices
  const sentenceStarts: number[] = [0];
  const sentenceEnds: number[] = [];

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = words[i + 1];
    const gap = next ? next.startSec - w.endSec : 1;
    if (SENTENCE_END_RE.test(w.word) || gap >= PAUSE_THRESHOLD_SEC) {
      sentenceEnds.push(i);
      if (next) sentenceStarts.push(i + 1);
    }
  }
  if (sentenceEnds[sentenceEnds.length - 1] !== words.length - 1) {
    sentenceEnds.push(words.length - 1);
  }

  // Pick nearest sentence start within [-4s, +4s] of rawStartSec
  let bestStartSec = rawStartSec;
  let bestStartDist = Number.POSITIVE_INFINITY;
  for (const idx of sentenceStarts) {
    const t = words[idx].startSec;
    const dist = Math.abs(t - rawStartSec);
    if (dist <= 4.0 && dist < bestStartDist) {
      bestStartDist = dist;
      bestStartSec = t;
    }
  }

  // Pick nearest sentence end within [-3s, +5s] of rawEndSec that keeps duration in [minSec, maxSec]
  let bestEndSec = rawEndSec;
  let bestEndDist = Number.POSITIVE_INFINITY;
  for (const idx of sentenceEnds) {
    const t = words[idx].endSec;
    const delta = t - rawEndSec;
    const dur = t - bestStartSec;
    if (delta >= -3.0 && delta <= 5.0 && dur >= minSec && dur <= maxSec) {
      // Slightly prefer completing the sentence (+delta) over cutting early
      const weightedDist = delta >= 0 ? delta : Math.abs(delta) * 1.25;
      if (weightedDist < bestEndDist) {
        bestEndDist = weightedDist;
        bestEndSec = t;
      }
    }
  }

  // Add subtle breath padding (150ms lead-in, 250ms tail) without violating maxSec
  let snappedStartSec = Math.max(0, bestStartSec - 0.15);
  let snappedEndSec = bestEndSec + 0.25;
  if (snappedEndSec - snappedStartSec > maxSec) {
    snappedEndSec = snappedStartSec + maxSec;
  }
  if (snappedEndSec - snappedStartSec < minSec) {
    snappedStartSec = rawStartSec;
    snappedEndSec = rawEndSec;
  }

  const startMs = Math.round(snappedStartSec * 1000);
  const endMs = Math.round(snappedEndSec * 1000);
  const clipWords = words.filter(
    (w) => w.endSec >= snappedStartSec && w.startSec <= snappedEndSec,
  );
  const transcript = clipWords.length >= 3 ? clipWords.map((w) => w.word).join(' ').trim() : '';

  return { startMs, endMs, transcript };
}

/**
 * Extracts 3-4 word synced caption chunks relative to clip start (0s .. durationSec).
 */
export function extractClipCaptionChunks(
  words: TranscriptWord[],
  startMs: number,
  endMs: number,
  maxWordsPerChunk = 4,
): CaptionChunk[] {
  const startSec = startMs / 1000;
  const endSec = endMs / 1000;
  const inRange = words.filter((w) => w.endSec >= startSec && w.startSec <= endSec);
  const chunks: CaptionChunk[] = [];
  let buf: TranscriptWord[] = [];

  const flush = () => {
    if (buf.length === 0) return;
    const cStart = Math.max(0, buf[0].startSec - startSec);
    const cEnd = Math.max(cStart + 0.2, Math.min(endSec - startSec, buf[buf.length - 1].endSec - startSec));
    const text = buf.map((w) => w.word).join(' ').trim();
    if (text) {
      chunks.push({ text, startSec: Number(cStart.toFixed(3)), endSec: Number(cEnd.toFixed(3)) });
    }
    buf = [];
  };

  for (let i = 0; i < inRange.length; i++) {
    const w = inRange[i];
    buf.push(w);
    const next = inRange[i + 1];
    const gap = next ? next.startSec - w.endSec : 0;
    if (buf.length >= maxWordsPerChunk || SENTENCE_END_RE.test(w.word) || gap >= PAUSE_THRESHOLD_SEC) {
      flush();
    }
  }
  flush();
  return chunks;
}
