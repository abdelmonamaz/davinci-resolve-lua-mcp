// Phase 9 (list_render_presets, render_for_platform, render_review), a new tool domain from the
// start (lua/render.ts explains why it is not folded into lua.ts/server.ts, where
// render_current_timeline/get_render_status already live). registerRenderTools is called once
// from createServer with the already-built guard()/runSnippet() closures.
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { expandHome } from './config.js';
import type { Config } from './config.js';
import { listRenderPresetsSnippet, renderForPlatformSnippet, renderReviewSnippet, type Platform } from './lua.js';
import type { Envelope } from './channel.js';
import { ok, fail, type ToolResult } from './serverSupport.js';

export type RenderToolName = 'list_render_presets' | 'render_for_platform' | 'render_review';

export interface RenderToolDeps {
  config: Config;
  guard: (tool: RenderToolName, fn: () => Promise<ToolResult>) => Promise<ToolResult>;
  runSnippet: (code: string, timeoutMs?: number) => Promise<{ data: Record<string, unknown>; env: Envelope } | { result: ToolResult }>;
  defaultTimeoutMs: number;
}

const PLATFORMS = ['youtube_16x9', 'youtube_4k', 'instagram_reel_9x16', 'tiktok_9x16', 'instagram_4x5', 'master'] as const satisfies readonly Platform[];

function validateOutputDir(output_dir: string, filename: string, config: Config): { dir: string } | { error: string } {
  const dir = expandHome(output_dir.trim(), config.home, config.platform);
  if (!path.isAbsolute(dir)) return { error: `output_dir must be an absolute path, got ${JSON.stringify(output_dir)}` };
  if (/[/\\]/.test(filename) || filename === '.' || filename === '..') return { error: `filename must be a bare file name without directory separators, got ${JSON.stringify(filename)}` };
  return { dir };
}

export function registerRenderTools(server: McpServer, deps: RenderToolDeps): void {
  const { config, guard, runSnippet, defaultTimeoutMs } = deps;
  const renderTimeoutMs = Math.max(defaultTimeoutMs, 60_000);

  // 52. list_render_presets -------------------------------------------------------------------
  server.registerTool(
    'list_render_presets',
    {
      title: 'List render presets',
      description: 'Returns every render preset name on this Deliver page (Project:GetRenderPresetList), the same list render_current_timeline\'s own optional preset argument validates against. Read-only.',
      inputSchema: z.object({}),
      outputSchema: z.looseObject({ presets: z.array(z.string()), count: z.number() }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () =>
      guard('list_render_presets', async () => {
        const r = await runSnippet(listRenderPresetsSnippet());
        return 'result' in r ? r.result : ok(r.data);
      }),
  );

  // 53. render_for_platform ---------------------------------------------------------------------
  server.registerTool(
    'render_for_platform',
    {
      title: 'Render for a named delivery platform',
      description:
        'Loads the closest built-in render preset for the named platform, then forces an explicit output resolution for every platform but "master" -- measured live that Resolve\'s own "YouTube - 1080p" and "TikTok - 1080p" presets both default to 1920x1080 regardless of name (there is no vertical preset at all for TikTok, Instagram Reels or Instagram 4:5), while an explicit FormatWidth/FormatHeight right after loading any preset reliably overrides it. The preset-to-platform mapping itself is this project\'s own judgement call (Resolve ships nothing specific to Instagram), not a measured fact: youtube_16x9 -> "YouTube - 1080p" @ 1920x1080, youtube_4k -> "YouTube - 2160p" @ 3840x2160, instagram_reel_9x16/tiktok_9x16 -> "TikTok - 1080p" @ 1080x1920, instagram_4x5 -> "TikTok - 1080p" @ 1080x1350, master -> "ProRes 422 HQ" at its own native resolution (deliberately not resized). Queues and starts the render exactly like render_current_timeline (AddRenderJob then StartRendering); it returns as soon as rendering starts, poll get_render_status for progress. An empty timeline (no video/audio content) makes AddRenderJob refuse outright, measured live on the bridge\'s own throwaway RLB_channel timeline. Measured live against a real timeline with real media: the whole call can take well over the 60s timeout floor (sometimes over 150s) before answering, even though StartRendering\'s isInteractiveMode=false is documented as non-blocking -- a real encode does finish by the time it answers, this is not a hang. If the bridge reports it did not answer in time, raise the server\'s default_timeout_s setting and retry rather than assuming the bridge died.',
      inputSchema: z.object({
        platform: z.enum(PLATFORMS).describe('Delivery target; see description for the preset and resolution each maps to.'),
        output_dir: z.string().min(1).max(4000).describe('Absolute path of an existing directory to render into ("~" is expanded).'),
        filename: z.string().min(1).max(255).describe('File name for the render (no directory separators); Resolve adds the extension.'),
      }),
      outputSchema: z.looseObject({ platform: z.string(), preset: z.string(), job_id: z.string(), job: z.looseObject({}).nullable().optional() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ platform, output_dir, filename }) =>
      guard('render_for_platform', async () => {
        const dirResult = validateOutputDir(output_dir, filename, config);
        if ('error' in dirResult) return fail(dirResult.error);
        try {
          const st = await fsp.stat(dirResult.dir);
          if (!st.isDirectory()) return fail(`output_dir ${dirResult.dir} is not a directory`);
        } catch {
          return fail(`output_dir ${dirResult.dir} does not exist; create it first (the server never creates directories)`);
        }
        const r = await runSnippet(renderForPlatformSnippet(platform, dirResult.dir, filename), renderTimeoutMs);
        if ('result' in r) return r.result;
        return ok({ ...r.data, job: r.data['job'] ?? null });
      }),
  );

  // 54. render_review ---------------------------------------------------------------------------
  server.registerTool(
    'render_review',
    {
      title: 'Quick low-resolution render for review',
      description:
        'A fast, low-resolution render of the current timeline for human review, not delivery. Loads "H.264 Master" when this Resolve build has it (skipped, not refused, otherwise), then scales the timeline\'s own current resolution down to target_height, preserving aspect ratio and rounding both dimensions to the nearest even number. Queues and starts the render exactly like render_current_timeline; it returns as soon as rendering starts, poll get_render_status for progress. Measured live against a real timeline with real media: the whole call can still take well over the 60s timeout floor before answering, even at this lower resolution -- a real encode does finish by the time it answers, this is not a hang.',
      inputSchema: z.object({
        output_dir: z.string().min(1).max(4000).describe('Absolute path of an existing directory to render into ("~" is expanded).'),
        filename: z.string().min(1).max(255).describe('File name for the render (no directory separators); Resolve adds the extension.'),
        target_height: z.int().min(90).max(2160).default(540).describe('Review height in pixels; width is derived from the timeline\'s own current aspect ratio.'),
      }),
      outputSchema: z.looseObject({ target_width: z.number(), target_height: z.number(), job_id: z.string(), job: z.looseObject({}).nullable().optional() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ output_dir, filename, target_height }) =>
      guard('render_review', async () => {
        const dirResult = validateOutputDir(output_dir, filename, config);
        if ('error' in dirResult) return fail(dirResult.error);
        try {
          const st = await fsp.stat(dirResult.dir);
          if (!st.isDirectory()) return fail(`output_dir ${dirResult.dir} is not a directory`);
        } catch {
          return fail(`output_dir ${dirResult.dir} does not exist; create it first (the server never creates directories)`);
        }
        const r = await runSnippet(renderReviewSnippet(dirResult.dir, filename, target_height), renderTimeoutMs);
        if ('result' in r) return r.result;
        return ok({ ...r.data, job: r.data['job'] ?? null });
      }),
  );
}
