// Phase 6 (Fusion titles): add_title, through the same rig as tools.test.ts (tests/helpers/rig.ts),
// kept in its own file so tools.test.ts and this one both stay under their line caps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig, StubBridge, structured, text } from './helpers/rig.js';

test('add_title refuses without confirm, sends SetCurrentTimecode/InsertFusionTitleIntoTimeline/StyledText, and reports the inserted item', async () => {
  const stub = new StubBridge().reply({
    result: { ok: true, timeline: 'TL', unique_id: 't1', name: 'Text+', style: 'Text+', start: 90000, end: 90125, duration: 125 },
  });
  const r = await rig(stub);
  try {
    const refused = await r.client.callTool({
      name: 'add_title',
      arguments: { text: 'Hello', timecode: '01:00:00:00' },
    });
    assert.equal(refused.isError, true);
    assert.match(text(refused), /confirm=true/);
    assert.equal(stub.calls.length, 0, 'refusal never reaches the bridge');

    const r1 = structured(
      await r.client.callTool({
        name: 'add_title',
        arguments: { text: 'Hello "world"\n', timecode: '01:00:00:00', confirm: true },
      }),
    );
    assert.equal(r1['unique_id'], 't1');
    assert.equal(r1['name'], 'Text+');
    const code = stub.lastCode();
    assert.match(code, /SetCurrentTimecode\("01:00:00:00"\)/);
    assert.match(code, /InsertFusionTitleIntoTimeline\("Text\+"\)/);
    assert.match(code, /SetInput\("StyledText", "Hello \\"world\\"\\n"\)/);
  } finally {
    await r.close();
  }
});

test('add_title maps style "Scroll" and sends font/colour/size and a duration_s trim', async () => {
  const stub = new StubBridge().reply({
    result: { ok: true, timeline: 'TL', unique_id: 't2', name: 'Scroll', style: 'Scroll', start: 90000, end: 90075, duration: 75 },
  });
  const r = await rig(stub);
  try {
    const result = structured(
      await r.client.callTool({
        name: 'add_title',
        arguments: {
          text: 'Credits',
          timecode: '01:00:05:00',
          style: 'Scroll',
          font: 'Arial Bold',
          color: { r: 1, g: 0.5, b: 0 },
          size: 0.2,
          duration_s: 3,
          confirm: true,
        },
      }),
    );
    assert.equal(result['unique_id'], 't2');
    assert.equal(result['name'], 'Scroll');
    const code = stub.lastCode();
    assert.match(code, /InsertFusionTitleIntoTimeline\("Scroll"\)/);
    assert.match(code, /SetInput\("Font", "Arial Bold"\)/);
    assert.match(code, /SetInput\("Red1", 1\)/);
    assert.match(code, /SetInput\("Green1", 0\.5\)/);
    assert.match(code, /SetInput\("Blue1", 0\)/);
    assert.match(code, /SetInput\("Size", 0\.2\)/);
    assert.match(code, /duration_frames = math\.floor\(3 \* frame_rate \+ 0\.5\)/);
  } finally {
    await r.close();
  }
});

test('add_title surfaces a timecode out of range, a locked track-1 nil, and a missing TextPlus tool as isError', async () => {
  const stub = new StubBridge().reply(
    { result: { ok: false, error: "SetCurrentTimecode returned false: timecode is out of the timeline's range or malformed", start_timecode: '01:00:00:00' } },
    { result: { ok: false, error: 'InsertFusionTitleIntoTimeline returned nil: video track 1 may be locked', style: 'Text+' } },
    { result: { ok: false, error: "no TextPlus tool found inside the inserted title's composition", unique_id: 't3', style: 'Scroll' } },
  );
  const r = await rig(stub);
  try {
    const badTc = await r.client.callTool({ name: 'add_title', arguments: { text: 'x', timecode: '00:00:00:00', confirm: true } });
    assert.equal(badTc.isError, true);
    assert.match(text(badTc), /out of the timeline's range/);

    const locked = await r.client.callTool({ name: 'add_title', arguments: { text: 'x', timecode: '01:00:00:00', confirm: true } });
    assert.equal(locked.isError, true);
    assert.match(text(locked), /video track 1 may be locked/);

    const noTool = await r.client.callTool({ name: 'add_title', arguments: { text: 'x', timecode: '01:00:00:00', style: 'Scroll', confirm: true } });
    assert.equal(noTool.isError, true);
    assert.match(text(noTool), /no TextPlus tool found/);
  } finally {
    await r.close();
  }
});
