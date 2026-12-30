import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  GroqWhisperTranscriberAdapter,
  SwitchableTranscriberAdapter,
} from './transcriber-groq.ts';

function withTempAudio(fn: (audioPath: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autoclip-groq-test-'));
  const audioPath = path.join(dir, 'sample.m4a');
  fs.writeFileSync(audioPath, Buffer.from('fake-audio-bytes'));
  return fn(audioPath).finally(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('GroqWhisperTranscriberAdapter parses word-level timestamps from verbose_json', async () => {
  await withTempAudio(async (audioPath) => {
    let seenAuth = '';
    let seenModel = '';
    const adapter = new GroqWhisperTranscriberAdapter({
      apiKey: 'gsk_test_key',
      fetchImpl: (async (_url, init) => {
        seenAuth = String((init?.headers as Record<string, string>)?.Authorization ?? '');
        const body = init?.body as FormData;
        seenModel = String(body.get('model') ?? '');
        return new Response(
          JSON.stringify({
            words: [
              { word: 'Hello', start: 0.1, end: 0.4 },
              { word: 'world', start: 0.45, end: 0.8 },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
    });

    const result = await adapter.transcribeAudio(audioPath);
    assert.equal(seenAuth, 'Bearer gsk_test_key');
    assert.equal(seenModel, 'whisper-large-v3-turbo');
    assert.deepEqual(result.words, [
      { word: 'Hello', startSec: 0.1, endSec: 0.4 },
      { word: 'world', startSec: 0.45, endSec: 0.8 },
    ]);
  });
});

test('GroqWhisperTranscriberAdapter falls back to segment interpolation when words omitted', async () => {
  await withTempAudio(async (audioPath) => {
    const adapter = new GroqWhisperTranscriberAdapter({
      apiKey: 'gsk_test_key',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            segments: [{ text: 'two words', start: 1.0, end: 2.0 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    });

    const result = await adapter.transcribeAudio(audioPath);
    assert.deepEqual(result.words, [
      { word: 'two', startSec: 1.0, endSec: 1.5 },
      { word: 'words', startSec: 1.5, endSec: 2.0 },
    ]);
  });
});

test('SwitchableTranscriberAdapter uses local fallback when GROQ_API_KEY is unset', async () => {
  let localCalled = false;
  const switcher = new SwitchableTranscriberAdapter({
    groqApiKey: '',
    local: {
      async transcribeAudio() {
        localCalled = true;
        return { words: [{ word: 'local', startSec: 0, endSec: 0.5 }] };
      },
    },
  });

  assert.equal(switcher.activeProvider, 'local');
  const res = await switcher.transcribeAudio('unused.m4a');
  assert.equal(localCalled, true);
  assert.equal(res.words[0].word, 'local');
});
