// Phase 6 (Fusion titles), split out of server.ts from the start (the Phase 5 color-grading split
// established the pattern: a new tool domain gets its own lua/*.ts + server*.ts pair rather than
// growing lua.ts/server.ts past their caps). registerTitleTools is called once from createServer
// with the already-built guard()/runSnippet() closures.
import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { addTitleSnippet } from './lua.js';
import type { Envelope } from './channel.js';
import { fail, ok, type ToolResult } from './serverSupport.js';

export type TitleToolName = 'add_title';

export interface TitleToolDeps {
  guard: (tool: TitleToolName, fn: () => Promise<ToolResult>) => Promise<ToolResult>;
  runSnippet: (code: string, timeoutMs?: number) => Promise<{ data: Record<string, unknown>; env: Envelope } | { result: ToolResult }>;
}

export function registerTitleTools(server: McpServer, deps: TitleToolDeps): void {
  const { guard, runSnippet } = deps;

  // 43. add_title -------------------------------------------------------------------------------
  server.registerTool(
    'add_title',
    {
      title: 'Insert a Fusion title',
      description:
        'Inserts a Fusion title (Timeline:InsertFusionTitleIntoTimeline) at an exact timecode and sets its text, and optionally its font, RGB colour and size, on the title composition\'s TextPlus tool. Measured: this is a ripple INSERT, landing on video track 1 no matter how many video tracks exist (there is no API to target another track): any clip spanning timecode is split in two and everything from that point on is pushed later by the title\'s duration. There is no non-destructive overlay placement available from this .pyi. Of the accepted style names, only "Text+" and "Scroll" are offered: "Text" builds a Text3D group with no plain text input to set; "Scroll" contains two text lines and only the first is set. duration_s, when given, trims the item\'s end to that length using the current timeline\'s own frame rate; omitted, it keeps Resolve\'s own default title duration. Requires confirm=true: it reorders every clip after timecode on video track 1.',
      inputSchema: z.object({
        text: z.string().min(1).max(2000).describe('Text for the title\'s TextPlus tool (StyledText).'),
        timecode: z.string().min(8).max(32).describe('Timeline timecode (e.g. "01:00:10:00") to insert at; must be within the timeline\'s range.'),
        style: z.enum(['Text+', 'Scroll']).default('Text+').describe('Fusion title name accepted by InsertFusionTitleIntoTimeline on this build; "Text" is not offered (see description).'),
        duration_s: z.number().positive().max(3600).optional().describe('Trims the inserted item to this many seconds; omitted keeps Resolve\'s own default title duration.'),
        font: z.string().min(1).max(200).optional().describe('Font name for the TextPlus tool; an unknown name is silently ignored by Fusion, not reported as an error.'),
        color: z.object({ r: z.number().min(0).max(1), g: z.number().min(0).max(1), b: z.number().min(0).max(1) }).optional().describe('RGB text colour, each channel 0..1.'),
        size: z.number().positive().max(10).optional().describe('TextPlus "Size" input (a normalised float; Resolve\'s own default is 0.1).'),
        confirm: z.boolean().default(false).describe('Must be true: this ripple-inserts into video track 1 at timecode, splitting and shifting whatever is there.'),
      }),
      outputSchema: z.looseObject({
        timeline: z.string(),
        unique_id: z.string(),
        name: z.string(),
        style: z.string(),
        start: z.number(),
        end: z.number(),
        duration: z.number(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ text, timecode, style, duration_s, font, color, size, confirm }) =>
      guard('add_title', async () => {
        if (!confirm) return fail('refused: inserting this title needs confirm=true (it ripple-inserts into video track 1 at timecode); ask the user, then call again');
        const r = await runSnippet(addTitleSnippet(style, text, timecode, { durationSeconds: duration_s, font, color, size }));
        return 'result' in r ? r.result : ok(r.data);
      }),
  );
}
