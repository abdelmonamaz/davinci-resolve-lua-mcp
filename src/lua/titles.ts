// Phase 6 (Fusion titles, logo placement), split out of lua.ts from the start to keep that file
// under its self-imposed line cap (CLAUDE.md), the same pattern Phase 5's src/lua/color.ts used.
import { luaInt, luaNumber, luaString, NEED_TIMELINE, PRELUDE } from '../lua.js';

export type LogoCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';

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

/**
 * add_logo: MediaPool:AppendToTimeline onto a video track that must already exist (never
 * AddTrack, same reasoning as add_overlay), moved into place with SetStart/SetEnd (same
 * grow-the-other-bound-only ordering add_overlay uses), then positioned with Pan/Tilt/ZoomX/ZoomY
 * and forced to Scaling=Fit (2, measured in SCALE_MODES) so the placement math below holds.
 *
 * Measured live (docs/api-inventory.md, Phase 6) rather than assumed:
 * - With Scaling=Fit, ZoomX=ZoomY=zoom, Pan=0, Tilt=0, a media item's FULL native canvas (not its
 *   visible content — Resolve does not know about transparent padding inside the asset) is scaled
 *   by `min(timelineW/assetW, timelineH/assetH) * zoom` and centred in the frame. Verified
 *   pixel-for-pixel: a 512x512 PNG with visible content occupying 448x429 of that canvas, placed
 *   on a 1920x1080 timeline at zoom=1, rendered the visible content at exactly 945x905 px
 *   (448*(1080/512) and 429*(1080/512), i.e. height-constrained fit) — decoded from a captured
 *   still with a throwaway PNG reader, not eyeballed.
 * - Pan is pixels right of centre, Tilt is pixels UP from centre (confirmed visually: a clip
 *   rendered with a large positive Tilt moved toward the top of frame, a large positive Pan moved
 *   it toward the right — the .pyi only documents the pixel magnitude range, not the sign).
 * - width_pct is solved for the zoom that makes the asset's own native width (not its visible
 *   content, which Resolve has no way to know) render at that fraction of the timeline's width;
 *   a logo PNG with a lot of built-in transparent padding will look smaller than width_pct implies.
 * corner positions the CENTRE of the rendered asset at (timelineHalf - margin - renderedHalf) from
 * the frame centre on each axis, so margin_pct is measured to the asset's own edge, not to the
 * visible content inside it, for the same reason.
 */
export function addLogoSnippet(
  mediaUniqueId: string,
  trackIndex: number,
  corner: LogoCorner,
  marginPct: number,
  widthPct: number,
  opacity: number,
  range?: { startFrame: number; durationFrames: number } | undefined,
): string {
  const rangeBlock =
    range !== undefined
      ? `local range_start, range_end = ${luaNumber(range.startFrame)}, ${luaNumber(range.startFrame + range.durationFrames)}`
      : `local range_start, range_end = tl:GetStartFrame(), tl:GetEndFrame()`;
  return `${PRELUDE}${NEED_TIMELINE}local track_index = ${luaInt(trackIndex)}
local track_count = tl:GetTrackCount("video") or 0
if track_index > track_count then
  return { ok = false, error = "video track " .. track_index .. " does not exist: the timeline has " .. track_count .. " video track(s); add one in Resolve first",
    track_count = track_count }
end
local mp = project:GetMediaPool()
local wanted_id = ${luaString(mediaUniqueId)}
local function find_item(folder, id)
  local clips = folder:GetClipList() or {}
  for i = 1, #clips do
    if clips[i]:GetUniqueId() == id then return clips[i] end
  end
  local subs = folder:GetSubFolderList() or {}
  for i = 1, #subs do
    local found = find_item(subs[i], id)
    if found then return found end
  end
  return nil
end
local media_item = find_item(mp:GetRootFolder(), wanted_id)
if not media_item then return { ok = false, error = "media pool item not found by unique_id: " .. wanted_id } end
local res = media_item:GetClipProperty("Resolution") or ""
local asset_w, asset_h = res:match("^(%d+)x(%d+)$")
asset_w, asset_h = tonumber(asset_w), tonumber(asset_h)
if not asset_w or not asset_h or asset_w <= 0 or asset_h <= 0 then
  return { ok = false, error = "could not parse a WxH Resolution clip property: got " .. tostring(res) }
end
local settings = tl:GetSettings() or {}
local timeline_w, timeline_h = n(settings.timelineResolutionWidth), n(settings.timelineResolutionHeight)
if not timeline_w or not timeline_h or timeline_w <= 0 or timeline_h <= 0 then
  return { ok = false, error = "could not read the timeline's resolution" }
end
local fit_scale = math.min(timeline_w / asset_w, timeline_h / asset_h)
local target_render_w = ${luaNumber(widthPct)} / 100 * timeline_w
local zoom = target_render_w / (asset_w * fit_scale)
local rendered_w = asset_w * fit_scale * zoom
local rendered_h = asset_h * fit_scale * zoom
local margin_x = ${luaNumber(marginPct)} / 100 * timeline_w
local margin_y = ${luaNumber(marginPct)} / 100 * timeline_h
local slot_x = timeline_w / 2 - margin_x - rendered_w / 2
local slot_y = timeline_h / 2 - margin_y - rendered_h / 2
local corner = ${luaString(corner)}
local pan, tilt = 0, 0
if corner == "top-left" then pan, tilt = -slot_x, slot_y
elseif corner == "top-right" then pan, tilt = slot_x, slot_y
elseif corner == "bottom-left" then pan, tilt = -slot_x, -slot_y
elseif corner == "bottom-right" then pan, tilt = slot_x, -slot_y
end
local added = mp:AppendToTimeline({ { mediaPoolItem = media_item, trackIndex = track_index } }) or {}
if #added == 0 then
  return { ok = false, error = "AppendToTimeline returned no items: check that the media pool item supports video" }
end
local item = added[1]
${rangeBlock}
local cur_end = item:GetEnd()
local function move_fail(call, detail)
  return { ok = false, error = call .. " returned false: " .. detail, unique_id = item:GetUniqueId(),
    landed_at = { start = item:GetStart(), ["end"] = item:GetEnd() } }
end
if range_start >= cur_end then
  if not item:SetEnd(range_end) then return move_fail("SetEnd", "the requested range is invalid") end
  if not item:SetStart(range_start) then return move_fail("SetStart", "the requested range is invalid") end
else
  if not item:SetStart(range_start) then return move_fail("SetStart", "the requested range is invalid") end
  if not item:SetEnd(range_end) then return move_fail("SetEnd", "the requested range is invalid") end
end
local requested = { Scaling = 2, ZoomX = zoom, ZoomY = zoom, Pan = pan, Tilt = tilt,
  CompositeEnabled = true, CompositeMode = 0, Opacity = ${luaNumber(opacity)} }
if not item:SetProperties(requested) then
  return { ok = false, error = "SetProperties returned false after placement", unique_id = item:GetUniqueId(),
    start = item:GetStart(), ["end"] = item:GetEnd() }
end
return { ok = true, timeline = tl:GetName(), track_index = track_index, unique_id = item:GetUniqueId(), name = item:GetName(),
  start = item:GetStart(), ["end"] = item:GetEnd(), duration = item:GetDuration(),
  zoom = zoom, pan = pan, tilt = tilt, rendered_width = rendered_w, rendered_height = rendered_h,
  properties = item:GetProperties() or {} }
`;
}
