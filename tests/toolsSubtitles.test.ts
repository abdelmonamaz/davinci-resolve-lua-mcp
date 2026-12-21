// Phase 8 (import_subtitles), through the same rig as tools.test.ts (tests/helpers/rig.ts), kept
// in its own file per the split-by-domain convention.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { rig, StubBridge, structured, text } from './helpers/rig.js';

test('import_subtitles refuses without confirm, validates the path, and sends the import/AddTrack/append Lua', async () => {
  const stub = new StubBridge().reply({
    result: {
      ok: true, timeline: 'TL', track_index: 1, created_track: true, srt_media_name: 'captions.srt', cues_placed: 2,
      items: [
        { name: 'Hello world', start: 90000, end: 90050, duration: 50 },
        { name: 'Second cue', start: 90050, end: 90100, duration: 50 },
      ],
    },
  });
  const r = await rig(stub);
  try {
    const file = path.join(r.dirs.root, 'captions.srt');
    await fsp.writeFile(file, '1\n00:00:00,000 --> 00:00:02,000\nHello world\n');

    const refused = await r.client.callTool({ name: 'import_subtitles', arguments: { srt_path: file } });
    assert.equal(refused.isError, true);
    assert.match(text(refused), /confirm=true/);
    assert.equal(stub.calls.length, 0);

    const rel = await r.client.callTool({ name: 'import_subtitles', arguments: { srt_path: 'captions.srt', confirm: true } });
    assert.equal(rel.isError, true);
    assert.match(text(rel), /absolute/);
    assert.equal(stub.calls.length, 0);

    const missing = await r.client.callTool({ name: 'import_subtitles', arguments: { srt_path: path.join(r.dirs.root, 'nope.srt'), confirm: true } });
    assert.equal(missing.isError, true);
    assert.match(text(missing), /does not exist/);
    assert.equal(stub.calls.length, 0);

    const result = structured(await r.client.callTool({ name: 'import_subtitles', arguments: { srt_path: file, confirm: true } }));
    assert.equal(result['cues_placed'], 2);
    assert.equal(result['created_track'], true);
    const code = stub.lastCode();
    assert.match(code, /local track_index = 1/);
    assert.match(code, /AddTrack\("subtitle"\)/);
    assert.match(code, /mediaType = 3/);
    assert.match(code, /GetItemListInTrack\("subtitle", track_index\)/);
  } finally {
    await r.close();
  }
});

test('import_subtitles uses the given track_index without creating one, and surfaces a missing-track or import failure as isError', async () => {
  const stub = new StubBridge().reply(
    { result: { ok: false, error: 'subtitle track 2 does not exist: the timeline has 1 subtitle track(s); add one in Resolve first, or omit track_index to use the first', track_count: 1, created_track: false } },
    { result: { ok: false, error: 'ImportMedia returned no items for ' + path.join('x', 'bad.srt') + ' (not a valid subtitle file?)' } },
  );
  const r = await rig(stub);
  try {
    const file = path.join(r.dirs.root, 'captions.srt');
    await fsp.writeFile(file, 'x');

    const badTrack = await r.client.callTool({ name: 'import_subtitles', arguments: { srt_path: file, track_index: 2, confirm: true } });
    assert.equal(badTrack.isError, true);
    assert.match(text(badTrack), /subtitle track 2 does not exist/);
    assert.match(stub.lastCode(), /local track_index = 2/);

    const badImport = await r.client.callTool({ name: 'import_subtitles', arguments: { srt_path: file, confirm: true } });
    assert.equal(badImport.isError, true);
    assert.match(text(badImport), /not a valid subtitle file/);
  } finally {
    await r.close();
  }
});
