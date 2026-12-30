import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractClipCaptionChunks,
  formatTimestampedTranscript,
  snapClipToSentenceBoundaries,
  type TranscriptWord,
} from './clip-boundaries.ts';

const SAMPLE_WORDS: TranscriptWord[] = [
  { word: 'Previous', startSec: 8.0, endSec: 8.4 },
  { word: 'sentence.', startSec: 8.5, endSec: 9.0 },
  { word: 'Here', startSec: 10.0, endSec: 10.3 },
  { word: 'is', startSec: 10.3, endSec: 10.5 },
  { word: 'the', startSec: 10.5, endSec: 10.7 },
  { word: 'real', startSec: 10.7, endSec: 11.0 },
  { word: 'hook.', startSec: 11.0, endSec: 11.5 },
  { word: 'And', startSec: 12.0, endSec: 12.3 },
  { word: 'this', startSec: 12.3, endSec: 12.6 },
  { word: 'is', startSec: 12.6, endSec: 12.8 },
  { word: 'the', startSec: 12.8, endSec: 13.0 },
  { word: 'full', startSec: 25.0, endSec: 25.4 },
  { word: 'punchline!', startSec: 25.5, endSec: 26.2 },
  { word: 'Next', startSec: 27.5, endSec: 28.0 },
  { word: 'topic.', startSec: 28.0, endSec: 28.5 },
];

test('formatTimestampedTranscript emits [MM:SS.s - MM:SS.s] sentence lines', () => {
  const formatted = formatTimestampedTranscript(SAMPLE_WORDS);
  assert.match(formatted, /\[00:10\.0 - 00:11\.5\] Here is the real hook\./);
  assert.match(formatted, /\[00:25\.0 - 00:26\.2\] full punchline!/);
});

test('snapClipToSentenceBoundaries snaps mid-sentence cuts to clean sentence start & end', () => {
  // Raw LLM cut starts mid-sentence at 10.6s and cuts early before "punchline!" at 25.2s
  const snapped = snapClipToSentenceBoundaries({
    startMs: 10_600,
    endMs: 25_200,
    words: SAMPLE_WORDS,
    minSec: 10,
    maxSec: 60,
  });

  // Should snap back to "Here" (10.0s - 0.15s breath = 9.85s) and extend to "punchline!" (26.2s + 0.25s = 26.45s)
  assert.equal(snapped.startMs, 9_850);
  assert.equal(snapped.endMs, 26_450);
  assert.ok(snapped.transcript.startsWith('Here is the real hook.'));
  assert.ok(snapped.transcript.endsWith('punchline!'));
});

test('extractClipCaptionChunks produces clip-relative 3-4 word synced chunks', () => {
  const chunks = extractClipCaptionChunks(SAMPLE_WORDS, 10_000, 13_000, 4);
  assert.ok(chunks.length >= 2);
  assert.equal(chunks[0].text, 'Here is the real');
  assert.equal(chunks[0].startSec, 0);
  assert.equal(chunks[0].endSec, 1);
});
