// Phase 7 (add_music), through the same rig as tools.test.ts (tests/helpers/rig.ts), kept in its
// own file per the split-by-domain convention.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { rig, StubBridge, structured, text } from './helpers/rig.js';

test('add_music requires media_unique_id or music_path, validates music_path, and sends the audio-track placement Lua', async () => {
  const stub = new StubBridge().reply({
    result: { ok: true, timeline: 'TL', track_index: 2, unique_id: 'music1', name: 'song.wav', start: 90200, end: 91200, duration: 1000 },
  });
  const r = await rig(stub);
  try {
    const neither = await r.client.callTool({ name: 'add_music', arguments: { track_index: 2 } });
    assert.equal(neither.isError, true);
    assert.match(text(neither), /media_unique_id or music_path is required/);
    assert.equal(stub.calls.length, 0);

    const result = structured(
      await r.client.callTool({
        name: 'add_music',
        arguments: { media_unique_id: 'music "id"', track_index: 2, start_frame: 90200 },
      }),
    );
    assert.equal(result['unique_id'], 'music1');
    assert.equal(stub.calls.length, 1);
    const code = stub.lastCode();
    assert.match(code, /local track_index = 2/);
    assert.match(code, /wanted_id = "music \\"id\\""/);
    assert.match(code, /mediaType = 2/);
    assert.match(code, /local new_start, new_end = 90200/);
  } finally {
    await r.close();
  }
});

test('add_music auto-imports music_path into the Media Pool when media_unique_id is omitted', async () => {
  const stub = new StubBridge().reply(
    { result: { ok: true, bin_path: '/', requested: 1, imported_count: 1, imported: [{ name: 'song.wav', unique_id: 'm1', file_path: 'song.wav', type: 'Audio' }] } },
    { result: { ok: true, timeline: 'TL', track_index: 1, unique_id: 'music2', name: 'song.wav', start: 90000, end: 91000, duration: 1000 } },
  );
  const r = await rig(stub);
  try {
    const rel = await r.client.callTool({ name: 'add_music', arguments: { music_path: 'song.wav', track_index: 1 } });
    assert.equal(rel.isError, true);
    assert.match(text(rel), /absolute/);
    assert.equal(stub.calls.length, 0);

    const file = path.join(r.dirs.root, 'song.wav');
    await fsp.writeFile(file, 'x');
    const missing = await r.client.callTool({ name: 'add_music', arguments: { music_path: path.join(r.dirs.root, 'nope.wav'), track_index: 1 } });
    assert.equal(missing.isError, true);
    assert.match(text(missing), /does not exist/);
    assert.equal(stub.calls.length, 0);

    const result = structured(await r.client.callTool({ name: 'add_music', arguments: { music_path: file, track_index: 1 } }));
    assert.equal(result['unique_id'], 'music2');
    assert.equal(stub.calls.length, 2, 'imports the file first, then places it');
    assert.match(stub.calls[0]!.opts.code ?? '', /ImportMedia/);
    assert.match(stub.calls[0]!.opts.code ?? '', /song\.wav/);
    assert.match(stub.lastCode(), /wanted_id = "m1"/);
  } finally {
    await r.close();
  }
});

test('add_music surfaces a missing track or a failed AppendToTimeline as isError', async () => {
  const stub = new StubBridge().reply(
    { result: { ok: false, error: 'audio track 3 does not exist: the timeline has 1 audio track(s); add one in Resolve first', track_count: 1 } },
    { result: { ok: false, error: 'media pool item not found by unique_id: nope' } },
  );
  const r = await rig(stub);
  try {
    const badTrack = await r.client.callTool({ name: 'add_music', arguments: { media_unique_id: 'm1', track_index: 3 } });
    assert.equal(badTrack.isError, true);
    assert.match(text(badTrack), /audio track 3 does not exist/);

    const badMedia = await r.client.callTool({ name: 'add_music', arguments: { media_unique_id: 'nope', track_index: 1 } });
    assert.equal(badMedia.isError, true);
    assert.match(text(badMedia), /not found by unique_id/);
  } finally {
    await r.close();
  }
});
