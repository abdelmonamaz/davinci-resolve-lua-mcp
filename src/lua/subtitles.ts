// Phase 8 (import_subtitles), a new domain from the start: placing an .srt onto a subtitle track.
// Unmeasured in the .pyi (there is no ImportSubtitles call at all, only CreateSubtitlesFromAudio,
// which generates captions from the timeline's own audio rather than importing a file) -- measured
// live instead.
import { luaInt, luaString, NEED_TIMELINE, PRELUDE } from '../lua.js';

/**
 * import_subtitles: MediaPool:ImportMedia on the .srt itself (measured live: an .srt imports as a
 * MediaPoolItem of Type "Subtitle", the same ImportMedia call import_media already uses for any
 * other file), then MediaPool:AppendToTimeline with mediaType=3 -- an undocumented value (the .pyi
 * only lists 1=video/2=audio) that was measured live to work for subtitle placement. A fresh
 * timeline has ZERO subtitle tracks by default (unlike video/audio, which default to one each), so
 * this is the one placement tool in this codebase allowed to create its own track: when none exist
 * yet, it calls Timeline:AddTrack("subtitle") once rather than refusing outright. Measured live
 * with a 2-cue .srt: each cue becomes its OWN separate TimelineItem on the track (named after its
 * own text, e.g. "Hello world"), not one item spanning the whole range with embedded text, and
 * timed exactly to the cue's own SRT timecodes; AppendToTimeline's own return value only reports
 * one of them, so every newly placed item is instead read back with Timeline:GetItemListInTrack
 * (never the deprecated GetItemsInTrack), diffed against the track's contents captured just before
 * the import so a non-empty track's pre-existing items are never reported as newly placed.
 */
export function importSubtitlesSnippet(srtPath: string, trackIndex: number | undefined): string {
  return `${PRELUDE}${NEED_TIMELINE}local track_count = tl:GetTrackCount("subtitle") or 0
local created_track = false
if track_count == 0 then
  if not tl:AddTrack("subtitle") then
    return { ok = false, error = "AddTrack(\\"subtitle\\") returned false: could not create the timeline's first subtitle track" }
  end
  track_count = 1
  created_track = true
end
local track_index = ${trackIndex === undefined ? 1 : luaInt(trackIndex)}
if track_index > track_count then
  return { ok = false, error = "subtitle track " .. track_index .. " does not exist: the timeline has " .. track_count .. " subtitle track(s); add one in Resolve first, or omit track_index to use the first",
    track_count = track_count, created_track = created_track }
end
local mp = project:GetMediaPool()
local srt_path = ${luaString(srtPath)}
local imported = mp:ImportMedia({ srt_path }) or {}
if #imported == 0 then
  return { ok = false, error = "ImportMedia returned no items for " .. srt_path .. " (not a valid subtitle file?)" }
end
local clip = imported[1]
local before = {}
local before_list = tl:GetItemListInTrack("subtitle", track_index) or {}
for i = 1, #before_list do before[before_list[i]:GetUniqueId()] = true end
local added = mp:AppendToTimeline({ { mediaPoolItem = clip, trackIndex = track_index, mediaType = 3 } }) or {}
if #added == 0 then
  return { ok = false, error = "AppendToTimeline returned no items: check that the file parsed as a subtitle clip (Media Pool Type should read \\"Subtitle\\")" }
end
local after_list = tl:GetItemListInTrack("subtitle", track_index) or {}
local placed = {}
for i = 1, #after_list do
  local it = after_list[i]
  if not before[it:GetUniqueId()] then
    placed[#placed + 1] = { name = it:GetName(), start = it:GetStart(), ["end"] = it:GetEnd(), duration = it:GetDuration() }
  end
end
return { ok = true, timeline = tl:GetName(), track_index = track_index, created_track = created_track,
  srt_media_name = clip:GetName(), cues_placed = #placed, items = placed }
`;
}
