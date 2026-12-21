// Phase 9 (list_render_presets, render_for_platform, render_review), a new domain from the start:
// delivery rendering, built on the same LoadRenderPreset/SetRenderSettings/AddRenderJob/
// StartRendering/GetRenderJobList mechanism render_current_timeline (in ../lua.ts) already uses and
// has already measured working.
import { luaInt, luaString, NEED_TIMELINE, PRELUDE } from '../lua.js';

export type Platform = 'youtube_16x9' | 'youtube_4k' | 'instagram_reel_9x16' | 'tiktok_9x16' | 'instagram_4x5' | 'master';

/**
 * Measured live (a real timeline with content; AddRenderJob returns no id at all on an empty one,
 * e.g. the bridge's own RLB_channel -- a first, unrelated surprise this tool's own live smoke test
 * ran into): none of Resolve's built-in presets size the output to the plan's platform in its
 * name. "YouTube - 1080p" and "TikTok - 1080p" both render 1920x1080 (landscape) unless told
 * otherwise -- there is no vertical preset at all for TikTok, Instagram Reels or Instagram 4:5.
 * An explicit SetRenderSettings({FormatWidth=..., FormatHeight=...}) issued right after loading
 * any preset reliably overrides it (measured: 1080x1920 took effect over "H.264 Master"'s default).
 * So every platform here gets an explicit width/height instead of trusting the preset name;
 * "master" is the one platform left at the preset's own native resolution, since a master export
 * should match the project, not be forced to a delivery size. The preset choice itself -- closest
 * built-in match, since Resolve ships nothing specific to Instagram -- is this project's own
 * judgement call, not a measured fact, and is called out as such in render_for_platform's own
 * description.
 */
export const PLATFORM_PRESETS: Record<Platform, { preset: string; width?: number; height?: number }> = {
  youtube_16x9: { preset: 'YouTube - 1080p', width: 1920, height: 1080 },
  youtube_4k: { preset: 'YouTube - 2160p', width: 3840, height: 2160 },
  instagram_reel_9x16: { preset: 'TikTok - 1080p', width: 1080, height: 1920 },
  tiktok_9x16: { preset: 'TikTok - 1080p', width: 1080, height: 1920 },
  instagram_4x5: { preset: 'TikTok - 1080p', width: 1080, height: 1350 },
  master: { preset: 'ProRes 422 HQ' },
};

/** list_render_presets: Project:GetRenderPresetList(), the same call render_current_timeline's own optional preset already validates against. */
export function listRenderPresetsSnippet(): string {
  return `${PRELUDE}local presets = project:GetRenderPresetList() or {}
return { ok = true, presets = presets, count = #presets }
`;
}

/**
 * render_for_platform: loads the platform's closest built-in preset, forces FormatWidth/
 * FormatHeight for every platform but "master" (see PLATFORM_PRESETS' doc comment), sets
 * TargetDir/CustomName, then AddRenderJob + StartRendering -- the exact sequence
 * render_current_timeline already uses. Returns as soon as rendering starts; poll
 * get_render_status for progress, the same as render_current_timeline.
 */
export function renderForPlatformSnippet(platform: Platform, outputDir: string, filename: string): string {
  const { preset, width, height } = PLATFORM_PRESETS[platform];
  const overrideBlock =
    width === undefined
      ? ''
      : `local format_w, format_h = ${luaInt(width)}, ${luaInt(height as number)}
if not project:SetRenderSettings({ FormatWidth = format_w, FormatHeight = format_h }) then
  return { ok = false, error = "SetRenderSettings returned false while forcing " .. format_w .. "x" .. format_h }
end
`;
  return `${PRELUDE}${NEED_TIMELINE}local preset = ${luaString(preset)}
local presets = project:GetRenderPresetList() or {}
local found = false
for i = 1, #presets do if presets[i] == preset then found = true end end
if not found then return { ok = false, error = "render preset " .. preset .. " is not installed on this Resolve build", presets = presets } end
if not project:LoadRenderPreset(preset) then return { ok = false, error = "LoadRenderPreset returned false for " .. preset } end
${overrideBlock}if not project:SetRenderSettings({ TargetDir = ${luaString(outputDir)}, CustomName = ${luaString(filename)} }) then
  return { ok = false, error = "SetRenderSettings returned false: Resolve rejected TargetDir or CustomName" }
end
local job_id = project:AddRenderJob()
if type(job_id) ~= "string" or #job_id == 0 then
  return { ok = false, error = "AddRenderJob returned no job id: check that the Deliver page has a valid render setup for this timeline (an empty timeline refuses outright)" }
end
if not project:StartRendering({ job_id }, false) then
  return { ok = false, error = "StartRendering returned false; the job stays queued", job_id = job_id }
end
local jobs = project:GetRenderJobList() or {}
local job = nil
for i = 1, #jobs do if jobs[i].JobId == job_id then job = jobs[i] end end
return { ok = true, timeline = tl:GetName(), platform = ${luaString(platform)}, preset = preset, job_id = job_id, job = job,
  format_codec = project:GetCurrentRenderFormatAndCodec(), rendering_in_progress = project:IsRenderingInProgress() }
`;
}

/**
 * render_review: a fast, low-resolution render for human review (the plan's own "540p" default).
 * Loads "H.264 Master" when installed (a fast codec, appropriate for a throwaway review render;
 * silently skipped if this Resolve build doesn't have it, rather than refusing), scales the
 * timeline's own current resolution (Project:GetSettings()'s timelineResolutionWidth/Height,
 * measured elsewhere to come back as strings, hence tonumber()) down to the requested height,
 * preserving aspect ratio and rounding both dimensions to the nearest even number the same way
 * set_cinematic_crop already does (codecs generally want even dimensions).
 */
export function renderReviewSnippet(outputDir: string, filename: string, targetHeight: number): string {
  return `${PRELUDE}${NEED_TIMELINE}local presets = project:GetRenderPresetList() or {}
local has_h264_master = false
for i = 1, #presets do if presets[i] == "H.264 Master" then has_h264_master = true end end
if has_h264_master then
  if not project:LoadRenderPreset("H.264 Master") then
    return { ok = false, error = "LoadRenderPreset returned false for H.264 Master" }
  end
end
local settings = project:GetSettings() or {}
local orig_w = tonumber(settings["timelineResolutionWidth"]) or 1920
local orig_h = tonumber(settings["timelineResolutionHeight"]) or 1080
local target_h = ${luaInt(targetHeight)}
local target_w = math.floor(orig_w * target_h / orig_h / 2 + 0.5) * 2
local target_h_even = math.floor(target_h / 2 + 0.5) * 2
if not project:SetRenderSettings({ FormatWidth = target_w, FormatHeight = target_h_even }) then
  return { ok = false, error = "SetRenderSettings returned false while forcing the review resolution" }
end
if not project:SetRenderSettings({ TargetDir = ${luaString(outputDir)}, CustomName = ${luaString(filename)} }) then
  return { ok = false, error = "SetRenderSettings returned false: Resolve rejected TargetDir or CustomName" }
end
local job_id = project:AddRenderJob()
if type(job_id) ~= "string" or #job_id == 0 then
  return { ok = false, error = "AddRenderJob returned no job id: check that the Deliver page has a valid render setup for this timeline (an empty timeline refuses outright)" }
end
if not project:StartRendering({ job_id }, false) then
  return { ok = false, error = "StartRendering returned false; the job stays queued", job_id = job_id }
end
local jobs = project:GetRenderJobList() or {}
local job = nil
for i = 1, #jobs do if jobs[i].JobId == job_id then job = jobs[i] end end
return { ok = true, timeline = tl:GetName(), target_width = target_w, target_height = target_h_even, job_id = job_id, job = job,
  format_codec = project:GetCurrentRenderFormatAndCodec(), rendering_in_progress = project:IsRenderingInProgress() }
`;
}
