# rtsp-lab

A starter built on [Vitesse](https://github.com/antfu-collective/vitesse) (Vue 3 + Vite + TypeScript) for viewing RTSP streams in the browser.

At the top center of every page is the header (layout `src/layouts/default.vue`): the **Rtsp-lab** title (a link to the home page `/`, which serves as the Main menu item) with the current version in a `<sup>` tag (the version comes from `package.json`; clicking it opens the versions page), followed by the menu **Streams | Options | Endpoints | Config | Stats | About**.

Routes: `Main` — `/` (stream slider + video and sound activity timeline), `Streams` — `/streams` (stream editor and RTSP preview), `Options` — `/options` (motion and sound thresholds and sender mail), `Endpoints` — `/endpoints` (WebDAV connection settings and notification email), `Config` — `/config` (JSON storage), `Stats` — `/stats` (local storage statistics), `About` — `/about` (a short overview of the app), `Versions` — `/versions` (release history from `CHANGELOG.md`, not in the menu — opened by clicking the version in the header).

## Versions (`/versions`, `/about`)

- `CHANGELOG.md` follows Keep a Changelog; the project version is SemVer in `package.json` (`1.0.0` → `1.1.0` → …), releases correspond to `vX.Y.Z` tags and GitHub Releases.
- `scripts/sync-version.mjs` reads `package.json` and `CHANGELOG.md` and generates `src/generated/app-version.ts` (`APP_VERSION`, `CHANGELOG`); it runs before `pnpm dev` and `pnpm build`, and manually via `pnpm sync-version`. If `CHANGELOG.md` has no section for the current version from `package.json`, the script exits with an error.
- The `/versions` page shows the current version, author, date and a feed of the latest **10** releases with sections and change lists (a "current" badge on the active version); if there are older releases, a link "Older versions on GitHub →" leads to the GitHub releases page.
- The `/about` page is a short overview of the app, with the author link (`Author: Andylife`) pointing to Telegram `@Andysmoon`.

## Main (`src/pages/index.vue`)

The home page shows the streams from storage (as edited in Streams) as a **horizontal slider**:

- slides are navigated with the `‹` / `›` arrows and dot indicators above the slide (wrapping around); the track moves with a smooth `translateX` animation;
- each slide contains a video window and a caption: number, optional stream `title` (shown above the source when set), `source`, `quality` and an audio icon: 🔈 — audio on, 🔇 — off (`title`/`aria-label` "Audio: on/off");
- the video always has `width: 100%` of its box and keeps the stream's natural aspect ratio (`height: auto`); the slider height follows the active slide, so it changes when switching slides;
- if a stream has a saved `crop` (`{ x, y, w, h }` as fractions of the frame), the slider shows only that area: the box gets the aspect ratio of the area and the `<video>` stays `width: 100%` of it; in Chromium the crop is applied with CSS `object-view-box: inset(...)`, other browsers use a transform-based fallback (client-side crop, the relay is not involved); without `crop` the whole frame is shown;
- the stream is **not started automatically**: the **▶︎ Play** button sits in the slide caption next to the audio icon, and the relay stream starts only after clicking it (also used to retry after an error). While the stream is connecting/playing, the same place shows a red **⏹︎ Stop** button that stops playback and releases the camera. Switching slides, changing the stream list/settings, or leaving the page also stops the running relay stream and returns to the Play button — so only streams you explicitly start use RTSP sessions. While a live HLS stream is playing, the background monitor (and its in-RAM ring recording) for the same source is paused to free the camera's RTSP session for playback; it resumes automatically after playback stops. This lets single-session cameras work with the app (the timeline status shows "Paused while viewing");
- if a stream fails to start, an error is shown in the slide window; if storage is empty, there is a hint to add streams in Streams.

Below the slider is the **activity timeline** (`src/components/ActivityTimeline.vue`) with two synchronized heatmap rows — **Video** (frame change) and **Audio** (audio level):

- the timeline covers the **whole current day** (00:00–24:00 local time); the header shows the date and a live clock in one teal active-menu-style badge (`DD.MM.YYYY HH:MM:SS`), with one aggregated score per minute (maximum within the minute), an hourly time axis and a "now" marker;
- the strips span the full width of the panel; the `Video` / `Audio` labels are overlaid on the left edge, and the heatmaps continue underneath them;
- the `low … high` color legend sits in the panel header above the timeline, next to a `?` help icon. Hovering/focusing `?` shows a dark multiline tooltip (like the chart hover tooltip) with the same information split into lines: Today, zoom/scroll hints, current video/audio thresholds (plus audio off/no audio), and the clip-interval hint;
- horizontal scrolling with the mouse wheel or grab-and-drag on the timeline itself (no separate scrollbar); **Ctrl + mouse wheel** zooms the time scale (0.5–8 px/min, default 2) while keeping the time under the cursor in place, with adaptive axis ticks; hover tooltip with time, video activity and audio level (percent and dB);
- colors go from dark/teal (calm) through green/yellow to red; video scores at or above `sensitivity` are highlighted as motion, audio scores at or above `soundThreshold` as sound;
- between the Video and Audio rows there is a thin **clip strip**: recorded clip intervals are drawn as red bars without icons under the Video row; clicking an interval opens a modal window with a video player (`<video>` with HTTP Range support, Esc or clicking the backdrop closes it). The strip is drawn on the same canvas and follows zoom/scroll;
- the view follows the current time automatically until you scroll away;
- below the timeline is a thin **day overview strip** spanning 100% of the width: a compressed whole-day heatmap combining video and audio activity, with a viewport window showing which part of the day is visible. Click or drag on the overview to scroll the main timeline;
- the status dot shows the background monitor state (Monitoring / Connecting… / Monitor offline / Not monitored); sources without an audio track show "no audio" and an empty audio row. Streams with `audio: "off"` in the Streams page show "audio off" — new audio points are not recorded, but previously saved audio history remains visible on the timeline (tooltips show its values for past minutes and "audio off" only for minutes without recorded sound).

Below the activity timeline is the history block (`src/components/HistoryTimeline.vue`), which **shows all streams combined by default**. In the header, right after `Calendar YYYY`, there is a second dropdown in the same style — `All streams ▾` — to filter the calendar, events and period deletion by a specific stream (options use the stream `title` or `Stream #N`; RTSP URLs are not shown). When `All streams` is selected, a hint below the header reads `Showing all streams combined (N streams)` so it is clear that the data is not limited to the active slide.

Both sections below live in **one visually merged bordered block** (calendar on top, events underneath, without a border/gap between them):

1. **Calendar** — a centered GitHub-style year grid (weeks × weekdays, month labels on top) laid out with CSS Grid and an integer pixel cell size so every cell has identical dimensions; weekday labels are right-aligned with a larger gap to the grid. The header shows `Calendar YYYY` as a dropdown with the last 6 years; there is no separate year column. Day cells alternate two gray shades by month so month boundaries are visible; days with clips are colored on a single teal scale by the number of clip recordings (threshold exceedances) that started on that day. Hovering a non-future day highlights the cell (slightly brighter) and shows the date **with the weekday**, clip count, total clip duration and maximum video activity. Future days look the same as other days of the month but cannot be clicked/selected. Clicking a past/today day selects it and refreshes only the events block below (the previous events stay visible until the new day loads); the selected day gets an inset teal border, today an amber inset marker, and days outside the clip retention window are dimmed. Weekday labels show all seven days, right-aligned, and month titles are right-aligned to their last week column. Years with no data are shown as an empty grid.
2. **Events** — the selected day's event feed, newest first, rendered as a vertical timeline whose dots align with the top edge of the thumbnails: each event has a small screenshot thumbnail of the clip (with a video icon in the top-right corner and a speaker icon in the bottom-right corner when the recording has audio; click opens the modal video player and starts playback automatically), one metadata line `Source · HH:MM:SS · duration` (the stream's `title` if set, otherwise `Stream #N`), plus an icon-only **Delete** button next to the clip. At the bottom of the feed is a **Delete for period…** button: it opens a dialog to choose From/To dates, then asks for confirmation before deleting all clips matching the current stream filter (the selected stream, or all streams when `All streams` is active) in that period. Currently events are video clips; the API (`type: "video"`) is structured to add sound and WebDAV-upload events later.

The shared playback logic (POST `/api/streams`, hls.js, stats polling, stop/cancel) lives in the `src/composables/useStreamPlayer.ts` composable and is used by both Main and Streams.

## Streams (`src/pages/streams.vue`)

- The **Streams** block is a list of streams from storage; when the list is not empty and no stream is open, the hint "Select a stream to edit" is shown in the header to the right of the stream count: number, optional stream `title` (shown above the source), `source` (truncated to fit, full path in the `title` attribute), `quality` and an audio icon (🔈 — audio on, 🔇 — off). On the right of each stream is a red cross — delete with an "Are you sure? Yes / No" confirmation.
- **Clicking a stream row** opens the editor block and **immediately starts Play** for that stream. Clicking the already open stream again closes the block and stops playback; clicking another stream switches the block to it (the previous stream stops, the new one starts immediately).
- The **"+"** button opens (and closes) the add form: **Title** (optional, max 150 characters), **Source** (`rtsp://...` URL) and **Quality** (`low` / `middle` / `high` list with bitrate hints) fields, with an **Add** button to the right of Quality that validates the URL and adds the stream to storage. While the add form is open, the whole editor block below it is hidden (playback stops); clicking a stream row closes the form.
- Below the control panel, when a stream is open, are the **Title** and **Source** fields and the **Save** button. Title, Source, Quality, Audio and Crop only change the draft (the stream and storage are untouched until **Save** is pressed; Enter in the Title/Source field also saves). Save validates the URL, writes `title` / `source` / `quality` / `audio` / `crop` to storage and, if the stream is playing, seamlessly restarts it with the new values; without changes the Save button is disabled. Clicking the open stream (closing the block) or opening the "+" form discards the unsaved draft.
- **Crop** (the button after Audio, enabled during playback) turns on an editable crop area over the video: a frame with 8 round handles (corners and side midpoints) — it can be dragged by its middle and resized by the handles (minimum 5% of the frame, staying within bounds). Darkening around the area shows which part of the frame will appear in the slider. The coordinates `{ x, y, w, h }` (fractions of the frame 0..1, rounded to 4 decimal places) are written to the draft and saved to `crop` by the **Save** button.
- If a stream already has a saved `crop`, then when the stream is opened (clicking the row) the crop frame is **shown immediately** over the video (as soon as playback starts). If cropping is not needed, releasing the **Crop** button (or the ✕ cross on the video) removes it at once: `crop` becomes `null` in storage without pressing Save, and the slider shows the whole frame again. Turning Crop on for a stream without `crop` creates a draft area (10% / 10% / 80% / 80%), which is saved by the Save button. On ⏹︎ the frame is hidden along with the video and returns on the next ▶︎ if the Crop mode was not released. The video itself in Streams is not cropped — the area is applied only in the slider on Main.
- Stream window: while the stream is not showing, a placeholder "Stream is not showing — press Play" is shown; after **▶︎** — the `<video>`.
- **Control panel** (centered between the stream window and the stats): the **▶︎** button (`aria-label="Play"`) starts the stream open in the editor (with the saved values), the **⏹︎** button (`aria-label="Stop"`) stops playback and the stream on the server (ffmpeg terminates, the camera is released); the placeholder "Stream is not showing — press Play" appears in the stream window.
- In the control panel after ▶︎/⏹︎, always (while the block is open — both during playback and after ⏹︎) the quality button showing the selected profile — **Low** / **Middle** / **High** (clicking opens the `low | middle | high` list) — the audio button **🔈** (on) / **🔇** (off) and the **Crop** button (cropping, enabled during playback) are shown. Choosing quality/audio changes the draft; it is applied by the **Save** button.
- **Audio: off** — audio is not included in HLS (ffmpeg receives `-an`), and the info panel says "Audio: disabled (source: …)". For new streams Audio defaults to `on`.
- The **Stream info** block is shown only during playback; after ⏹︎ it is hidden (the "Playing / Disabled" status is not shown), while the control panel with ▶︎, Quality and Audio remains.
- Technical details: resolution (for transcoded streams — including scaling, `source → output`), video codec with profile (and a transcode note), frames/s, quality (which profile is applied), bitrate (measured from HLS segments, updated every 2 s; for transcoded streams — plus the source bitrate from ffprobe, if known), audio codec with sample rate and channel count (or "disabled"), transport.

### Quality and transcoding

`quality` from storage is passed to the relay when **Play** is pressed (`POST /api/streams { url, quality, audio }`) and sets encoding parameters for **transcoded** streams (HEVC, MPEG-4, MJPEG, etc.):

| quality  | frame width   | video bitrate (target / maxrate) | AAC audio |
| -------- | ------------- | -------------------------------- | --------- |
| `low`    | up to 640 px  | 400 kbps / 480 kbps              | 48 kbps   |
| `middle` | up to 960 px  | 1 Mbps / 1.2 Mbps                | 64 kbps   |
| `high`   | up to 1280 px | 2 Mbps / 2.4 Mbps                | 96 kbps   |

- H.264 streams are copied untouched (`-c:v copy`), so `quality` does not affect them — the info panel says so; their audio is still transcoded to AAC (the audio bitrate comes from the profile).
- An unknown or empty `quality` value uses the defaults (up to 1280 px, no explicit bitrate limit, 64 kbps audio).
- Profile parameters are defined in the `QUALITY_PROFILES` constant in `server/relay.mjs`.
- `audio`: `on` (default) or `off`; with `off` the audio track is not included in HLS (the API response has `audio.enabled: false`). Works for both H.264 copy and transcoded streams.

### Seamless switching (Save with new Quality / Audio / Source)

- The stream window (both in Streams and in the Main slider) uses the video's natural aspect ratio — no fixed `aspect-ratio`: the width equals the column width, and the height is derived from the stream's aspect ratio (for example, 640×720 gives a tall portrait block without black bars on the sides). The "Connecting to stream…" / "Stream is not showing" placeholders are compact blocks with vertical padding (`py-24`), so when a stream starts the height grows to its natural size.
- During seamless switching (Save), the `<video>` is not unmounted, and the stream's aspect ratio is preserved when quality/audio change (`scale` scaling does not change the aspect ratio), so the window does not "jump".
- When **Save** is pressed with new **Quality** / **Audio** / **Source** during playback, the old stream keeps playing while the relay prepares the new one: a translucent "Switching…" overlay with a spinner appears over the video, while the control panel buttons and the info block remain in place (the info is slightly dimmed). Once the new stream is ready and starts playing, the overlay disappears. If the switch fails, the old stream keeps playing and the error is shown as text.
- In `useStreamPlayer` this is handled by the `switching` flag and the `start(link, quality, audio, seamless = true)` parameter: the old stream is destroyed only after a successful relay response to the new request.

## Config (`src/pages/config.vue`)

A textarea with the storage as JSON — **read-only** (you can select and copy, there is no editing in the textarea itself). The content updates automatically when Streams changes. Below it are three icon-only buttons:

- **Copy to clipboard** (`i-carbon-copy-to-clipboard`) — copies the JSON text to the clipboard (`navigator.clipboard.writeText`, with a `document.execCommand('copy')` fallback for non-secure HTTP pages); shows a short status notice.
- **Show QR code** (`i-carbon-qr-code`) — generates a QR code from the JSON with `qrcode-generator` and shows it in a modal dialog (white background for scanning). If the JSON is larger than the QR capacity (~2953 bytes at error-correction level L), an error notice explains that it is too large.
- **Import from clipboard** (`i-carbon-paste`) — reads JSON from the clipboard, validates/normalizes it with `parseStorage` and replaces the current config in the store (which syncs it to the server and localStorage). On non-secure HTTP pages, where browsers block `navigator.clipboard.readText`, a fallback dialog opens asking to paste the JSON (`Ctrl+V`) and press Import.

```json
{
  "streams": [
    {
      "title": "Front door",
      "source": "rtsp://nnnnn:xxxxx@192.168.0.138:554/cam/realmonitor?channel=1&stream=1",
      "quality": "middle",
      "audio": "on",
      "crop": null
    },
    {
      "source": "rtsp://nnnnn:xxxxx@192.168.0.142:554/cam/realmonitor?channel=1&stream=1",
      "quality": "low",
      "audio": "off",
      "crop": {
        "x": 0.1,
        "y": 0.1,
        "w": 0.8,
        "h": 0.8
      }
    }
  ],
  "sensitivity": 10,
  "soundThreshold": 30,
  "clipThreshold": 60,
  "clipReleaseThreshold": 40,
  "clipHoldSec": 5,
  "clipMinSec": 3,
  "clipPreRollSec": 5,
  "clipRetentionDays": 30,
  "clipStorageLimitGb": 30,
  "endpoints": [
    {
      "type": "webdav",
      "enabled": false,
      "url": "",
      "username": "",
      "password": "",
      "remotePath": ""
    },
    {
      "type": "email",
      "email": ""
    }
  ],
  "senderMail": {
    "enabled": false,
    "smtpHost": "",
    "smtpPort": 587,
    "secure": false,
    "username": "",
    "password": "",
    "from": ""
  }
}
```

The same JSON is stored in two places: the **server config** (SQLite table `config`, exposed via `GET/PUT /api/config`) is the source of truth, and the browser keeps a copy in `localStorage` under the `rtsp-lab:storage` key (`src/stores/storage.ts`) as a cache. `src/composables/useConfigSync.ts` (called from the default layout) loads the server config on page start — a fresh browser gets the saved streams from the server — and pushes any local change from Streams, Options or Endpoints back to the server with a short debounce. If the server has no config yet (first start after upgrade), the local browser config is uploaded to the server. If the saved data has no `streams`, `sensitivity`, `soundThreshold` or clip fields, they default to `[]`, `10`, `30`, `clipThreshold: 60`, `clipReleaseThreshold: 40`, `clipHoldSec: 5`, `clipMinSec: 3`, `clipPreRollSec: 5`, `clipRetentionDays: 30`, `clipStorageLimitGb: 30`, `endpoints` array with a `webdav` endpoint (`type: "webdav"`, `enabled: false`, `url`, `username`, `password`, `remotePath`) and an `email` endpoint (`type: "email"`, `email`), and a `senderMail` object (`enabled: false`, `smtpHost`, `smtpPort: 587`, `secure: false`, `username`, `password`, `from`) — the previous `webdav` / `email` objects in saved configs are migrated into `endpoints` and `senderMail`; old records with the former `"key": "none"` field are migrated to the default sensitivity; if a stream has no `title`, it becomes an empty string (max 150 characters, trimmed); if it has no `quality`, it becomes an empty string; if it has no `audio`, `"on"`; if it has no `crop`, `null` (so old records keep working); an invalid `crop` is reset to `null`, and coordinates are clamped to the frame bounds.

## Options (`src/pages/options.vue`)

- **Motion sensitivity threshold** — slider from 1% to 100% (default 10%); the value is saved immediately to storage as `sensitivity` (replacing the former `"key": "none"` field) and can be reset to the default. Frame activity is measured as the share of pixels that visibly change between consecutive frames; scores at or above this threshold are shown as motion (red) on the Main timeline.
- **Sound threshold** — slider from 1% to 100% (default 30%); saved immediately as `soundThreshold`. Sound level per second is mapped from −60 dBFS (0%) to 0 dBFS (100%); scores at or above this threshold are shown as sound (red) on the Main timeline. Lower percent means quieter sounds count; the value can be reset to the default.

The old clip recording and storage sliders were removed from Options because recording in the app is disabled (see [Recording disabled](#recording-disabled-v1190)). The legacy `clipThreshold`, `clipReleaseThreshold`, `clipHoldSec`, `clipMinSec`, `clipPreRollSec`, `clipRetentionDays` and `clipStorageLimitGb` fields are still kept in the config JSON unchanged for backward compatibility.

All sliders and reset-to-default buttons on the Options page edit a local draft only; nothing is saved to storage or sent to the server while dragging. The **Save** button at the bottom of the page applies all settings at once (including the **Sender mail** block, see below; it is disabled when there are no unsaved changes).

## Stats (`src/pages/stats.vue`)

The Stats page (`/stats`, in the header menu) polls `GET /api/stats` and shows local storage on the server:

- **Disk (host filesystem)** — free, used and total space of the filesystem where the data volume lives (the whole host disk/partition including OS, Docker images/containers and other data, not only rtsp-lab), with a usage bar;
- **Database data** — size of the SQLite database files (`activity.db` plus `-wal`/`-shm`) and row counts for `activity`, `sources` and `clips`;
- **Clips** — number of clip files, how many are recording now, total clip size, oldest/newest clip, usage against the storage limit and the retention period.

## Endpoints (`src/pages/endpoints.vue`)

Stored as the `endpoints` array in the config JSON; the page edits a local draft and applies it with the **Save** button at the bottom (same draft/Save behavior as Options). Currently two blocks:

- **WebDAV** — connection settings for cloud uploads: `enabled`, URL, remote path, username and password (`endpoints` item with `type: "webdav"`);
- **Email** — one field, `email`: the recipient address for notifications (`endpoints` item with `type: "email"`).

Currently settings only (upload and sending logic come later).

### Sender mail (in Options)

The **Sender mail** block at the end of the Options page holds outgoing SMTP settings: `enabled`, SMTP host, SMTP port (default 587), `secure` (TLS/SSL SMTPS, usually port 465), username, password and From address. It is stored in the config JSON as `senderMail` and applied together with the other Options by **Save**.

## Activity, sound and background monitoring

### Recording disabled (v1.19.0)

The app no longer records video or clips: background monitors only analyze the stream for video activity and sound level (raw 64×36 frames + PCM audio to pipes). There is no encoded segment output, no in-RAM ring buffer, no clip concatenation/validation/thumbnailing, and no retention or storage-limit deletion of clips. `CLIP_RING_DIR` / `shm_size` were removed from `docker-compose.yml`. Old clips in `DATA_DIR/clips` and the legacy `clips` SQLite table are no longer used by the calendar, events, timeline or stats; the UI reads videos from the archive folder instead (see below). A separate Python script is responsible for video recording.

The timeline is fed by the relay, so monitoring works even when the browser window is closed:

- The **server config** is the source of truth for streams and thresholds. When a config is saved via `PUT /api/config`, the relay rebuilds the monitor list from the unique streams (`audio: false` when the stream has `audio: "off"` in Streams) and starts, restarts or stops monitors as needed. The stream's `crop` rectangle is passed to the relay too and used as the **ROI for video activity analysis**; if several streams share the same source, the crop of the first one is used for that source. Changing `crop` (or `audio`) restarts the monitor. Removing a stream from Streams updates the config on the server, which stops its monitor/recorder and deletes the source's activity, clips and files when no remaining stream uses that source. Previously collected points are not rewritten, so history may mix old and new ROI settings.
- For each configured source the relay runs one lightweight background ffmpeg process (after an `ffprobe` check): RTSP over TCP, all frames decoded (no keyframe skipping, so video activity is evaluated every second regardless of camera GOP), grayscale conversion, an optional crop filter `crop=iw*w:ih*h:iw*x:ih*y` when the stream has `crop` (otherwise the whole frame), `fps=1`, scaled to 64×36 raw frames for video; if the source has an audio track, the same process also outputs mono 8 kHz `s16le` PCM through an extra pipe. Every second the new frame is compared with the previous one (percentage of pixels whose brightness changed by more than 24 levels, 0–100%) and the RMS of the second of audio is mapped from −60 dBFS (0%) to 0 dBFS (100%). Sources without audio are reported as `audioStatus: "none"`; when audio is turned off for the stream in Streams, the monitor runs video-only and reports `audioStatus: "disabled"`, while the already stored sound history is kept and stays visible on the timeline — neither affects video monitoring. The audio analysis always uses the whole audio track, independent of `crop`.
- **Recording is disabled**: the monitor only outputs the analysis frame pipe and the optional audio pipe; it never writes encoded video/segments to disk or tmpfs, and no clip files or rows are created. While live HLS playback is active for a source, the monitor is paused and resumed after playback ends, so only one RTSP session is needed for monitoring and one for viewing on cameras with a 2-session limit (single-session cameras work when no other client such as the vendor app is streaming).
- **Camera archive (folder videos)**: the calendar, Events feed and the horizontal Video timeline read MP4 files from `OUTPUT_DIR` (`.env`, default `/home/andrew/projects/rtsp-lab/recordings`). Camera folders are mapped by stream index: `Stream #1` → `camera_001`, `Stream #2` → `camera_002`, etc. Each recording is stored as `camera_001/YYYY-MM-DD/HH-MM-SS_NNNN/video.mp4` with a `meta.json` sidecar (`startedAt`, `endedAt`, `durationMs`, `beginTime`, `endTime`) and a `thumb.jpg` preview; Node uses the sidecar (or the folder name / ffprobe fallback) for event times and durations. If `thumb.jpg` is missing, `GET /api/clips/:id/thumb` generates a JPEG preview on demand with ffmpeg and caches it in memory. Downloaded HEVC/MPEG-4 recordings are converted to H.264 MP4 for browser compatibility; if direct playback fails, the modal retries via `/api/clips/:id/file?transcode=1` (on-the-fly H.264 stream). `POST /api/clips` returns these folder videos for the timeline, `POST /api/calendar` counts them per day, `POST /api/events` lists them newest first, `GET /api/clips/:id/file` streams the MP4 with `Range` support, `DELETE /api/clips/:id` removes the recording folder and `POST /api/clips/delete` removes folders in a date range. `POST /api/activity` also accepts an omitted source to aggregate all streams.
- **Archive download from the camera**: clicking a calendar day while a specific stream is selected (not `All streams`) shows a centered prompt button `request to device on 12 Dec 2026` (with the clicked date) in a fixed-height field separated by lines from the calendar and Events; clicking that button calls `POST /api/archive/download` with `{ source, date }`, shows the progress bar in the same field, and after the job finishes the prompt button returns. Archive jobs are queued and run one at a time (`Queued...` while waiting); the Python transcoder uses `libx264 -preset ultrafast -threads 2 -crf 24` to keep CPU free. Archive folder scans are cached for 5 seconds and invalidated when a job finishes/deletes files, and frontend polling pauses while the browser tab is hidden. The Node server extracts host/user/password from the stream's `rtsp://` URL and spawns `python3 python-dvr/debug_archive2.py --start "YYYY-MM-DD 00:00:00" --end "YYYY-MM-DD 23:59:59" --host ... --user ... --camera N` inside the app container (`DVR_PASSWORD` passed via env). The script reads `FPS` and `OUTPUT_DIR` from the shared `.env`, lists camera recordings (`h265`/`h264`/`mpeg4`), downloads each file with `dvrip.py`, demuxes the XM DVRIP playback frames (video + G.711A audio), packs them into H.264/AAC MP4 with ffmpeg, writes `meta.json` (with `hasAudio`) and `thumb.jpg`, and deletes the downloaded source file. Existing MP4s are skipped on repeated clicks; recordings created before the `hasAudio` field are re-downloaded once so old audio-less files are replaced with recordings containing sound. The progress bar is hidden once the job finishes. Progress is reported as `PROGRESS:{...}` JSON lines on stdout and polled by the UI via `GET /api/archive/status?source=...&date=...`: below the calendar a borderless progress bar shows the percentage and status (`N/M - downloading source file from camera #K`, `N/M - transcoding to mp4`, `already exists`, `done`) with a **Stop** button on the right (`POST /api/archive/stop` kills the running Python job and hides the progress block). While a job is running, its day cell in the calendar itself also shows a small conic-gradient progress sector. The app container includes `python3` and `python-dvr/*.py`; `docker-compose.yml` bind-mounts `/home/andrew/projects/rtsp-lab/recordings` into the container at the same path.
- Points are queued in memory, merged per source/second (the maximum video/audio score within each second is kept) and flushed to **SQLite** every second (and before API queries and on shutdown); monitors retry after 5 s if the source fails, and the number of monitors is limited by `MONITOR_MAX_STREAMS` (default 8).
- Monitors and clip recorders are independent of HLS playback and of open tabs: closing the browser keeps them running, and the timeline shows the history collected in the meantime when you come back.
- **SQLite storage** lives in `<DATA_DIR>/activity.db` (default `./data/activity.db`, `/app/data/activity.db` in Docker). Tables: `config` (app config JSON), `sources` (monitored sources and audio flag), `activity` (`source_id`, `ts`, `video`, `audio` with a `(source_id, ts)` primary key and a `ts` index), `clips` (recorded clips metadata) and `events` (reserved for Stage 3 — events and notifications). Raw 1-second points are kept for `ACTIVITY_RETENTION_DAYS` (default **30 days**, fractional values allowed) and purged on startup and every 10 minutes. `POST /api/activity` supports a `from` / `to` range with a `bucket` size in seconds (the Main timeline requests the current local day with 60-second buckets and gets the maximum video/audio score per minute; ranges up to 32 days are allowed), as well as the legacy `window` parameter for raw 1-second points (up to 60 minutes). Only scores/levels and recorded clips are stored.
- The Docker compose file mounts a named volume `rtsp-lab-data` at `/app/data` (config, sources and activity history) and bind-mounts `/home/andrew/projects/rtsp-lab/recordings` at the same path inside the container for the camera archive. On the host make sure this directory exists and is writable by UID 1000 (the container runs as `node`): `sudo mkdir -p /home/andrew/projects/rtsp-lab/recordings && sudo chown 1000:1000 /home/andrew/projects/rtsp-lab/recordings`. On first start after upgrading from v1.3–v1.4, the legacy `monitor-state.json` is imported into SQLite (sources, video and audio points) and renamed to `monitor-state.json.migrated`.
- For fine-grained video activity the camera stream should have keyframes roughly once per second; with longer GOPs the frames between keyframes repeat and the video timeline is coarser.

## How it works

Browsers cannot play RTSP directly, so the project includes a lightweight Node.js + ffmpeg relay:

1. `POST /api/streams` with `{ "url": "rtsp://...", "quality": "middle", "audio": "on" }` — the relay probes the stream (`ffprobe`) and starts `ffmpeg`, which pulls the RTSP stream (over TCP) and packages it into **HLS** (`.ts` segments + `index.m3u8`) in the OS temporary directory.
   - H.264 is served without re-encoding (`-c:v copy`), other codecs (HEVC, MPEG-4, MJPEG…) are transcoded to H.264 (`libx264`, `ultrafast`) using the parameters from `quality` (width and bitrate — see the table above).
   - Audio, if present and `audio` is not `off`, is transcoded to AAC (bitrate from the `quality` profile or 64 kbps); with `audio: "off"` or no audio track, the stream has no sound.
2. The page receives `hlsUrl` and plays it via [hls.js](https://github.com/video-dev/hls.js) (or native HLS in Safari).
3. The page periodically requests `GET /api/streams/:id`: stream status and stats (bitrate is calculated from segment sizes and durations in the playlist, `stats.bitrate` in bit/s).
4. **Stop**, closing/switching a stream in the editor, deleting the open stream, leaving the page, or an idle stream (no requests for 60 s) stop ffmpeg and delete the temporary files.

Relay code: `server/relay.mjs` (shared handler for `/api/*` and `/hls/*`), `server/index.mjs` (standalone server serving `dist/` + relay on a single port).

## Running in Docker (recommended)

The image is self-contained: it includes Node 24, the built frontend (`dist/`), the relay, **ffmpeg**, **python3** and the `python-dvr` Python scripts — nothing extra needs to be installed on the host. The Dockerfile is multi-stage: build on `node:24-alpine`, runtime on `node:24-alpine` + the `ffmpeg` package + `python3`.

Ports live in two env files at the project root:

- `.env.development` — local development: `APP_PORT=3000` (Docker / standalone server), `DEV_PORT=3333` (`pnpm dev` on the host), `SQLITE_WEB_PORT=8090` (SQLite viewer), `TZ=Europe/Moscow` (container timezone) and `RESTART_POLICY=no` (containers do not auto-start with Docker Desktop/Windows); the Docker dev override with HMR runs Vite on container port 3000;
- `.env.production` — production: `APP_PORT=3010`, `APP_HOST=0.0.0.0`, `SQLITE_WEB_PORT=8091`, `TZ=Europe/Moscow` and `RESTART_POLICY=unless-stopped` (prepared for server 2, `192.168.0.140`);
- `.env` — shared Python/archive settings: `FPS = "12"` and `OUTPUT_DIR = /home/andrew/projects/rtsp-lab/recordings`.

```bash
# local development with Vite HMR → http://localhost:3000
docker compose --env-file .env.development -f docker-compose.yml -f docker-compose.dev.yml up -d --build

# local development as a production build (no HMR)
docker compose --env-file .env.development up -d --build

# production → http://localhost:3010 (or http://192.168.0.140:3010 on server 2)
docker compose --env-file .env.production up -d --build

docker compose --env-file .env.development logs -f app   # logs
docker compose --env-file .env.development down          # stop and remove the container
```

`docker-compose.dev.yml` runs the `dev-stage` image (Node + pnpm + ffmpeg + python3) and bind-mounts the source files (`src/`, `server/`, `public/`, `locales/`, `scripts/`, `python-dvr/` and config files) into `/app` while keeping `node_modules` from the image. Vite listens on `0.0.0.0:3000` inside the container, so saving any `.vue`/`.ts` file on the host updates the page at `http://localhost:3000` via HMR without rebuilding the image. The production `app` image (`production-stage`) and `--env-file .env.production` are unchanged. If `package.json` dependencies change, rebuild the dev image with `--build`.

When rebuilding an existing installation, Docker retags the local `rtsp-lab:latest` image and keeps the previous one as an untagged (dangling) image (~300 MB). Remove it after an update with `docker image prune -f` (this only removes dangling images, not tagged images or volumes); optional build-cache cleanup: `docker builder prune -f`. Check space with `docker system df` and list leftovers with `docker image ls -f dangling=true`.

- The host port is published as `${APP_PORT:-3010}:3000` and sqlite-web as `${SQLITE_WEB_PORT:-8091}:8080`: the compose defaults are the production ports `3010` / `8091`, so `docker compose up -d --build` without `--env-file` on production still starts on **3010** (and `pnpm start` / direct `node server/index.mjs` also default to `3010`). Dev explicitly passes `--env-file .env.development` to use `3000` / `8090`; change `APP_PORT` in the chosen env file or override it for a single run: `APP_PORT=3020 docker compose --env-file .env.production up -d --build`.
- The same compose file also starts **`sqlite-web`** (`rtsp-lab-sqlite-web`) on `${SQLITE_WEB_PORT:-8090}:8080` with the `rtsp-lab-data` volume mounted at `/data` and `-r activity.db` (sqlite-web read-only mode). It exposes all SQLite tables (`config`, `sources`, `activity`, `clips`, `events`), row browsing, sorting, CSV/JSON export and an SQL query tab.

### SQLite web viewer

- Dev: **http://localhost:8090** (after `docker compose --env-file .env.development up -d --build`).
- Prod: **http://192.168.0.140:8091** (after deploying with `--env-file .env.production` on server 2).
- The viewer runs read-only, so records cannot be changed or deleted from the UI; it opens the same `activity.db` that the app writes.
- Logs: `docker compose --env-file .env.development logs -f sqlite-web`; stop only the viewer: `docker compose --env-file .env.development stop sqlite-web`.
- Change the port via `SQLITE_WEB_PORT` in the env file. The database contains RTSP URLs with credentials in `sources`/`config`; the viewer has no password by default and binds to all interfaces, so use it only inside your LAN (or change the compose port to `127.0.0.1:${SQLITE_WEB_PORT}:8080` / use an SSH tunnel).
- **Timezone**: `TZ` from the env file (default `Europe/Moscow`) is passed to both containers; the app image includes `tzdata`. Timestamps in SQLite (`ts`, epoch milliseconds) are timezone-independent; SQL `datetime(ts / 1000, 'unixepoch', 'localtime')` and container logs show Moscow time.

### Resetting activity history and monitors

`PUT /api/config` with an empty stream list stops all monitors, deletes sources, activity points, events, legacy clips and clip files, and saves an empty config (a browser opening the app afterwards receives this empty config instead of re-uploading its local streams):

```bash
# dev
curl -s -X PUT http://127.0.0.1:3000/api/config \
  -H 'Content-Type: application/json' \
  -d '{"streams":[],"sensitivity":10,"soundThreshold":30}'

# prod (on 192.168.0.140, port 3010)
curl -s -X PUT http://127.0.0.1:3010/api/config \
  -H 'Content-Type: application/json' \
  -d '{"streams":[],"sensitivity":10,"soundThreshold":30}'
```

To also shrink the SQLite file physically, stop the app container, run `VACUUM` on `/app/data/activity.db` and start it again (or remove the `rtsp-lab-data` volume for a completely fresh database).

- Relay environment variables (`RTSP_TRANSPORT`, `STREAM_IDLE_TIMEOUT_MS`, `MAX_STREAMS`, `MONITOR_MAX_STREAMS`, etc.) are set in `docker-compose.yml` under `environment`; `shm_size` / `CLIP_RING_DIR` for the former clip ring buffer were removed because recording is disabled.
- Cameras on the local network are addressed by their IP (`rtsp://192.168.1.64:554/...`). An RTSP source running on the host itself is available from the container as `rtsp://host.docker.internal:8554/...` (mapped via `extra_hosts`).
- Inside the container the server always listens on `0.0.0.0:3000` (`HOST`/`PORT`); outside, the app is available on `APP_PORT` from the env file.
- App config, monitor sources and activity history are stored in SQLite at `/app/data/activity.db` inside the named volume `rtsp-lab-data` (mounted at `/app/data`), so rebuilding the container does not lose them; `ACTIVITY_RETENTION_DAYS` (default 30) controls how long raw points are kept.

## Running locally without Docker

Requires Node.js 22.22.2+ / 24.15+ and `ffmpeg` with `ffprobe` in `PATH` (paths can be overridden with `FFMPEG_PATH` and `FFPROBE_PATH`).

```bash
pnpm install      # install dependencies
pnpm dev          # dev server at http://localhost:3333 (DEV_PORT in .env.development; relay /api and /hls built in)
pnpm build        # production build to dist/
pnpm preview      # preview dist/ (relay also built in)
pnpm start        # standalone: dist/ + relay using .env.production → http://localhost:3010
pnpm sync-version # regenerate src/generated/app-version.ts from package.json and CHANGELOG.md
pnpm typecheck    # type check
pnpm lint         # ESLint
pnpm test         # Vitest
```

## Relay API

| Method   | Path                                            | Description                                                                                                                                                                                                                                                                                                                                                      |
| -------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/streams`                                  | `{ "url": "rtsp://...", "quality": "low\|middle\|high", "audio": "on\|off" }` → `{ id, hlsUrl, transport, quality, video, audio, format, stats, status }` or `{ error }`                                                                                                                                                                                         |
| `GET`    | `/api/streams/:id`                              | stream state and fresh stats (`stats.bitrate` in bit/s); `404` if the stream has stopped                                                                                                                                                                                                                                                                         |
| `DELETE` | `/api/streams/:id`                              | stop the stream and delete temporary files                                                                                                                                                                                                                                                                                                                       |
| `GET`    | `/api/streams`                                  | list of active streams                                                                                                                                                                                                                                                                                                                                           |
| `GET`    | `/api/health`                                   | `{ ok: true, streams: N, monitors: M }`                                                                                                                                                                                                                                                                                                                          |
| `GET`    | `/api/config`                                   | `{ config: { streams, sensitivity, soundThreshold, clipThreshold, clipReleaseThreshold, clipHoldSec, clipMinSec, clipPreRollSec, clipRetentionDays, clipStorageLimitGb } \| null, updatedAt }` — server config (source of truth)                                                                                                                                 |
| `PUT`    | `/api/config`                                   | `{ streams, sensitivity, soundThreshold, clipThreshold, clipReleaseThreshold, clipHoldSec, clipMinSec, clipPreRollSec, clipRetentionDays, clipStorageLimitGb }` → normalizes and saves config, rebuilds monitor list, returns `{ config, updatedAt, sources, active, max }`                                                                                      |
| `GET`    | `/api/monitor/config`                           | `{ sources: [...], entries: [{ source, audio }], active: N, max: MONITOR_MAX_STREAMS }` — background monitor sources                                                                                                                                                                                                                                             |
| `POST`   | `/api/monitor/config`                           | `{ "sources": [{ "source": "rtsp://...", "audio": true }] }` (plain strings are also accepted, `audio` defaults to `true`) → replaces the monitored list directly (legacy/compat endpoint; `PUT /api/config` is preferred)                                                                                                                                       |
| `POST`   | `/api/activity`                                 | `{ "source"?: "rtsp://...", "from": 1766347200000, "to": 1766433600000, "bucket": 60 }` (or legacy `window`: seconds; omit `source` to aggregate all streams) → `{ source, status, error?, audioStatus, audioEnabled, bucket, from, to, now, updatedAt, audioUpdatedAt, points: [[bucketStartMs, maxPercent], ...], audio: [[bucketStartMs, maxPercent], ...] }` |
| `POST`   | `/api/archive/download`                         | `{ "source": "rtsp://...", "date": "YYYY-MM-DD" }` → starts (or returns the running) background Python archive download for that camera/day; returns `{ job: { date, cameraFolder, cameraNumber, status, phase, index, total, processed, failed, percent, message, error, startedAt, finishedAt } }`                                                             |
| `GET`    | `/api/archive/status?source=...&date=...`       | returns `{ job }` (or `null`) with the progress of the latest archive download for the selected stream and day                                                                                                                                                                                                                                                   |
| `POST`   | `/api/calendar`                                 | `{ "source"?: "rtsp://...", "from": 1767214800000, "to": 1798750800000, "tzOffset": -180 }` → `{ source, from, to, tzOffset, now, retentionDays, totalClips, days: [{ date, clipCount, durationMs, maxVideo, maxAudio }] }` — per-day aggregate of folder videos + activity points                                                                               |
| `POST`   | `/api/events`                                   | `{ "source"?: "rtsp://...", "from": ..., "to": ... }` → `{ source, from, to, now, events: [{ id, type: "video", clipId, sourceId, sourceLabel, cameraFolder, startedAt, endedAt, durationMs, sizeBytes, status, thumbnailUrl, videoUrl }] }` — folder videos newest first (`clipId` is a base64url path id; `thumbnailUrl` is `null`)                            |
| `POST`   | `/api/clips`                                    | `{ "source"?: "rtsp://...", "from": 1766347200000, "to": 1766433600000 }` → `{ source, from, to, now, clips: [{ id, sourceId, startedAt, endedAt, durationMs, sizeBytes, status, videoUrl }] }` — folder video intervals for the horizontal timeline                                                                                                             |
| `GET`    | `/api/clips/:id/thumb`                          | returns `404` (folder videos currently have no generated thumbnails)                                                                                                                                                                                                                                                                                             |
| `GET`    | `/api/clips/:id/file`                           | streams the folder MP4 (`video.mp4` in the recording folder; supports `Range` requests for the modal video player)                                                                                                                                                                                                                                               |
| `DELETE` | `/api/clips/:id`                                | deletes one recording folder from the archive folder (MP4 + metadata)                                                                                                                                                                                                                                                                                            |
| `POST`   | `/api/clips/delete`                             | `{ "source"?: "rtsp://...", "from": ..., "to": ... }` → deletes folder recordings overlapping the range, returns `{ ok: true, deleted: N }`                                                                                                                                                                                                                      |
| `GET`    | `/api/stats`                                    | `{ disk: { totalBytes, freeBytes, usedBytes } \| null, database: { bytes, rows: { activity, sources, clips } }, clips: { count, sizeBytes, recording, oldestAt, newestAt }, limits: { retentionDays, storageLimitGb, threshold, releaseThreshold } }`                                                                                                            |
| `GET`    | `/hls/:id/index.m3u8`, `/hls/:id/seg_NNNNNN.ts` | HLS playlist and segments                                                                                                                                                                                                                                                                                                                                        |

Environment variables: `APP_PORT` / `APP_HOST` (standalone server; `.env.production` sets `3010` / `0.0.0.0`, and the standalone default port is `3010`), `PORT` / `HOST` (Docker container, `3000` / `127.0.0.1` by default, override `APP_*`), `FFMPEG_PATH`, `FFPROBE_PATH`, `RTSP_TRANSPORT` (`tcp`), `STREAM_START_TIMEOUT_MS` (`30000`), `STREAM_PROBE_TIMEOUT_MS` (`15000`), `STREAM_START_ATTEMPTS` (`3`), `STREAM_RETRY_DELAY_MS` (`800`), `STREAM_PROBE_RELEASE_MS` (`200`), `STREAM_IDLE_TIMEOUT_MS` (`60000`), `MAX_STREAMS` (`6`), `MONITOR_MAX_STREAMS` (`8`), `MONITOR_RETRY_MS` (`5000`), `ACTIVITY_RETENTION_DAYS` (`30`), `DATA_DIR` (`./data`; `/app/data` in Docker), `OUTPUT_DIR` (archive folder; from `.env`, default `/home/andrew/projects/rtsp-lab/recordings`), `PYTHON_PATH` (`python3`), `ARCHIVE_SCRIPT` (`python-dvr/debug_archive2.py`).

### RTSP errors like "Operation not permitted"

Cameras often return `Operation not permitted` when they refuse an extra simultaneous RTSP session (session limit, another client watching, or a previous session not released yet). The relay handles this as follows: after `ffprobe` it waits `STREAM_PROBE_RELEASE_MS` before starting ffmpeg; on transient camera errors it retries up to `STREAM_START_ATTEMPTS` times with `STREAM_RETRY_DELAY_MS` × attempt delay; stopping a stream waits for ffmpeg to exit so the camera session is released; when switching streams the player waits for the old stream to be deleted, and a seamless switch retries once after stopping the old stream if the camera reports a busy session. If the error persists, check the camera's connection limit and whether another app (NVR, vendor app) is pulling the same stream.

## Project structure

```
.env.development    dev env: APP_HOST, APP_PORT=3000, DEV_PORT=3333, SQLITE_WEB_PORT=8090, TZ
.env.production     prod env: APP_HOST=0.0.0.0, APP_PORT=3010, SQLITE_WEB_PORT=8091, TZ
data/               runtime data (ignored by git): activity.db (SQLite: config, sources, activity, clips, events),
                    clips/ (recorded MP4 clips)
server/
  relay.mjs         RTSP → HLS relay + background monitors + SQLite storage (middleware + API)
  index.mjs         standalone server: dist/ + relay
python-dvr/         vendored Python DVR-IP/NetSurveillance library and tools (source, docs, examples; without .git)
.env                shared Python settings (FPS, OUTPUT_DIR) — read by python-dvr/debug_archive2.py
scripts/
  sync-version.mjs  generates src/generated/app-version.ts from package.json and CHANGELOG.md
locales/            translations (en) — loaded automatically
public/             static assets (favicon, PWA icons, fonts)
src/
  App.vue           root component, <head> via useHead
  main.ts           entry point (ViteSSG + module installation)
  components/       components, auto-imported (ActivityTimeline.vue — Main video and sound heatmaps,
                    HistoryTimeline.vue — year calendar and event feed)
  composables/      composables, auto-imported (dark.ts — dark theme, useStreamPlayer.ts — stream playback,
                    useConfigSync.ts — syncs app config with the server)
  generated/        app-version.ts — auto-generated APP_VERSION and CHANGELOG (do not edit manually)
  layouts/          default.vue (header: Rtsp-lab + version, menu, RouterView) and 404.vue
  modules/          app modules (i18n, pinia, nprogress, pwa)
  pages/            file-based routing: index.vue (Main, /), streams.vue (Streams, /streams),
                    config.vue (Config, /config), about.vue (About, /about), options.vue (Options, /options),
                    endpoints.vue (Endpoints, /endpoints),
                    stats.vue (Stats, /stats), versions.vue (Versions, /versions), [...all].vue — 404
  stores/           Pinia stores, auto-imported (storage.ts — stream storage and sensitivity in localStorage)
  styles/           global styles
```

## Build and nginx

Option 1 — everything through the Node server (`pnpm build && pnpm start`):

```nginx
server {
    listen 80;
    server_name rtsp-lab.ka;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
    }
}
```

Option 2 — nginx serves static files, and only `/api` and `/hls` go to the Node server (the server still needs to be started: `pnpm start`):

```nginx
server {
    listen 80;
    server_name rtsp-lab.ka;
    root C:/nginx/html/rtsp-lab/dist;
    index index.html;

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
    }

    location /hls/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_buffering off;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

If the site should be served from a subdirectory (for example, `http://localhost/rtsp-lab/`), set `base: '/rtsp-lab/'` in `vite.config.ts` and rebuild the project (the `/api` and `/hls` paths on the page are relative and will keep working).
