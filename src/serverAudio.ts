// Phase 7 (add_music), a new tool domain from the start (lua/audio.ts explains why it is not
// folded into any existing file). registerAudioTools is called once from createServer with the
// already-built guard()/runSnippet() closures.
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { expandHome } from './config.js';
import type { Config } from './config.js';
import { addMusicSnippet, importMediaSnippet } from './lua.js';
import type { Envelope } from './channel.js';
import { asList, fail, ok, type ToolResult } from './serverSupport.js';

export type AudioToolName = 'add_music';

export interface AudioToolDeps {
  config: Config;
  guard: (tool: AudioToolName, fn: () => Promise<ToolResult>) => Promise<ToolResult>;
  runSnippet: (code: string, timeoutMs?: number) => Promise<{ data: Record<string, unknown>; env: Envelope } | { result: ToolResult }>;
}

export function registerAudioTools(server: McpServer, deps: AudioToolDeps): void {
  const { config, guard, runSnippet } = deps;

  // 50. add_music ---------------------------------------------------------------------------------
  server.registerTool(
    'add_music',
    {
      title: 'Place prepared music on an audio track',
      description:
        'Places a Media Pool audio item (MediaPool:AppendToTimeline with mediaType=2, an undocumented-but-measured value for an audio-only placement) onto an audio track that must already exist. Measured live: the appended item\'s TimelineItem:SetStart/SetEnd behave exactly like a video item\'s, including add_overlay\'s own forward/backward bound-ordering rule. When start_frame is given, the move preserves the clip\'s own natural duration rather than trimming it -- prepare_music ([B]) is expected to have already faded/trimmed the file to the length it should have; this tool only places it. When media_unique_id is omitted, music_path is imported into the Media Pool automatically (the typical case: prepare_music\'s own output path) and used instead. Does not require confirm=true the way add_overlay/add_logo do, matching render_current_timeline\'s own "adds no permanent visible content to the open project\'s picture" reasoning -- but it does add a permanent audio clip, so treat start_frame placement the same as any other track move: give an explicit value on a track that already has content, or it will land wherever AppendToTimeline\'s own append-after-existing-content behaviour puts it.',
      inputSchema: z.object({
        media_unique_id: z.string().min(1).max(200).optional().describe('Media Pool item unique_id (an audio file), from import_media. Omit to import music_path automatically instead (music_path is then required).'),
        music_path: z.string().min(1).max(4000).optional().describe('Absolute path to an audio file (e.g. prepare_music\'s own output) to import automatically when media_unique_id is omitted.'),
        track_index: z.int().min(1).max(500).describe('1-based audio track; must already exist (check get_timeline_items\' audio_tracks count), never created here.'),
        start_frame: z.int().min(0).max(1_000_000_000).optional().describe('Absolute timeline frame to start at, preserving the clip\'s own natural duration. Omit to leave it wherever AppendToTimeline places it (after whatever is already on the track).'),
      }),
      outputSchema: z.looseObject({
        timeline: z.string(),
        track_index: z.number(),
        unique_id: z.string(),
        name: z.string(),
        start: z.number(),
        end: z.number(),
        duration: z.number(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ media_unique_id, music_path, track_index, start_frame }) =>
      guard('add_music', async () => {
        let effectiveMediaId = media_unique_id;
        if (effectiveMediaId === undefined) {
          if (music_path === undefined) {
            return fail('media_unique_id or music_path is required');
          }
          const file = expandHome(music_path.trim(), config.home, config.platform);
          if (!path.isAbsolute(file)) return fail(`music_path must be absolute, got ${JSON.stringify(music_path)}`);
          try {
            const st = await fsp.stat(file);
            if (!st.isFile()) return fail(`${file} is not a file`);
          } catch {
            return fail(`${file} does not exist`);
          }
          const imp = await runSnippet(importMediaSnippet([file], []));
          if ('result' in imp) return imp.result;
          const imported = asList<Record<string, unknown>>(imp.data['imported']);
          const importedId = imported[0]?.['unique_id'];
          if (typeof importedId !== 'string') {
            return fail(`could not import ${music_path} into the Media Pool`);
          }
          effectiveMediaId = importedId;
        }
        const r = await runSnippet(addMusicSnippet(effectiveMediaId, track_index, start_frame));
        return 'result' in r ? r.result : ok(r.data);
      }),
  );
}
