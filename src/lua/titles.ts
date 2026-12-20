// Phase 6 (Fusion titles), split out of lua.ts from the start to keep that file under its
// self-imposed line cap (CLAUDE.md), the same pattern Phase 5's src/lua/color.ts used.
import { luaNumber, luaString, NEED_TIMELINE, PRELUDE } from '../lua.js';

/**
 * add_title: Timeline:InsertFusionTitleIntoTimeline(style) at the timecode given, then sets text
 * (and optionally font/colour/size) on the inserted composition's text tool, then optionally
 * trims its end to an exact duration.
 *
 * Measured live (docs/api-inventory.md, Phase 6) rather than assumed from the plan's wording ("à
 * un timecode et pour une durée donnés", which reads as a non-destructive overlay placement — it
 * is not):
 * - InsertFusionTitleIntoTimeline performs a ripple INSERT at the current timecode, always on
 *   video track 1 regardless of how many video tracks exist or which is selected (there is no
 *   SetCurrentVideoTrack/SelectTrack call in the .pyi) and regardless of a lock on track 1
 *   (locking it just makes the call return nil instead of redirecting elsewhere). Any clip
 *   spanning that timecode is split in two and everything from that point on is pushed later by
 *   the title's own duration. There is no way from this .pyi to place a title on a higher track
 *   as a non-rippling overlay; timecode is therefore a required argument here, not optional, and
 *   the tool description says so loudly.
 * - Of the three accepted style names ("Text", "Text+", "Scroll" — "Lower 3rd" and "Standard" are
 *   not accepted, return nil, despite appearing in Resolve's Titles bin on other installs), only
 *   "Text+" and "Scroll" land a comp with a plain TOOLS_RegID "TextPlus" tool whose StyledText
 *   input round-trips a plain SetInput/GetInput; "Text" builds a full Text3D group (LUTs, lights,
 *   a Merge3D, a Renderer3D) with no such tool, so it is not offered here. "Scroll" contains TWO
 *   TextPlus tools (presumably two scrolling lines); this only ever touches the first one found.
 * - Font/Size/Red1/Green1/Blue1 on the TextPlus tool are plain SetInput calls, pcall-wrapped
 *   individually so one failing (e.g. an unknown font name silently ignored by Fusion) never
 *   blocks the others or the text itself.
 * - The inserted item takes Resolve's own default title duration (125 frames at 25 fps on this
 *   build, i.e. 5 s); durationSeconds, when given, converts through the CURRENT TIMELINE's own
 *   frameRate (not the project's, which can differ) and only ever grows/shrinks the item's END
 *   (GetEnd()), since the START is already fixed at the requested timecode.
 */
export function addTitleSnippet(
  style: 'Text+' | 'Scroll',
  text: string,
  timecode: string,
  opts: {
    durationSeconds?: number | undefined;
    font?: string | undefined;
    color?: { r: number; g: number; b: number } | undefined;
    size?: number | undefined;
  } = {},
): string {
  const { durationSeconds, font, color, size } = opts;
  let setExtras = '';
  if (font !== undefined) setExtras += `pcall(function() text_tool:SetInput("Font", ${luaString(font)}) end)\n`;
  if (size !== undefined) setExtras += `pcall(function() text_tool:SetInput("Size", ${luaNumber(size)}) end)\n`;
  if (color !== undefined) {
    setExtras += `pcall(function()
  text_tool:SetInput("Red1", ${luaNumber(color.r)})
  text_tool:SetInput("Green1", ${luaNumber(color.g)})
  text_tool:SetInput("Blue1", ${luaNumber(color.b)})
end)\n`;
  }
  let durationBlock = '';
  if (durationSeconds !== undefined) {
    durationBlock = `local frame_rate = n((tl:GetSettings() or {}).timelineFrameRate) or 25
local duration_frames = math.floor(${luaNumber(durationSeconds)} * frame_rate + 0.5)
if duration_frames > 0 then
  local new_end = item:GetStart() + duration_frames
  if not item:SetEnd(new_end) then
    return { ok = false, error = "SetEnd returned false while applying duration_s", unique_id = item:GetUniqueId(),
      start = item:GetStart(), ["end"] = item:GetEnd() }
  end
end
`;
  }
  return `${PRELUDE}${NEED_TIMELINE}if not tl:SetCurrentTimecode(${luaString(timecode)}) then
  return { ok = false, error = "SetCurrentTimecode returned false: timecode is out of the timeline's range or malformed",
    start_timecode = tl:GetStartTimecode() }
end
local item = tl:InsertFusionTitleIntoTimeline(${luaString(style)})
if not item then
  return { ok = false, error = "InsertFusionTitleIntoTimeline returned nil: video track 1 may be locked", style = ${luaString(style)} }
end
local comp = item:GetFusionCompByIndex(1)
if not comp then
  return { ok = false, error = "the inserted title has no Fusion composition (unexpected)", unique_id = item:GetUniqueId() }
end
local tool_list = comp:GetToolList() or {}
local text_tool = nil
for i, tool in pairs(tool_list) do
  local ok, reg_id = pcall(function() return tool:GetAttrs().TOOLS_RegID end)
  if ok and reg_id == "TextPlus" then text_tool = tool break end
end
if not text_tool then
  return { ok = false, error = "no TextPlus tool found inside the inserted title's composition", unique_id = item:GetUniqueId(), style = ${luaString(style)} }
end
if not pcall(function() text_tool:SetInput("StyledText", ${luaString(text)}) end) then
  return { ok = false, error = "SetInput(StyledText) failed", unique_id = item:GetUniqueId() }
end
${setExtras}${durationBlock}return { ok = true, timeline = tl:GetName(), unique_id = item:GetUniqueId(), name = item:GetName(),
  style = ${luaString(style)}, start = item:GetStart(), ["end"] = item:GetEnd(), duration = item:GetDuration() }
`;
}
