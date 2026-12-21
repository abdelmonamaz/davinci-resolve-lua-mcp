// Phase 9 (list_render_presets, render_for_platform, render_review), through the same rig as
// tools.test.ts (tests/helpers/rig.ts), kept in its own file per the split-by-domain convention.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { rig, StubBridge, structured, text } from './helpers/rig.js';

test('list_render_presets is read-only and returns the preset list', async () => {
  const stub = new StubBridge().reply({ result: { ok: true, presets: ['H.264 Master', 'YouTube - 1080p'], count: 2 } });
  const r = await rig(stub);
  try {
    const result = structured(await r.client.callTool({ name: 'list_render_presets', arguments: {} }));
    assert.deepEqual(result['presets'], ['H.264 Master', 'YouTube - 1080p']);
    assert.equal(result['count'], 2);
    assert.match(stub.lastCode(), /GetRenderPresetList/);
  } finally {
    await r.close();
  }
});

test('render_for_platform validates the output directory and file name, forces the platform resolution, and extends the timeout', async () => {
  const stub = new StubBridge().reply({
    result: { ok: true, timeline: 'TL', platform: 'tiktok_9x16', preset: 'TikTok - 1080p', job_id: 'job-1', job: { JobId: 'job-1' }, format_codec: {}, rendering_in_progress: true },
  });
  const r = await rig(stub);
  try {
    const rel = await r.client.callTool({ name: 'render_for_platform', arguments: { platform: 'tiktok_9x16', output_dir: 'renders', filename: 'out' } });
    assert.equal(rel.isError, true);
    assert.match(text(rel), /absolute path/);
    assert.equal(stub.calls.length, 0);

    const missing = await r.client.callTool({ name: 'render_for_platform', arguments: { platform: 'tiktok_9x16', output_dir: path.join(r.dirs.root, 'nope'), filename: 'out' } });
    assert.equal(missing.isError, true);
    assert.match(text(missing), /does not exist/);

    const badName = await r.client.callTool({ name: 'render_for_platform', arguments: { platform: 'tiktok_9x16', output_dir: r.dirs.root, filename: 'a/b' } });
    assert.equal(badName.isError, true);
    assert.match(text(badName), /bare file name/);
    assert.equal(stub.calls.length, 0);

    const result = structured(
      await r.client.callTool({ name: 'render_for_platform', arguments: { platform: 'tiktok_9x16', output_dir: r.dirs.root, filename: 'out' } }),
    );
    assert.equal(result['job_id'], 'job-1');
    const code = stub.lastCode();
    assert.match(code, /local preset = "TikTok - 1080p"/);
    assert.match(code, /local format_w, format_h = 1080, 1920/);
    assert.match(code, /LoadRenderPreset\(preset\)/);
    assert.ok((stub.calls[0]?.opts.timeoutMs ?? 0) >= 60_000);
  } finally {
    await r.close();
  }
});

test('render_for_platform leaves master at its own native resolution and surfaces a Lua-side refusal as isError', async () => {
  const stub = new StubBridge().reply(
    { result: { ok: true, timeline: 'TL', platform: 'master', preset: 'ProRes 422 HQ', job_id: 'job-2', job: null, format_codec: {}, rendering_in_progress: true } },
    { result: { ok: false, error: 'AddRenderJob returned no job id: check that the Deliver page has a valid render setup for this timeline (an empty timeline refuses outright)' } },
  );
  const r = await rig(stub);
  try {
    const result = structured(
      await r.client.callTool({ name: 'render_for_platform', arguments: { platform: 'master', output_dir: r.dirs.root, filename: 'out' } }),
    );
    assert.equal(result['preset'], 'ProRes 422 HQ');
    assert.doesNotMatch(stub.lastCode(), /format_w/);

    const emptyTimeline = await r.client.callTool({ name: 'render_for_platform', arguments: { platform: 'master', output_dir: r.dirs.root, filename: 'out2' } });
    assert.equal(emptyTimeline.isError, true);
    assert.match(text(emptyTimeline), /empty timeline refuses outright/);
  } finally {
    await r.close();
  }
});

test('render_review validates the output directory and scales the review resolution', async () => {
  const stub = new StubBridge().reply({
    result: { ok: true, timeline: 'TL', target_width: 960, target_height: 540, job_id: 'job-3', job: { JobId: 'job-3' }, format_codec: {}, rendering_in_progress: true },
  });
  const r = await rig(stub);
  try {
    const file = path.join(r.dirs.root, 'afile');
    await fsp.writeFile(file, 'x');
    const notDir = await r.client.callTool({ name: 'render_review', arguments: { output_dir: file, filename: 'out' } });
    assert.equal(notDir.isError, true);
    assert.match(text(notDir), /not a directory/);

    const result = structured(await r.client.callTool({ name: 'render_review', arguments: { output_dir: r.dirs.root, filename: 'out', target_height: 540 } }));
    assert.equal(result['target_height'], 540);
    const code = stub.lastCode();
    assert.match(code, /local target_h = 540/);
    assert.match(code, /has_h264_master/);
    assert.ok((stub.calls[0]?.opts.timeoutMs ?? 0) >= 60_000);
  } finally {
    await r.close();
  }
});
