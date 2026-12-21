// Phase 8 (import_subtitles), a new tool domain from the start (lua/subtitles.ts explains why it
// is not folded into any existing file). registerSubtitleTools is called once from createServer
// with the already-built guard()/runSnippet() closures.
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { expandHome } from './config.js';
import type { Config } from './config.js';
import { importSubtitlesSnippet } from './lua.js';
import type { Envelope } from './channel.js';
import { fail, ok, type ToolResult } from './serverSupport.js';

export type SubtitleToolName = 'import_subtitles';

export interface SubtitleToolDeps {
  config: Config;
  guard: (tool: SubtitleToolName, fn: () => Promise<ToolResult>) => Promise<ToolResult>;
  runSnippet: (code: string, timeoutMs?: number) => Promise<{ data: Record<string, unknown>; env: Envelope } | { result: ToolResult }>;
}

export function registerSubtitleTools(server: McpServer, deps: SubtitleToolDeps): void {
  const { config, guard, runSnippet } = deps;

  // 51. import_subtitles ---------------------------------------------------------------------------
  server.registerTool(
    'import_subtitles',
    {
      title: 'Import an .srt onto a subtitle track',
      description:
        'Imports an .srt file into the Media Pool (MediaPool:ImportMedia, the same call import_media uses for any other file) and places it on a subtitle track (MediaPool:AppendToTimeline with mediaType=3, an undocumented-but-measured value -- the .pyi\'s AppendClipInfo only lists 1=video/2=audio). There is no ImportSubtitles call in the .pyi at all; this is the measured working path. A fresh timeline has zero subtitle tracks by default (unlike video/audio, which default to one each), so, uniquely among this server\'s placement tools, this one is allowed to create its own track: when track_index is omitted and none exist yet, it adds exactly one (Timeline:AddTrack("subtitle")) and uses it; when subtitle tracks already exist, track_index follows the same "must already exist" rule as every other placement tool here. Measured live: each cue in the .srt lands as its OWN separate timeline item (named after its own text), not one item spanning the whole file, timed to that cue\'s own SRT timecodes. Requires confirm=true: it adds permanent content to the timeline and, in the common case, a new track.',
      inputSchema: z.object({
        srt_path: z.string().min(1).max(4000).describe('Absolute path to an .srt file ("~" is expanded).'),
        track_index: z.int().min(1).max(500).optional().describe('1-based subtitle track. Omit to use the first (creating it automatically if the timeline has none yet); if given, it must already exist.'),
        confirm: z.boolean().default(false).describe('Must be true: this adds permanent content to the timeline and may create a new subtitle track.'),
      }),
      outputSchema: z.looseObject({
        timeline: z.string(),
        track_index: z.number(),
        created_track: z.boolean(),
        srt_media_name: z.string(),
        cues_placed: z.number(),
        items: z.array(z.looseObject({ name: z.string(), start: z.number(), end: z.number(), duration: z.number() })),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ srt_path, track_index, confirm }) =>
      guard('import_subtitles', async () => {
        if (!confirm) return fail('refused: importing these subtitles needs confirm=true; ask the user, then call again');
        const file = expandHome(srt_path.trim(), config.home, config.platform);
        if (!path.isAbsolute(file)) return fail(`srt_path must be absolute, got ${JSON.stringify(srt_path)}`);
        try {
          const st = await fsp.stat(file);
          if (!st.isFile()) return fail(`${file} is not a file`);
        } catch {
          return fail(`${file} does not exist`);
        }
        const r = await runSnippet(importSubtitlesSnippet(file, track_index));
        return 'result' in r ? r.result : ok(r.data);
      }),
  );
}
