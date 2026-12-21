// Phase 10 (montage-kit) wiring: reads a local brand.json and resolves the small subset of
// fields the title/logo/color/crop tools consume (title font/colour, logo placement, the
// technical LUT path, the default cinematic crop). Pure TypeScript, no Lua, unrelated to any
// existing file's domain, so it gets its own file per CLAUDE.md's split-by-domain rule (the
// same reasoning otioBundle.ts already documents there).
//
// Deliberately permissive: brand.json's shape is owned by media-lab-mcp's schemas/brand.py, a
// separate repo this one does not depend on, and the plan (Phase 10/11) has other tools growing
// the same kind of brand.json-aware default later. A missing or malformed optional field is
// silently left out of the result, never thrown, so add_title/add_logo keep working from their
// own explicit call parameters even against an incomplete or future-shaped kit; only a
// missing/unreadable file or invalid JSON -- meaning brand_path itself is wrong -- is an error.
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { expandHome, type Config } from './config.js';

/** Resolves brand_path against config.home/platform and requires it to be absolute, the same
 * rule import_media's own file_paths already apply -- a brand.json kit lives on disk like any
 * other input file, never fetched or relative to an implicit cwd. Shared by every tool that
 * takes a brand_path (add_title/add_logo/add_lower_third/add_end_card and any future one). */
export function resolveBrandPath(brandPath: string, config: Config): string | { error: string } {
  const abs = expandHome(brandPath.trim(), config.home, config.platform);
  if (!path.isAbsolute(abs)) return { error: `brand_path must be absolute, got ${JSON.stringify(brandPath)}` };
  return abs;
}

export interface BrandLogoDefaults {
  /** Resolved against brand.json's own directory, per the kit's documented layout. */
  filePath: string;
  corner?: string | undefined;
  marginPct?: number | undefined;
  /** brand.json's logo.scale_pct: same 0..100-of-timeline-width unit as add_logo's width_pct. */
  widthPct?: number | undefined;
  /** brand.json's logo.opacity is a 0..1 fraction (the plan's own example: 0.8); add_logo's own
   * opacity is 0..100, so callers must multiply by 100 -- left unconverted here since that unit
   * belongs to add_logo, not to this loader. */
  opacityFraction?: number | undefined;
}

export interface BrandTitleDefaults {
  font?: string | undefined;
  /** Hex "#RRGGBB" from brand.json's colors.primary, already parsed to 0..1 channels. */
  color?: { r: number; g: number; b: number } | undefined;
}

export interface BrandColorDefaults {
  /** brand.json's color.technical_lut, resolved against brand.json's own directory. */
  technicalLutPath?: string | undefined;
  /** brand.json's color.default_look: a NAME to resolve inside looksDirAbs to a .drx or .cube
   * file (the plan's own "looks/*.drx|*.cube" wording), not a path by itself. */
  defaultLook?: string | undefined;
  /** brand.json's color.looks_dir, resolved against brand.json's own directory. */
  looksDirAbs?: string | undefined;
}

export interface BrandCropDefaults {
  /** brand.json's crop.default_ratio, e.g. "2.39"; a caller must still check it against its own
   * allowed ratio set (brand.json's shape is not owned here, so this loader cannot enforce it). */
  ratio?: string | undefined;
  /** brand.json's crop.mode, e.g. "bars"/"native"; same caveat as ratio. */
  mode?: string | undefined;
}

export interface BrandKitSubset {
  logo?: BrandLogoDefaults;
  title?: BrandTitleDefaults;
  color?: BrandColorDefaults;
  crop?: BrandCropDefaults;
}

export function hexToRgb01(hex: string): { r: number; g: number; b: number } | undefined {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return undefined;
  const value = parseInt(m[1]!, 16);
  return { r: ((value >> 16) & 0xff) / 255, g: ((value >> 8) & 0xff) / 255, b: (value & 0xff) / 255 };
}

function str(obj: Record<string, unknown>, key: string): string | undefined {
  const v = obj[key];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function num(obj: Record<string, unknown>, key: string): number | undefined {
  const v = obj[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

export async function loadBrandKit(brandPath: string): Promise<BrandKitSubset | { error: string }> {
  let text: string;
  try {
    text = await fsp.readFile(brandPath, 'utf8');
  } catch {
    return { error: `could not read brand.json at ${brandPath}` };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: `brand.json at ${brandPath} is not valid JSON` };
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { error: `brand.json at ${brandPath} is not a JSON object` };
  }
  const root = data as Record<string, unknown>;
  const kitDir = path.dirname(brandPath);
  const result: BrandKitSubset = {};

  const logo = root['logo'];
  if (typeof logo === 'object' && logo !== null) {
    const l = logo as Record<string, unknown>;
    const logoPath = str(l, 'path');
    if (logoPath !== undefined) {
      result.logo = {
        filePath: path.resolve(kitDir, logoPath),
        corner: str(l, 'corner'),
        marginPct: num(l, 'margin_pct'),
        widthPct: num(l, 'scale_pct'),
        opacityFraction: num(l, 'opacity'),
      };
    }
  }

  const fonts = root['fonts'];
  const colors = root['colors'];
  const font = typeof fonts === 'object' && fonts !== null ? str(fonts as Record<string, unknown>, 'title') : undefined;
  const primary = typeof colors === 'object' && colors !== null ? str(colors as Record<string, unknown>, 'primary') : undefined;
  const color = primary !== undefined ? hexToRgb01(primary) : undefined;
  if (font !== undefined || color !== undefined) {
    result.title = { font, color };
  }

  const colorConfig = root['color'];
  if (typeof colorConfig === 'object' && colorConfig !== null) {
    const c = colorConfig as Record<string, unknown>;
    const technicalLut = str(c, 'technical_lut');
    const defaultLook = str(c, 'default_look');
    const looksDir = str(c, 'looks_dir');
    if (technicalLut !== undefined || defaultLook !== undefined || looksDir !== undefined) {
      result.color = {
        technicalLutPath: technicalLut !== undefined ? path.resolve(kitDir, technicalLut) : undefined,
        defaultLook,
        looksDirAbs: looksDir !== undefined ? path.resolve(kitDir, looksDir) : undefined,
      };
    }
  }

  const crop = root['crop'];
  if (typeof crop === 'object' && crop !== null) {
    const c = crop as Record<string, unknown>;
    const ratio = str(c, 'default_ratio');
    const mode = str(c, 'mode');
    if (ratio !== undefined || mode !== undefined) {
      result.crop = { ratio, mode };
    }
  }

  return result;
}
