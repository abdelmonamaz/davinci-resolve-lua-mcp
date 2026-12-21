// Phase 7 (add_music), a new domain from the start: placing prepared audio onto an audio track,
// unrelated to any video-track placement mechanism already in this codebase.
import { luaInt, luaNumber, luaString, NEED_TIMELINE, PRELUDE } from '../lua.js';

/**
 * add_music: MediaPool:AppendToTimeline onto an audio track that must already exist, with
 * mediaType=2 in the clipInfo (per the .pyi's AppendClipInfo: "1 - Video only, 2 - Audio only",
 * never documented as required elsewhere but needed here so the item cannot be mistaken for a
 * video-track placement). Measured live on a scratch timeline with a short system .wav: with
 * mediaType=2 the item lands on the requested audio track exactly like a video append (after
 * whatever is already on that track, when no move is requested); the appended item's
 * TimelineItem:SetStart/SetEnd then behave identically to a video item's, including the same
 * forward/backward bound-ordering rule add_overlay already documents (each bound can only be
 * asked to grow past the item's current OTHER bound, never its own just-set value). Unlike
 * add_overlay, start_frame is optional and there is no duration_frames at all: when a position is
 * given, the move preserves the clip's own natural duration (captured right after append) rather
 * than trimming it, since prepare_music ([B]) already fades/trims the file to the length it
 * should have -- this tool's job is only placement, never resizing.
 */
export function addMusicSnippet(mediaUniqueId: string, trackIndex: number, startFrame: number | undefined): string {
  const move =
    startFrame === undefined
      ? ''
      : `local duration = item:GetDuration()
local new_start, new_end = ${luaNumber(startFrame)}, ${luaNumber(startFrame)} + duration
local cur_end = item:GetEnd()
local function move_fail(call, detail)
  return { ok = false, error = call .. " returned false: " .. detail, unique_id = item:GetUniqueId(),
    landed_at = { start = item:GetStart(), ["end"] = item:GetEnd() } }
end
if new_start >= cur_end then
  if not item:SetEnd(new_end) then return move_fail("SetEnd", "the requested position is invalid") end
  if not item:SetStart(new_start) then return move_fail("SetStart", "the requested position is invalid") end
else
  if not item:SetStart(new_start) then return move_fail("SetStart", "the requested position is invalid") end
  if not item:SetEnd(new_end) then return move_fail("SetEnd", "the requested position is invalid") end
end
`;
  return `${PRELUDE}${NEED_TIMELINE}local track_index = ${luaInt(trackIndex)}
local track_count = tl:GetTrackCount("audio") or 0
if track_index > track_count then
  return { ok = false, error = "audio track " .. track_index .. " does not exist: the timeline has " .. track_count .. " audio track(s); add one in Resolve first",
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
local added = mp:AppendToTimeline({ { mediaPoolItem = media_item, trackIndex = track_index, mediaType = 2 } }) or {}
if #added == 0 then
  return { ok = false, error = "AppendToTimeline returned no items: check that the media pool item has an audio stream" }
end
local item = added[1]
${move}return { ok = true, timeline = tl:GetName(), track_index = track_index, unique_id = item:GetUniqueId(), name = item:GetName(),
  start = item:GetStart(), ["end"] = item:GetEnd(), duration = item:GetDuration() }
`;
}
