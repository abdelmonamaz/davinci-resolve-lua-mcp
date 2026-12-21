// apply_default_look: dispatches brand.json's color.default_look to apply_look or apply_lut's own
// mechanism. Kept in its own file (not tools.test.ts, close to its own cap) since it needs a
// brand.json + looks_dir fixture helper, the same reason toolsTitles.test.ts has its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { rig, StubBridge, structured, text } from './helpers/rig.js';

async function writeBrandKit(root: string, defaultLook: string | undefined): Promise<string> {
  const brandPath = path.join(root, 'brand.json');
  await fsp.writeFile(
    brandPath,
    JSON.stringify({
      version: 1,
      name: 'MaMarque',
      color: { technical_lut: 'color/tech.cube', ...(defaultLook !== undefined ? { default_look: defaultLook } : {}), looks_dir: 'looks/' },
    }),
  );
  return brandPath;
}

test('apply_default_look resolves a .cube look and requires node_index for it', async () => {
  const stub = new StubBridge().reply({
    result: { ok: true, timeline: 'TL', node_index: 2, lut_path: 'x', changed: ['c1'], failed: [] },
  });
  const r = await rig(stub);
  try {
    const brandPath = await writeBrandKit(r.dirs.root, 'cine_chaud');
    await fsp.mkdir(path.join(r.dirs.root, 'looks'), { recursive: true });
    await fsp.writeFile(path.join(r.dirs.root, 'looks', 'cine_chaud.cube'), 'LUT_3D_SIZE 2\n');

    const noNode = await r.client.callTool({ name: 'apply_default_look', arguments: { unique_ids: ['c1'], brand_path: brandPath } });
    assert.equal(noNode.isError, true);
    assert.match(text(noNode), /node_index is required/);
    assert.equal(stub.calls.length, 0);

    const result = structured(
      await r.client.callTool({ name: 'apply_default_look', arguments: { unique_ids: ['c1'], brand_path: brandPath, node_index: 2 } }),
    );
    assert.equal(result['resolved_kind'], 'cube');
    assert.equal(result['look_name'], 'cine_chaud');
    assert.match(String(result['resolved_path']), /cine_chaud\.cube$/);
    assert.match(stub.lastCode(), /local node_index = 2/);
    assert.match(stub.lastCode(), /cine_chaud\.cube/);
  } finally {
    await r.close();
  }
});

test('apply_default_look prefers a .drx over a .cube with the same name, and look_name overrides color.default_look', async () => {
  const stub = new StubBridge().reply({
    result: { ok: true, timeline: 'TL', drx_path: 'x', changed: ['c1'], failed: [] },
  });
  const r = await rig(stub);
  try {
    const brandPath = await writeBrandKit(r.dirs.root, 'cine_chaud');
    await fsp.mkdir(path.join(r.dirs.root, 'looks'), { recursive: true });
    await fsp.writeFile(path.join(r.dirs.root, 'looks', 'portra_400.drx'), 'fake drx');
    await fsp.writeFile(path.join(r.dirs.root, 'looks', 'portra_400.cube'), 'LUT_3D_SIZE 2\n');

    const result = structured(
      await r.client.callTool({
        name: 'apply_default_look',
        arguments: { unique_ids: ['c1'], brand_path: brandPath, look_name: 'portra_400', grade_mode: 'start_frames' },
      }),
    );
    assert.equal(result['resolved_kind'], 'drx');
    assert.match(String(result['resolved_path']), /portra_400\.drx$/);
    assert.match(stub.lastCode(), /ApplyGradeFromDRX/);
  } finally {
    await r.close();
  }
});

test('apply_default_look fails cleanly when no look_name/default_look, no looks_dir, or neither file exists', async () => {
  const r = await rig(new StubBridge());
  try {
    const noDefault = await r.client.callTool({
      name: 'apply_default_look',
      arguments: { unique_ids: ['c1'], brand_path: await writeBrandKit(r.dirs.root, undefined) },
    });
    assert.equal(noDefault.isError, true);
    assert.match(text(noDefault), /look_name is required/);

    const brandPathNoLooksDir = path.join(r.dirs.root, 'brand2.json');
    await fsp.writeFile(brandPathNoLooksDir, JSON.stringify({ version: 1, name: 'x' }));
    const noLooksDir = await r.client.callTool({
      name: 'apply_default_look',
      arguments: { unique_ids: ['c1'], brand_path: brandPathNoLooksDir, look_name: 'anything' },
    });
    assert.equal(noLooksDir.isError, true);
    assert.match(text(noLooksDir), /color\.looks_dir/);

    const brandPath = await writeBrandKit(r.dirs.root, 'nope');
    const missing = await r.client.callTool({ name: 'apply_default_look', arguments: { unique_ids: ['c1'], brand_path: brandPath } });
    assert.equal(missing.isError, true);
    assert.match(text(missing), /neither .*nope\.drx.* nor .*nope\.cube.* exists/);
  } finally {
    await r.close();
  }
});
