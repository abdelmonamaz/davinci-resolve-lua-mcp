// Unit tests for brandKit.ts's brand.json loader, in isolation from the MCP plumbing (see
// toolsTitles.test.ts for add_title/add_logo actually consuming it as defaults).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { hexToRgb01, loadBrandKit } from '../src/brandKit.js';
import { makeTempDirs } from './helpers/tmp.js';

test('hexToRgb01 parses a 6-digit hex colour to 0..1 channels, with or without a leading #', () => {
  assert.deepEqual(hexToRgb01('#F2B705'), { r: 242 / 255, g: 183 / 255, b: 5 / 255 });
  assert.deepEqual(hexToRgb01('0D0D0D'), { r: 13 / 255, g: 13 / 255, b: 13 / 255 });
  assert.equal(hexToRgb01('not-a-colour'), undefined);
  assert.equal(hexToRgb01('#FFF'), undefined, '3-digit shorthand is not accepted (brand.json always writes 6 digits)');
});

test('loadBrandKit resolves logo.path against brand.json\'s own directory and parses the plan\'s example shape', async () => {
  const dirs = await makeTempDirs();
  try {
    await fsp.writeFile(path.join(dirs.root, 'logo.png'), Buffer.from('fake png'));
    const brandPath = path.join(dirs.root, 'brand.json');
    await fsp.writeFile(
      brandPath,
      JSON.stringify({
        version: 1,
        name: 'MaMarque',
        logo: { path: 'logo.png', corner: 'bottom-right', margin_pct: 4, opacity: 0.8, scale_pct: 10 },
        fonts: { title: 'Montserrat-Bold', body: 'Inter-Regular' },
        colors: { primary: '#F2B705', secondary: '#0D0D0D', text: '#FFFFFF' },
      }),
    );

    const kit = await loadBrandKit(brandPath);
    assert.ok(!('error' in kit), 'well-formed brand.json loads without error');
    if ('error' in kit) return;
    assert.equal(kit.logo?.filePath, path.join(dirs.root, 'logo.png'));
    assert.equal(kit.logo?.corner, 'bottom-right');
    assert.equal(kit.logo?.marginPct, 4);
    assert.equal(kit.logo?.widthPct, 10);
    assert.equal(kit.logo?.opacityFraction, 0.8);
    assert.equal(kit.title?.font, 'Montserrat-Bold');
    assert.deepEqual(kit.title?.color, { r: 242 / 255, g: 183 / 255, b: 5 / 255 });
  } finally {
    await dirs.cleanup();
  }
});

test('loadBrandKit tolerates a brand.json missing logo/fonts/colors entirely, returning an empty subset rather than throwing', async () => {
  const dirs = await makeTempDirs();
  try {
    const brandPath = path.join(dirs.root, 'brand.json');
    await fsp.writeFile(brandPath, JSON.stringify({ version: 1, name: 'Bare' }));
    const kit = await loadBrandKit(brandPath);
    assert.ok(!('error' in kit));
    if ('error' in kit) return;
    assert.equal(kit.logo, undefined);
    assert.equal(kit.title, undefined);
  } finally {
    await dirs.cleanup();
  }
});

test('loadBrandKit reports an error for a missing file, invalid JSON, or a non-object document', async () => {
  const dirs = await makeTempDirs();
  try {
    const missing = await loadBrandKit(path.join(dirs.root, 'does-not-exist.json'));
    assert.ok('error' in missing);

    const badJsonPath = path.join(dirs.root, 'bad.json');
    await fsp.writeFile(badJsonPath, '{ not json');
    const badJson = await loadBrandKit(badJsonPath);
    assert.ok('error' in badJson);

    const arrayPath = path.join(dirs.root, 'array.json');
    await fsp.writeFile(arrayPath, '[1, 2, 3]');
    const arrayResult = await loadBrandKit(arrayPath);
    assert.ok('error' in arrayResult);
  } finally {
    await dirs.cleanup();
  }
});
