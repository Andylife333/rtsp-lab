# Changelog

All notable changes to the **rtsp-lab** project.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/) (`MAJOR.MINOR.PATCH`). The project grew out of the [Vitesse](https://github.com/antfu-collective/vitesse) template (Vue 3 + Vite).

## [1.29.7] - 2026-12-28

### Changed

- **Cloud upload counts only video files**: the progress counter now shows recordings (`video.mp4`) instead of all files, e.g. `2026-12-23 · 3/26 · uploading`; `meta.json` and `thumb.jpg` are still uploaded with each recording but are not counted.
- **Single background process per resource**: only one camera archive process (Camera scan or Computer download) may be active at a time, and only one Cloud/WebDAV upload job globally. Attempting to start a second one returns HTTP 409 with a clear message (`Another camera process is already running — stop or cancel it first` / `Another WebDAV upload is already running — stop or cancel it first`). Camera and WebDAV processes can still run in parallel with each other.
- Calendar/action errors are shown directly (without the misleading `Failed to load calendar:` prefix for control actions).

### Fixed

- **WebDAV upload hang**: WebDAV requests now have a 120-second socket inactivity timeout; a stalled connection is aborted, retried with backoff, and if it still fails the upload stops with an error naming the affected file instead of hanging forever.

## [1.29.6] - 2026-12-28

### Added

- **Cancel job button**: next to **Stop/Continue** on Camera, Computer and Cloud there is now a **Cancel** button. It cancels the active job on the server (kills the camera Python process, kills the Computer download/ffmpeg process group or aborts the WebDAV upload), removes the job state/dot and returns the tab to its idle action button (Rescan / Download / Upload). Already saved days, downloaded files and uploaded cloud records remain intact.

## [1.29.5] - 2026-12-28

### Fixed

- **Job continuation after page reload (F5)**: the active calendar tab (`Camera` / `Computer` / `Cloud`) is persisted in `localStorage` so reloading stays on the same tab, and `/api/calendar` responses now update only the job state of the requested tab instead of clearing the other tabs' running/paused jobs. After F5 the background job indicator dot, progress bar and Stop/Continue state are restored from the server.

## [1.29.4] - 2026-12-28

### Changed

- **Manual start only**: Camera scanning no longer starts automatically when opening the tab or fetching the calendar; it starts only after clicking the scan button. Calendar requests return stored SQLite values and existing job state.
- **Start from selected day**: clicking a day in the calendar and then pressing **Rescan** (Camera), **Download** (Computer) or **Upload** (Cloud) starts the backwards pass from that selected date instead of today. The 14-empty-days stop rule still applies from that date backwards.

## [1.29.3] - 2026-12-28

### Fixed

- **Prod hang during Computer downloads / Events not loading**: `/api/calendar` polling no longer piles up overlapping archive scans. The server deduplicates in-flight `scanArchiveVideos()` requests for the same source/range, the frontend skips a new calendar poll while the same key is still loading, job-status polling is guarded, and skipped files no longer invalidate the archive scan cache on every item. This keeps Stop and Events responsive while long transcoding jobs run.

## [1.29.2] - 2026-12-28

### Added

- **Instant tab switching with localStorage cache**: calendar fill data is cached per stream/year/tab (hashed source key) in `localStorage`; switching Camera / Computer / Cloud immediately paints the cached cells and refreshes in the background instead of clearing to an empty grid.
- **Background job dots on tabs**: running camera scan, computer download and cloud upload jobs are polled together via `POST /api/archive/jobs`; each tab shows a small `sup` dot in its accent colour while running and a dimmed dot while paused. Job states are preserved when switching tabs, and the three jobs can run independently in parallel.
- **Events loading preloader**: when the selected day or stream changes, the Events block clears stale rows and shows an animated skeleton preloader (with `…` count) until the new day's recordings arrive.

## [1.29.1] - 2026-12-27

### Changed

- Browser page title now shows `Rtsp-lab v<version>` (taken from `APP_VERSION`) instead of `rtsp-lab`.

## [1.29.0] - 2026-12-27

### Added

- **Unified Events list**: clicking a day on any calendar tab shows all recordings for the selected stream/day, merged across Camera, Computer and Cloud. Colored source icons (green pendant camera, blue laptop, violet cloud) appear in place of the removed per-row **Delete clip** button.
- **Camera recording details in SQLite**: camera scans now also store individual recordings (`camera_recordings`) and daily sizes (`camera_days.size_bytes`, with automatic backfill for older rows), so Events can show camera-only clips and summaries can show data volume.
- **Delete for period targets**: the period deletion dialog has a **Computer / Cloud** target selector; Cloud deletion removes files from WebDAV and rows from `cloud_files`. The button is hidden on the Camera tab.
- **Done summary on all tabs**: `Jobs done · N recordings · X.XX GB · <period>` for Camera, Computer and Cloud; volume is shown after the recording count and before the date range.
- **Pendant camera icon**: new `PendantCameraIcon.vue` (hanging bullet CCTV silhouette) replaces the camera icon in the tab, stream selector and stream row.

### Changed

- Active-day indicator is now a static `#121212` dot (no blinking) on all three tabs.
- Camera `FileLength` is correctly converted from KB to bytes for volume calculations.

### Fixed

- **Monitoring Stop**: stopping the monitor now only pauses the background process; historical Video/Audio levels stay visible up to the stop time, no new levels are drawn afterward and nothing is written to SQLite while stopped. Previously the whole strip turned gray.
- Cloud upload paths start under `recordings/` and stale test files were cleaned from the old path.
- WebDAV uploads serialize through one connection with `Connection: close` and retry transient `socket hang up` errors.

## [1.28.0] - 2026-12-27

### Added

- **Cloud upload to WebDAV**: the Cloud tab now has an **Upload** button (violet) that uploads missing local recordings day by day from today backwards until 14 days without local recordings. Stop/Continue pause and resume the upload (violet style). Files are stored under `remotePath/recordings/camera_001/YYYY-MM-DD/HH-MM-SS_NNNN/{meta.json, thumb.jpg, video.mp4}`.
- **Cloud file checks and tracking**: before uploading, each file is checked via WebDAV `HEAD`/`PROPFIND`; matching-size files are skipped, missing or size-mismatched files are re-uploaded (folders created with `MKCOL`, file streamed with `PUT`). Successful/skipped files are recorded in SQLite table `cloud_files`; the Cloud calendar shows purple shades by the number of uploaded `video.mp4` files per day and updates live.
- **Activity monitor control**: Activity timeline title now shows `Activity timeline · Camera #NNN`; a functional **Stop/Start** button appears next to the status. When stopped, the date/time badge turns gray, video/audio levels are not drawn, and no activity points are written to SQLite for that camera; Start resumes monitoring.
- **Camera scan summary**: when the Camera tab scan is done, the caption shows `Jobs done · N recordings · <first date> – <last date>`.

### Changed

- Stream row under the slider is more compact (smaller **Play/Stop** buttons and padding); the RTSP URL line was removed and moved to the title tooltip with the password masked.
- **Continue** button uses the active tab colour (blue on Computer, violet on Cloud).
- WebDAV client now serializes all requests through one queue, closes each connection (`Connection: close`, `agent: false`), checks remote file presence before creating directories and retries transient network errors (`socket hang up`, `ECONNRESET`, timeouts).

### Fixed

- Cloud uploads now go to `/recordings/camera_001/...` instead of `/camera_001/...`; stale test files from the old path were removed.
- `Upload failed: socket hang up` on WebDAV servers limited to one connection.

## [1.27.0] - 2026-12-27

### Added

- **Camera recording index**: new list-only Python script `python-dvr/list_recordings.py` with shared `camera_records.py` helpers; it only queries camera recordings (with per-page progress) and never downloads files.
- **Background per-day camera scan**: the Camera tab scans from today backwards one day per request, fills green calendar cells progressively and stores per-day counts in SQLite table `camera_days`. Cached days are reused (today rechecked every 5 minutes, past days cached for 24 hours), the scan stops after 14 consecutive days without recordings, and Stop/Continue pause/resume the active camera request.
- **Rescan button**: when the Camera scan is idle/done, the button in the progress row becomes **Rescan**, which forces a fresh pass from today backwards one day at a time.
- **Computer download workflow**: the Computer tab shows a **Download** button next to the progress bar; it runs `python-dvr/debug_archive2.py` day by day from today backwards for missing recordings. Stop/Continue pause/resume the download, per-day progress is shown as `YYYY-MM-DD · 5/7 · downloading|transcoding`, blue calendar cells update as clips arrive, and the same 14-empty-days rule stops the scan.
- **Calendar tabs**: Camera / Computer / Cloud are styled as tabs with green / blue / violet accents; Cloud becomes available when the WebDAV endpoint is enabled; the progress bar uses the active tab colour and the active day cell shows a blinking center dot while it is being processed.

### Changed

- Day hover tooltip now shows `9 Sep 2026, Wed` and `13 videos, 3m 33s`.
- Removed the old click-day `request to device on ...` button and archive download progress block from the Calendar; the Python downloader and `/api/archive/*` server endpoints remain for the Computer tab.
- When background work on a tab has finished, the progress bar turns gray, the caption shows `Jobs done` instead of disappearing, and the action button changes to Rescan (Camera) or Download (Computer).
- Camera scan progress resumes from missing or stale days instead of restarting from scratch after a page reload or container restart.

### Fixed

- **Stale app versions in the browser**: dev server serves a self-destructing cleanup worker for `/sw.js`, `/dev-sw.js`, `/registerSW.js` and `/service-worker.js` and sends `Cache-Control: no-store` for HTML; dev module unregisters old service workers and clears Cache Storage; production registration checks for updates every minute/on visibility change and reloads on controller change.

## [1.26.0] - 2026-12-27

### Added

- **Custom tooltips**: all native `title` hints are replaced with styled tooltips matching the `[?]` hint (dark background, 11px text, shadow, viewport-aware positioning, keyboard focus support and working hints on disabled controls) via `src/modules/tooltip.ts` and `data-tooltip` attributes.
- **Blurred credentials in stream URLs**: passwords in displayed RTSP URLs are blurred in the main slider and Streams list, and masked with bullets in URL tooltips (`src/components/StreamSourceUrl.vue`, `src/utils/source-url.ts`).
- **Archive target toggle**: Camera / Computer / Cloud segmented control in the Calendar block (Camera teal, Computer blue, Cloud disabled until cloud storage is configured).
- **Calendar progress template**: decorative gray ProgressBar with a disabled Stop button and caption under the day grid.

### Changed

- Calendar and Events are now separate bordered blocks; the year selector is limited to the last 3 years and separated from the Calendar label, and year/stream dropdowns lost extra top/bottom padding.
- The stream selector defaults to the first camera (`Front`) with a camera icon; the `All streams` mode was removed.
- Activity timeline: removed the `low ... high` legend and documented the color scale in the `[?]` hint tooltip.
- Stream row under the slider: `#001` numbering, camera icon before the title, top alignment, smaller gray URL text and a quality-profile tooltip on the quality badge.
- Calendar cells use thin `0.5px` borders for the selected day and today.

## [1.25.1] - 2026-12-27

### Fixed

- Archive mount in `docker-compose.yml` now uses the relative source `./recordings` (mounted to `/home/andrew/projects/rtsp-lab/recordings` inside the container), so it resolves to the real project recordings folder from both WSL and Docker Desktop/Windows Compose, fixing `[Errno 13] Permission denied` caused by an empty root-owned mount.

## [1.25.0] - 2026-12-27

### Added

- **Docker dev container with Vite HMR**: new `dev-stage` in `Dockerfile` (Node + pnpm + ffmpeg + python3) and `docker-compose.dev.yml` override that bind-mounts the source files into `/app` and runs Vite on `http://localhost:3000` with polling watch enabled for Docker Desktop WSL mounts. Start it with `docker compose --env-file .env.development -f docker-compose.yml -f docker-compose.dev.yml up -d --build`; saving `.vue`/`.ts` files updates the page instantly without rebuilding the image. The production `production-stage` workflow is unchanged.

### Fixed

- `sqlite-web` volume is mounted without `:ro` (while the app keeps running it in `-r` read-only mode), fixing `unable to open database file` with SQLite WAL/SHM files.

## [1.24.0] - 2026-12-26

### Changed

- **Archive job queue**: only one archive Python/ffmpeg job runs at a time; additional requests are queued (`Queued...`) and started automatically when the active job finishes. Prevents several `libx264` transcodes from saturating CPU.
- **Lower transcode CPU usage**: archive MP4 encoding uses `libx264 -preset ultrafast -threads 2 -crf 24`.
- **Archive scan cache**: `scanArchiveVideos` results are cached for 5 seconds and invalidated when archive items finish, jobs stop, files are deleted or config is saved.
- **UI polling**: calendar/events/activity/archive polls are paused while the browser tab is hidden and refreshed when it becomes visible; unchanged calendar/event/job payloads no longer trigger Vue updates.

## [1.23.12] - 2026-12-26

### Added

- Calendar day cells show archive progress while a download job is running for that day: a small inset `conic-gradient` sector inside the active day cell visualizes the current percentage alongside the main progress bar.

## [1.23.11] - 2026-12-26

### Fixed

- Restored the base day-cell background color and pointer cursor on `.cal-cell` (lost after the calendar CSS refactor), fixing alternating month colors (Jan/Mar/May/Jul/Sep/Nov were transparent while Feb/Apr/Jun/Aug/Oct/Dec had the alternate shade).

## [1.23.10] - 2026-12-26

### Changed

- Calendar request prompt button is now labelled `request to device on <D Mmm YYYY>` (for example `request to device on 12 Dec 2026`).
- Progress/request field has a fixed `h-10` content height for both the progress bar and the request button and is separated from the calendar and Events with top and bottom border lines.
- After the progress job finishes (done, stopped or error), the `request to device on …` button is restored instead of disappearing.

## [1.23.9] - 2026-12-26

### Changed

- Calendar grid is centered horizontally in the panel; the gap between weekday labels and the day grid is increased (`CAL_WEEKDAY_GAP = 10px`).
- Clicking a calendar day with a specific stream selected no longer starts the camera request immediately: a centered button `Request to the device — #N — <stream>` appears in the progress area; clicking it starts the Python download and shows the progress bar.

## [1.23.8] - 2026-12-26

### Changed

- Calendar weekday labels (`Mon` … `Sun`) are right-aligned in the same weekday column and use a smaller 8px font.
- Future days look the same as other days of the month (no dimming); they remain non-clickable.
- Selected day border is drawn inside the cell (`outline-offset: -2px`) instead of outside the square.

## [1.23.7] - 2026-12-26

### Changed

- Calendar weekday labels now show all seven days (`Mon Tue Wed Thu Fri Sat Sun`) instead of only Monday/Wednesday/Friday.
- Month titles (`Jan` … `Dec`) are right-aligned to the right edge of their month's last week column.

## [1.23.6] - 2026-12-26

### Fixed

- Calendar day cells are now rendered with CSS Grid and an integer pixel cell size (`floor(available / weeks)`), so all week columns and day rows have identical dimensions (no subpixel rounding differences between flex columns). Month labels and weekday labels keep the same layout.

## [1.23.5] - 2026-12-26

### Changed

- Removed all `rounded` / `rounded-*` utility classes and CSS `border-radius` rules across the UI (and the `btn` UnoCSS shortcut): all buttons, inputs, panels, modals, badges, indicators and previews now have sharp, square corners.

## [1.23.4] - 2026-12-26

### Changed

- Archive progress block is now borderless and the progress bar has no rounded corners; a **Stop** button is attached to the right of the bar.
- `POST /api/archive/stop` stops the running Python archive job (kills its process group); the UI hides the progress block and refreshes events/calendar. Partial downloads use a `.part` file so an interrupted download is safely restarted on the next click.

## [1.23.3] - 2026-12-26

### Changed

- Docker restart policy is now configurable via `RESTART_POLICY`: the Compose default is `no`, `.env.development` sets `RESTART_POLICY=no` (containers do not auto-start with Docker Desktop/Windows), and `.env.production` sets `RESTART_POLICY=unless-stopped` (production still restarts automatically on server reboot).

## [1.23.2] - 2026-12-25

### Changed

- Event rows now show a single metadata line `Source · HH:MM:SS · duration` (the "Video clip" label was removed).
- Event thumbnails show a video icon in the top-right corner and a speaker icon in the bottom-right corner when the recording has audio (`hasAudio` from `meta.json`).
- Opening a video modal (Events or horizontal timeline) starts playback automatically.

## [1.23.1] - 2026-12-25

### Fixed

- **Audio in archive recordings**: downloaded camera archive files are XM DVRIP media frames containing HEVC/H.264 video and G.711A audio. `debug_archive2.py` now demuxes video and G.711A audio from those frames, transcodes video to H.264 and audio to AAC 44.1 kHz mono, and writes both streams into `video.mp4`; `meta.json` records `hasAudio`.
- Recordings created before this fix (without `hasAudio` in `meta.json`) are re-downloaded once on the next calendar click, replacing the old silent MP4s with versions containing sound. Source files are still deleted after successful conversion.

## [1.23.0] - 2026-12-25

### Changed

- Archive directory moved from `/srv/rtsp-lab/recordings` to **`/home/andrew/projects/rtsp-lab/recordings`** (`.env` `OUTPUT_DIR`, Compose bind mount, docs); the folder is ignored by git and Docker build context.

### Fixed

- **Event previews**: folder recordings now get `thumb.jpg` from the Python script; for recordings without a thumbnail, `GET /api/clips/:id/thumb` generates a JPEG preview on demand with ffmpeg and caches it in memory. Events display previews again instead of `No preview`.
- **Video playback in the modal**: new archive downloads are transcoded to H.264 MP4 for browser compatibility, and if direct playback fails the modal retries via `/api/clips/:id/file?transcode=1` (on-the-fly H.264 stream) in both Events and the horizontal timeline.
- **Progress bar** is hidden as soon as the archive download finishes (100% state is not left on screen).

## [1.22.0] - 2026-12-25

### Added

- **Folder-based camera archive**: the calendar, Events feed, horizontal timeline and stats now read MP4 recordings from `OUTPUT_DIR` (`.env`, default `/srv/rtsp-lab/recordings`) instead of the legacy clips SQLite table. Stream `#N` maps to `camera_00N`; recordings use `camera_001/YYYY-MM-DD/HH-MM-SS_NNNN/video.mp4` plus `meta.json` (`startedAt`, `endedAt`, `durationMs`). Old SQLite clips are no longer shown; folder recordings can be streamed with Range support and deleted individually or for a period.
- **Archive download from calendar**: clicking a calendar day while a specific stream is selected triggers `python-dvr/debug_archive2.py` in the background (via Node in the app container). `start`/`end` are passed as `YYYY-MM-DD 00:00:00` / `YYYY-MM-DD 23:59:59`; host, user and password are parsed from the saved stream's `rtsp://` URL. The script uses `dvrip.py` + `download_archive.py` logic to download camera files, convert them to MP4 with `FPS` from `.env`, write metadata and delete the source file; already existing recordings are skipped.
- **Download progress**: a progress bar below the calendar and above Events shows percentage and status (`Searching recordings…`, `N/M - downloading source file from camera #K`, `N/M - transcoding to mp4`, `already exists`, `done`). Progress is polled via `GET /api/archive/status?source=...&date=...` and starts via `POST /api/archive/download`.
- Docker runtime now includes `python3` and the Python scripts; Compose bind-mounts `/srv/rtsp-lab/recordings`.

### Changed

- `POST /api/calendar`, `POST /api/events`, `POST /api/clips`, `GET /api/clips/:id/file`, `DELETE /api/clips/:id` and `POST /api/clips/delete` now serve folder recordings; `GET /api/clips/:id/thumb` returns `404` (no thumbnails yet).
- `GET /api/stats` clip counters now reflect folder recordings.

## [1.21.1] - 2026-12-25

### Changed

- Set `OUTPUT_DIR = /srv/rtsp-lab/recordings` in the shared `.env` — the archive will be written to `/srv/rtsp-lab/recordings` on the server host (mounted as `/recordings` in containers).

## [1.21.0] - 2026-12-25

### Added

- Shared project **`.env`** with `FPS = "12"` and `OUTPUT_DIR =` settings.
- `python-dvr/debug_archive2.py` now reads `FPS` and `OUTPUT_DIR` from the shared root `.env` using a small built-in parser (no external dependencies). Other script variables and logic were left unchanged.

## [1.20.0] - 2026-12-24

### Added

- Vendored the **`python-dvr/`** library (DVR-IP / NetSurveillance / Xiongmai client, sync and asyncio implementations, standalone tools, docs and examples) into the repository for the upcoming Python-based video recorder work. The nested `.git` directory and `__pycache__` are not included; the original folder at `C:\CameraX6\python-dvr` was left untouched. `python-dvr` is excluded from the main Docker build context.

## [1.19.0] - 2026-12-24

### Removed

- **Stream clip recording is disabled in the app**: background monitors now only analyze video activity and sound level (raw frame/audio pipes) and no longer write encoded MPEG-TS segments, keep the in-RAM ring buffer, concatenate/validate clips, generate clip thumbnails, or enforce clip retention/storage limits. `CLIP_RING_DIR` and `shm_size` were removed from `docker-compose.yml`.
- **Clip recording and storage controls** were removed from the Options page. Legacy clip settings fields remain in the config JSON for backward compatibility.
- Existing clips recorded by older versions remain readable/deletable in the timeline and APIs until folder-based video display is implemented.

## [1.18.0] - 2026-12-24

### Added

- **Endpoints page (`/endpoints`)**: contains the **WebDAV** block (moved from the removed `/clouds` page) and an **Email** block with a single `email` field — the recipient address for notifications.
- Menu now includes **Endpoints** (`Streams | Options | Endpoints | Config | Stats | About`).
- Options page ends with a **Sender mail** block (the outgoing SMTP settings formerly on the removed `/alerts` page): enabled, SMTP host/port, TLS/SSL, username, password and From.

### Changed

- Config JSON now stores endpoints as an `endpoints` array (`{ "type": "webdav", ... }` and `{ "type": "email", "email": "..." }`) and the outgoing mail settings as `senderMail`; old JSON with the `webdav` / `email` objects is migrated automatically on load.
- Removed the `/clouds` and `/alerts` pages.

## [1.17.0] - 2026-12-24

### Added

- **Clouds page (`/clouds`)** with a **WebDAV** block: enabled toggle, URL, remote path, username, password; local draft + Save button; stored in the config JSON under `webdav` and synced to the server config.
- **Alerts page (`/alerts`)** with an **Email** block: enabled toggle, SMTP host, SMTP port (default 587), TLS/SSL option, username, password, From and To; local draft + Save button; stored in the config JSON under `email` and synced to the server config.
- Header menu now includes **Clouds** and **Alerts** (`Streams | Options | Clouds | Alerts | Config | Stats | About`).

## [1.16.1] - 2026-12-24

### Fixed

- Production port is now unambiguous: the Docker Compose fallback ports were changed to production values (`3010` for the app, `8091` for sqlite-web), so running `docker compose up -d --build` without `--env-file .env.production` no longer starts on `3000`. Dev still uses `--env-file .env.development` (`3000` / `8090`). The standalone server default port (`node server/index.mjs` without env) is also `3010` now.

## [1.16.0] - 2026-12-24

### Added

- **Config page actions**: three icon-only buttons at the bottom of `/config`:
  - **Copy to clipboard** — copies the pretty-printed JSON text (Clipboard API with `execCommand('copy')` fallback for HTTP).
  - **Show QR code** — opens a modal with the JSON encoded as a QR code (`qrcode-generator`; reports an error if the JSON exceeds the ~2953-byte QR limit).
  - **Import from clipboard** — reads JSON from the clipboard, validates/normalizes it via `parseStorage` and replaces the current config (synced to server/localStorage). If clipboard reading is unavailable (non-secure HTTP context/permission), a fallback dialog opens to paste the JSON manually and press Import.

## [1.15.4] - 2026-12-24

### Changed

- Renamed the video placeholder from "Stream is not running" to **"Stream is not showing"** on Main and Streams (it only means the browser is not playing the stream; the background monitor may still be running).
- Documented cleanup of old dangling Docker images after rebuilds (`docker image prune -f`) in README.

## [1.15.3] - 2026-12-23

### Added

- History block now shows **all streams combined by default** and clearly reports it with the hint `Showing all streams combined (N streams)`.
- Stream filter dropdown `All streams ▾` in the same style as `Calendar YYYY ▾`, placed right after it; it filters the calendar, events and Delete-for-period action by a specific stream (labels use stream `title` or `Stream #N`). Period deletion confirmation text now reflects the selected filter (specific stream or all streams).

## [1.15.2] - 2026-12-23

### Changed

- Main slide: the **Play** button moved from the video placeholder into the slide caption next to the audio icon; while connecting/playing the same place shows a **Stop** button.
- Calendar: hovering a clickable day cell brightens it slightly (`filter: brightness(1.35)`).
- Stats: renamed "Metadata" to **Database data**; clarified the disk section as **Disk (host filesystem)** with a note that it reflects the whole host disk/filesystem where the data volume lives (OS, Docker, other data), not just rtsp-lab.

## [1.15.1] - 2026-12-23

### Fixed

- **"Operation not permitted" on cameras with a strict RTSP session limit**: the in-RAM ring recorder no longer opens a separate second RTSP connection — encoded 2-second segments are now produced as an additional output of the same monitor ffmpeg process (one RTSP session for monitoring + ring). In addition, starting a live HLS stream (`Play`) now pauses the monitor/ring for that source (finalizing any active event and releasing the camera session) and resumes it ~0.5 s after playback stops, so single-session cameras can be viewed too. The Activity timeline shows `Paused while viewing` during playback. Note: if the vendor app (icSee) is simultaneously streaming from the same camera, the camera may still refuse another session — close it while watching in the browser.

## [1.15.0] - 2026-12-23

### Added

- **Stream Title**: streams now have an optional `title` field (max 150 characters, trimmed). It is edited in the Streams add/edit forms, shown in the stream list and on the Main slide caption (above the source), exported/imported in the config JSON and localStorage, persisted in the server config, and used as the source label in events instead of `Stream #N` when non-empty.

### Changed

- Calendar: future days are dimmed and cannot be clicked/selected; the hover tooltip and aria-label now include the weekday (e.g. `Tuesday, December 23, 2026`).
- Activity timeline: the `?` help icon now opens a custom dark multiline tooltip (same style as the timeline hover) with the same info split into lines instead of the native `title`.
- Calendar and Events on Main are combined into one bordered visual block without a gap/separate border between them.

## [1.14.0] - 2026-12-23

### Added

- **Clip deletion**: an icon-only Delete button next to each event in the vertical timeline deletes that clip (file, thumbnail, SQLite row) via `DELETE /api/clips/:id`; at the bottom of the events feed, **Delete for period…** opens a date-range dialog with a confirmation step for deleting all clips of the current stream in that period via `POST /api/clips/delete`.
- **Motion validation of saved clips**: after concatenating the ring segments, the final MP4 is checked with ffmpeg (1 fps, 64×36 grayscale, brightness-normalized frame difference). A clip is saved only if at least 2 frame transitions show at least 0.5% local motion; clips without real movement (e.g. triggered by a single exposure/brightness jump) are discarded together with their file. The clip row is inserted only after successful validation, so the vertical timeline never shows an empty clip.

## [1.13.0] - 2026-12-23

### Added

- **In-RAM ring buffer for clips**: each monitored source now has a continuous low-latency ffmpeg recorder writing 2-second H.264/AAC MPEG-TS segments (crop/audio settings applied) into a tmpfs directory (`CLIP_RING_DIR`, default `/dev/shm/rtsp-lab-clips`; `shm_size: 256m` in Compose). Node keeps the last ~20 seconds of segments in RAM and deletes older ones, so no continuous disk writes happen.
- **Pre-roll before trigger** (`clipPreRollSec`, 0–20 s, default 5 s) added to Options/JSON: when motion reaches `clipThreshold`, the event includes the last N seconds of pre-roll from the ring, plus live motion and `clipHoldSec` after the drop. The clip starts before the trigger, so the beginning of motion is no longer cut off.
- On stop, the collected in-RAM segments are concatenated to a final MP4 in `DATA_DIR/clips/` (thumbnails, SQLite events, retention/storage limit unchanged); clips without follow-up motion are discarded and their segments simply expire from the ring. Ring directories are cleaned when the stream is stopped/deleted and on startup.
- `shm_size: 256m` in `docker-compose.yml` and `CLIP_RING_DIR` env override for the RAM ring buffer.

## [1.12.0] - 2026-12-23

### Changed

- Main page no longer auto-plays the active slide: it shows a **Play** button (and the same button to retry after an error). The relay stream is started only after clicking Play; switching slides, changing stream settings or leaving the page stops playback and shows Play again, so idle browsing does not open RTSP sessions.

## [1.11.1] - 2026-12-23

### Fixed

- Empty clips from transient one-second spikes: a clip is now discarded when, after recording starts, video activity never reaches 0.5% (no follow-up motion). This removes "empty" clips consisting only of the hold tail after a single short spike, while clips with real follow-up movement are kept.

## [1.11.0] - 2026-12-23

### Added

- **Options page draft + Save**: sliders and per-setting reset buttons now change a local draft only; a **Save** button at the bottom applies all settings at once (disabled while there are no unsaved changes, with an "Unsaved changes" hint). Nothing is written to storage or sent to the server while dragging sliders.

### Changed

- Clip recording hysteresis: if activity reaches the start threshold again during the `clipHoldSec` countdown, the hold timer is reset and the clip keeps recording until the next sustained drop.

## [1.10.3] - 2026-12-23

### Fixed

- **Delayed clip recording detection**: the background monitor now decodes all frames (removed `-skip_frame nokey` and the single-thread limit), so video activity is evaluated every second instead of only at camera keyframes (which arrived irregularly every 1–7 s and delayed triggers).
- **Recorder startup latency**: the clip recorder ffmpeg now uses low-latency RTSP input flags (`-fflags nobuffer -flags low_delay -analyzeduration 1000000 -probesize 500000`) and `-flush_packets 1`, so recording starts sooner.
- **Activity score aggregation**: when several frames/audio blocks fall into the same second, the maximum score is stored instead of the last one, so short motion spikes are not lost in history or in clip trigger data.

## [1.10.2] - 2026-12-23

### Changed

- Activity timeline: the live clock is now inside the same teal date badge (`DD.MM.YYYY HH:MM:SS`).
- Calendar now stretches to the full width of the panel instead of leaving empty space on the right (day cells resize with the container).
- Selecting a day in the calendar only updates the events block below: the previous events are kept until the new day loads, so the page does not collapse/jump.

## [1.10.1] - 2026-12-23

### Changed

- Activity timeline: the date is shown as a badge in the active-menu style (teal background/text) and a live `HH:MM:SS` clock was added next to it.
- Calendar/history block: removed the "History" heading and the stream filter — it now follows the current slide's stream only. The "N clips in YYYY" summary and the right-side year column were replaced by `Calendar YYYY` with a dropdown list of the last 6 years. The vertical "Video + Audio" block was removed; events remain below the calendar.
- Events feed: timeline dots are aligned with the top edge of the thumbnails.

## [1.10.0] - 2026-12-23

### Added

- **History block on Main** below the activity timeline (`src/components/HistoryTimeline.vue`) with a stream filter (`All streams` or `Stream #N`; RTSP URLs are not shown) that applies to all sections:
  - **Year calendar**: GitHub-style weeks × weekdays grid with month labels, alternating two gray shades by month, single-color teal intensity by the number of clip recordings started on each day, hover tooltip (date, clips, total clip duration, max video activity), header summary `N clips in YYYY`, and a year selector on the right (the only year selector). Clicking a day selects it and updates the sections below; the selected day gets a teal outline, today an amber marker, and days without data/outside retention are dimmed.
  - **Video + Audio vertical day timeline**: a vertical 24-hour heatmap (00:00 at the top, 24:00 at the bottom) with Video and Audio lanes for the selected day, the same activity colors as the horizontal timeline, current-time marker for today, hover details and a day summary (clips, duration, max video activity, max audio level).
  - **Events feed**: selected day's events newest first as a vertical timeline with small screenshot thumbnails that open a modal video player, time, duration and source label. Currently events are video clips (`type: "video"`); the API is ready for future sound and WebDAV events.
- **Clip thumbnails**: a JPEG screenshot (`<clip>.jpg`, up to 320 px wide) is generated from each finished clip with ffmpeg and served via `GET /api/clips/:id/thumb`; existing clips without a thumbnail are backfilled on startup, and thumbnails are deleted with clips.
- **History APIs**: `POST /api/calendar` (per-day clip count, duration and max video/audio activity for the year, optional stream filter/timezone), `POST /api/events` (event feed newest first with source labels and links). `POST /api/activity` and `POST /api/clips` now accept an omitted `source` to aggregate all streams, and `POST /api/clips` accepts an optional source.
- The horizontal Activity timeline header now shows the current date: `Activity timeline [DD.MM.YYYY]`.

## [1.9.0] - 2026-12-22

### Added

- **Background clip recording**: when video activity reaches the new `clipThreshold`, the relay starts a separate background ffmpeg recorder for that source and saves a fragmented MP4 clip to `<DATA_DIR>/clips/`. Recording uses the stream's `crop` ROI (or the whole frame without crop), re-encodes to H.264 with AAC audio only when audio is enabled for the stream, and stops after activity stays below `clipReleaseThreshold` for `clipHoldSec` (hysteresis). Clips shorter than `clipMinSec` are discarded. Active clips are tracked in the new SQLite `clips` table; unfinished recordings are reconciled on startup and changing crop/audio restarts recording.
- **Clip settings in Options and config JSON**: `clipThreshold` (60%), `clipReleaseThreshold` (40%), `clipHoldSec` (5 s), `clipMinSec` (3 s), `clipRetentionDays` (30 days) and `clipStorageLimitGb` (30 GB), all with defaults and server synchronization.
- **Clip intervals on the Activity timeline**: a thin clickable strip between the Video and Audio rows shows recorded intervals as red bars without icons (including the active recording); clicking an interval opens a modal video player. Clips are served with `Range` support via `GET /api/clips/:id/file` and listed via `POST /api/clips`.
- **Clip retention**: clips older than `clipRetentionDays` and oldest clips above `clipStorageLimitGb` are deleted automatically (files and metadata).
- **Stats page (`/stats`)** and `Stats` menu item: shows disk free/used/total, SQLite database size and row counts (activity, sources, clips), clip file count/size, active recordings, oldest/newest clip and storage limits. Backed by `GET /api/stats`.

## [1.8.3] - 2026-12-22

### Changed

- Streams page: the "Select a stream to edit" hint is now shown inline to the right of the "Streams N" header instead of on a separate line below it.
- Header menu: Options and Config swapped places (menu is now Streams | Options | Config | About).
- Renamed the Editor page and menu item to **Streams**; the route moved from `/editor` to `/streams`.

## [1.8.2] - 2026-12-22

### Changed

- Activity timeline: removed the custom scrollbar above the timeline (scrolling remains via mouse wheel, drag on the timeline and the day overview strip).
- `/versions`: shows only the latest 10 releases; a link "Older versions on GitHub →" opens the GitHub releases page when there are more.
- `/editor`: added the hint "Select a stream to edit" after the Streams header when the list is not empty and no stream is open.
- `/about`: added `Author: Andylife` at the bottom as a link to Telegram `@Andysmoon` (https://t.me/Andysmoon).

## [1.8.1] - 2026-12-22

### Changed

- Activity timeline: the `low … high` color legend moved to the panel header above the scrollbar (where the Now button used to be); the hint text (`Today · Ctrl + wheel zoom · scroll or drag timeline · video ≥ X% · audio ≥ Y%`, plus audio status) is shown on hover via the `title` of a `?` help icon next to the legend, and the footer line was removed.

## [1.8.0] - 2026-12-22

### Added

- **Video activity analysis over the crop ROI**: the relay now receives each stream's `crop` rectangle from the server config and uses it as the region of interest for the background monitor. The ffmpeg filter converts the frame to grayscale, applies `crop=iw*w:ih*h:iw*x:ih*y` (when `crop` is set) and only then scales to 64×36, so frame-change scores are computed only over the cropped area. Streams without `crop` keep full-frame analysis; audio analysis is unaffected.
- Changing `crop` in Editor restarts the monitor for that source with the new ROI (existing points are kept as-is); for duplicate streams sharing one source, the crop of the first stream is used.

## [1.7.2] - 2026-12-22

### Changed

- Removed the "Now →" button from the Activity timeline; the view still follows the current time automatically until the user scrolls away.

## [1.7.1] - 2026-12-22

### Changed

- Activity timeline strips and scrollbar now span the full width of the panel; the `Video` / `Audio` labels are overlaid on the left edge above the continuing heatmap strips.
- **Ctrl + mouse wheel** over the timeline zooms the time scale (0.5–16 px/minute, default 2): the time under the cursor stays in place, the scrollbar and day-overview viewport update accordingly, and axis tick labels switch between hours, minutes and multi-hour steps depending on the zoom level.

## [1.7.0] - 2026-12-22

### Added

- **Whole-day activity timeline on Main**: the timeline now covers the current local day (00:00–24:00) instead of the 5m / 15m / 60m windows; the data is aggregated per minute (maximum score within each minute) and drawn with an hourly time axis and "now" marker. The window switcher was removed; the timeline auto-follows the current time and the **Now →** button returns to it after scrolling.
- **Day overview strip**: a thin 100%-width bar below the timeline shows the whole day compressed, colored by combined video + audio activity gradient, with a viewport window indicating the visible part of the day. Click or drag on the overview scrolls the main timeline.
- **Activity API range queries**: `POST /api/activity` accepts `{ source, from, to, bucket }` and returns per-bucket maximum scores (SQLite grouped query, up to 32 days range); the legacy `{ source, window }` mode is still supported.

### Changed

- Renamed the `Sound` row, tooltip and footer label on Main to **Audio**.
- Timeline polling is now every 5 seconds (day range aggregated per minute).

## [1.6.4] - 2026-12-22

### Fixed

- RTSP camera errors like `rtsp://… Operation not permitted` (camera refuses an extra RTSP session): stream start now pauses briefly after `ffprobe` so the camera can release the probe session, and automatically retries transient camera errors (3 attempts with growing delay by default; `STREAM_START_ATTEMPTS`, `STREAM_RETRY_DELAY_MS`, `STREAM_PROBE_RELEASE_MS`).
- Stopping a stream (`DELETE /api/streams/:id`) now waits for ffmpeg to exit (up to 2 s) before responding, so the camera session is released before the next request.
- The player waits for the previous stream to be deleted on the server before starting a new one when switching slides/streams. On a seamless switch (Save), if the camera rejects the extra session, the old stream is stopped, the camera gets a short pause and the start is retried once.

## [1.6.3] - 2026-12-22

### Fixed

- Turning audio off in Editor no longer erases the previously recorded sound history: the relay stops audio analysis (`audioStatus: "disabled"`, video-only monitor, no new sound points) but keeps the stored audio points in SQLite. On Main the Sound row continues to show past sound activity, and tooltips display its values for past seconds ("audio off" only for seconds without recorded sound).

## [1.6.2] - 2026-12-22

### Fixed

- Versions page: author link text changed from "Kotov A." to **Andylife**.
- Header menu: **Options** and **About** swapped (menu is now Editor | Config | Options | About).
- Activity timeline: the horizontal scrollbar is now placed **above** the Video/Sound strips as a custom draggable bar (native scrollbar hidden), and dragging the timeline with the mouse (grab & pan) now works in addition to the mouse wheel; the scrollbar thumb stays in sync with scrolling and auto-follow.

## [1.6.1] - 2026-12-22

### Fixed

- **Timezone**: `.env.development` and `.env.production` now define `TZ=Europe/Moscow`; the variable is passed to both the `app` and `sqlite-web` containers and `tzdata` is installed in the app image. `ts` stays a timezone-independent epoch in milliseconds; `datetime(ts / 1000, 'unixepoch', 'localtime')` in sqlite-web and container logs now show Moscow time instead of UTC (the 3-hour lag).

### Changed

- README documents `TZ` in the env files and the reset procedure for activity history and monitors.

## [1.6.0] - 2026-12-22

### Added

- **SQLite web viewer** (`sqlite-web` service in `docker-compose.yml`, container `rtsp-lab-sqlite-web`): mounts the `rtsp-lab-data` volume read-only at `/data` and opens `activity.db` in read-only mode (`-r`), so all tables (`config`, `sources`, `activity`, `events`) can be browsed, sorted, queried and exported to CSV/JSON without risk of modifying the live database.
- Env files now define the viewer ports: `.env.development` → `SQLITE_WEB_PORT=8090` (http://localhost:8090), `.env.production` → `SQLITE_WEB_PORT=8091` (http://192.168.0.140:8091).
- README documents how to open the viewer, view logs, stop it and restrict access.

## [1.5.0] - 2026-12-22

Stage 1 of background history: server-side config and SQLite activity storage.

### Added

- **SQLite activity storage** (`<DATA_DIR>/activity.db`, mounted in the `rtsp-lab-data` volume at `/app/data`):
  - `config` — app config JSON (streams, sensitivity, soundThreshold);
  - `sources` — monitored sources and their audio flag;
  - `activity` — video and sound points (`source_id`, `ts`, `video`, `audio`) with a `(source_id, ts)` primary key and a timestamp index;
  - `events` (reserved for Stage 3: event clips and notifications) and a `clips/` directory created in `DATA_DIR` for future media files.
- **Server-side config API**: `GET /api/config` and `PUT /api/config`. The server config is now the source of truth: on page load the client applies it (so a fresh browser gets the saved streams), and local changes (Editor, Options) are pushed automatically with a short debounce via the new `useConfigSync` composable. The old `localStorage` data is uploaded to the server if no server config exists yet.
- **Retention**: `ACTIVITY_RETENTION_DAYS` (default `30`, fractional values allowed) controls how long raw 1-second video/audio points are kept; cleanup runs on startup and every 10 minutes.
- **Writes**: monitor points are queued in memory, merged per source/second and flushed to SQLite every second and on shutdown.

### Changed

- Replaced `monitor-state.json` persistence with SQLite. On first start the legacy `monitor-state.json` is imported into the database (sources, video and audio history) and renamed to `monitor-state.json.migrated`.
- Activity queries now read from SQLite (up to the last 60 minutes per request as before); monitor config and stream config survive container restarts and are independent of open browsers.
- Docker Compose comment for `ACTIVITY_RETENTION_DAYS`; README, About and API docs updated.

## [1.4.1] - 2026-12-22

### Fixed

- The sound timeline is now empty when a stream's audio is turned off in Editor: monitor sync sends `{ source, audio }` entries, the relay stops audio analysis for that source, clears its stored sound history and reports `audioStatus: "disabled"`, while video monitoring keeps running.
- The "Now →" button on the timeline now uses the same pill style as the window buttons (5m / 15m / 60m).

### Changed

- `POST /api/monitor/config` accepts `sources` as URL strings or `{ source, audio }` objects; persisted `monitor-state.json` stores the per-source audio flag (old string lists are migrated with audio enabled).

## [1.4.0] - 2026-12-22

Sound-level timeline and the sound threshold option.

### Added

- **Sound timeline**: a second heatmap row ("Sound") below the video activity in `ActivityTimeline`, sharing the same window switcher (5m / 15m / 60m, default 15m), scroll position, time axis and hover tooltip; the tooltip shows both video activity and sound level (percent and dB).
- **Background audio monitoring**: the monitor ffmpeg now also outputs the audio track (s16le, 8 kHz, mono) through an extra pipe on the same RTSP connection; RMS is calculated once per second and mapped to percent (0% = −60 dBFS, 100% = 0 dBFS). Up to 60 minutes of `audioPoints` are stored in `monitor-state.json`; sources without an audio track are detected by the probe and shown as "no audio" without breaking video monitoring.
- **Options — Sound threshold**: a second slider (1–100%, default 30%) saved to the storage JSON as `soundThreshold`; scores at or above it are highlighted as sound on the timeline (more sensitive = lower percent).

### Changed

- Storage schema is now `{ streams, sensitivity, soundThreshold }`; old records receive the default sound threshold.
- `POST /api/activity` returns `audio`, `audioStatus` and `audioUpdatedAt` in addition to the video `points`; the Main timeline panel is now titled "Activity timeline".
- README, About and CHANGELOG document the sound timeline and background audio monitoring.

## [1.3.0] - 2026-12-22

Frame activity timeline on Main, background monitoring on the relay and the sensitivity option.

### Added

- **Frame activity timeline (`ActivityTimeline`) on Main**: a heatmap strip below the slider for the active stream — default 15-minute window with a 5m / 15m / 60m switcher, scrolling over time (scrollbar or mouse wheel), auto-follow with a "Now →" button, hover tooltip with time and score, monitor status dot, and red highlighting at or above the sensitivity threshold.
- **Background activity monitors on the relay**: one lightweight ffmpeg process per configured source (RTSP over TCP, keyframes only, 1 fps, 64×36 grayscale) compares consecutive frames and stores the percentage of changed pixels once per second. Monitors keep up to 60 minutes of history per source, retry after 5 s on failure, and keep running when no browser window is open.
- **Persistent monitor state**: sources and activity history are saved to `<DATA_DIR>/monitor-state.json` (default `./data`, `/app/data` in Docker) every 10 s and on shutdown; Docker Compose mounts the named volume `rtsp-lab-data` at `/app/data`.
- **Monitor sync and API**: `useMonitorSync` sends the unique stream sources from storage to the relay; new endpoints `GET/POST /api/monitor/config` and `POST /api/activity`; `/api/health` reports the number of active monitors.
- **Options page**: motion sensitivity threshold slider (1–100%, default 10%) saved to the storage JSON as `sensitivity` (replacing `"key": "none"`).

### Changed

- Storage schema is now `{ streams, sensitivity }`; old records with `"key": "none"` are migrated to the default sensitivity.
- Config shows the new JSON; About, README, Docker image and compose file document the timeline, volume and new environment variables (`MONITOR_MAX_STREAMS`, `MONITOR_RETRY_MS`, `DATA_DIR`).

## [1.2.2] - 2026-12-22

Main slider crop width fix.

### Fixed

- Removed the oversized absolutely positioned crop wrapper from the Main slider: the `<video>` is now rendered directly in the slide box and always has `width: 100%` of its parent. In Chromium the crop area is selected with CSS `object-view-box: inset(...)`; other browsers get a transform-based fallback while the video layout width stays 100%.
- The Editor video is explicitly constrained with `max-w-full w-full` as well.

## [1.2.1] - 2026-12-22

Main slider layout fixes.

### Fixed

- The video in the Main slider is now always `width: 100%` of its container; in crop mode the scaling is done by an inner stage wrapper, so the `<video>` element itself stays 100% wide and no longer overflows its box.
- The slider height now follows the active slide (slides are top-aligned with `min-w-0`, and only the active slide renders the video box), so the height changes when switching slides.
- Slider controls (previous/next arrows and dot indicators) moved above the slide.

## [1.2.0] - 2026-12-22

Environment files for development and production with configurable ports.

### Added

- **`.env.development`** (local development): `APP_HOST=0.0.0.0`, `APP_PORT=3000` for Docker/standalone, `DEV_PORT=3333` for the Vite dev server.
- **`.env.production`** (production, server 2 — `192.168.0.140`): `APP_HOST=0.0.0.0`, `APP_PORT=3010`.
- `docker-compose.yml` publishes `${APP_PORT:-3000}:3000`, so `docker compose --env-file .env.production up -d --build` exposes the app on port 3010, and `--env-file .env.development` uses port 3000.
- `vite.config.ts` reads `DEV_PORT` from the env files (`loadEnv`); `pnpm dev` no longer hardcodes `--port 3333`.
- The standalone server (`pnpm start`) loads `.env.production` and accepts `APP_HOST` / `APP_PORT` (falling back to `HOST` / `PORT`).

### Changed

- `docker compose` commands in `README.md` now use `--env-file`; documented the env files and ports.

## [1.1.1] - 2026-12-22

Full English localization of the project.

### Changed

- Translated all user-facing text to English: Main, Editor, Config, Options, Versions and the header; validation messages, API and relay errors, stream info labels, tooltips and ARIA labels.
- Translated all code comments, helper scripts, `README.md` and `CHANGELOG.md` (including previous releases) to English.
- The app now ships with the English locale only; the unused Russian locale (`locales/ru.yml`) has been removed.

## [1.1.0] - 2026-12-22

Header with the app name and version, plus About and Versions pages.

### Added

- **Site header**: the **Rtsp-lab** title is now a link to the home page (the Main menu item was removed), followed by the current version from `package.json` in a `<sup>` tag; clicking the version opens the versions page.
- **Versions (`/versions`)**: release history page in the style of Exemplarium — current version, author, date and a feed of releases from `CHANGELOG.md` with sections and change lists, and a "current" badge.
- **About (`/about`)**: a new menu item and a page with a short overview of the app in English.
- **Auto-generated version data**: the `scripts/sync-version.mjs` script builds `src/generated/app-version.ts` from `package.json` and `CHANGELOG.md` and runs before `dev` and `build` (manually via `pnpm sync-version`).

### Changed

- The home page now opens by clicking the **Rtsp-lab** title in the header; menu: Editor | Config | About | Options.

## [1.0.0] - 2026-12-22

First public release.

### Added

- **Editor (`/editor`)** — stream editor:
  - list of streams from storage: number, `source` (full path in the `title` attribute), `quality`, audio icon 🔈 / 🔇; deletion with an "Are you sure? Yes / No" confirmation;
  - clicking a row opens the stream block and immediately starts playback; clicking again closes the block and stops the stream;
  - adding a stream via the "+" button → Source + Quality fields → Add; while the form is open, the editor block below is hidden;
  - control panel: **▶︎** / **⏹︎**, quality selection **Low / Middle / High**, audio **🔈 / 🔇**, **Crop** button; when stopped, Quality/Audio/Crop stay in place, only the stats are hidden;
  - **Source** field and **Save** button: Source / Quality / Audio / Crop change the draft and are applied by the Save button (validates the `rtsp://` URL, writes to storage, restarts the playing stream seamlessly with a "Switching…" overlay);
  - stream window with natural aspect ratio (no fixed `aspect-ratio`), technical info: resolution (source → output), video codec with profile, frames/s, quality, bitrate (measured from HLS segments), audio, transport.
- **Crop** — crop area of the stream for the slider:
  - frame with 8 handles (corners and side midpoints), drag and resize (minimum 5% of the frame, within bounds), darkening outside the area, "Remove crop" cross button;
  - coordinates `{ x, y, w, h }` (fractions of the frame 0..1, 4 decimal places) are saved in the stream's `crop` field;
  - a saved `crop` is shown over the video immediately when the stream is opened; releasing Crop resets `crop` to `null` immediately.
- **Main (`/`)** — horizontal slider of streams from storage: arrows `‹ ›`, dot indicators, auto-play of the active slide, caption (number, `source`, `quality`, audio icon); with a saved `crop` the slide shows only the selected area (client-side crop).
- **Config (`/config`)** — read-only view of storage as JSON.
- **Options (`/options`)** — placeholder page.
- **Storage** — Pinia store + `localStorage` (key `rtsp-lab:storage`), schema `{ streams: [{ source, quality, audio, crop }], key }`; data persists across browser sessions, old records without new fields are normalized.
- **RTSP → HLS relay** (`server/relay.mjs`, `server/index.mjs`):
  - Node.js + ffmpeg/ffprobe: H.264 is copied without re-encoding, other codecs are transcoded to H.264 (`libx264`), audio to AAC (or `-an` with `audio: off`);
  - quality profiles: `low` (up to 640 px, ~400 kbps), `middle` (up to 960 px, ~1 Mbps), `high` (up to 1280 px, ~2 Mbps);
  - HLS segments (~1 s), bitrate measurement, idle auto-stop, concurrent stream limit, REST API `/api/streams`;
  - shared playback composable `src/composables/useStreamPlayer.ts` for Main and Editor.
- **Docker** — multi-stage `Dockerfile` (`node:24-alpine`, ffmpeg inside the image) and `docker-compose.yml` (port 3000, `host.docker.internal` for RTSP sources on the host).
- **Interface** — dark theme, top menu centered (Main | Editor | Config | Options), PWA, ▶︎ favicon.
- **Code quality** — ESLint, TypeScript (`vue-tsc`), Vitest.

[1.29.7]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.29.7
[1.29.6]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.29.6
[1.29.5]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.29.5
[1.29.4]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.29.4
[1.29.3]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.29.3
[1.29.2]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.29.2
[1.29.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.29.1
[1.29.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.29.0
[1.28.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.28.0
[1.27.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.27.0
[1.26.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.26.0
[1.25.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.25.1
[1.25.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.25.0
[1.24.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.24.0
[1.23.12]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.23.12
[1.23.11]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.23.11
[1.23.10]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.23.10
[1.23.9]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.23.9
[1.23.8]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.23.8
[1.23.7]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.23.7
[1.23.6]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.23.6
[1.23.5]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.23.5
[1.23.4]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.23.4
[1.23.3]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.23.3
[1.23.2]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.23.2
[1.23.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.23.1
[1.23.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.23.0
[1.22.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.22.0
[1.21.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.21.1
[1.21.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.21.0
[1.20.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.20.0
[1.19.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.19.0
[1.18.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.18.0
[1.17.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.17.0
[1.16.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.16.1
[1.16.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.16.0
[1.15.4]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.15.4
[1.15.3]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.15.3
[1.15.2]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.15.2
[1.15.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.15.1
[1.15.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.15.0
[1.14.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.14.0
[1.13.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.13.0
[1.12.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.12.0
[1.11.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.11.1
[1.11.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.11.0
[1.10.3]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.10.3
[1.10.2]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.10.2
[1.10.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.10.1
[1.10.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.10.0
[1.9.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.9.0
[1.8.3]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.8.3
[1.8.2]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.8.2
[1.8.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.8.1
[1.8.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.8.0
[1.7.2]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.7.2
[1.7.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.7.1
[1.7.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.7.0
[1.6.4]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.6.4
[1.6.3]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.6.3
[1.6.2]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.6.2
[1.6.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.6.1
[1.6.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.6.0
[1.5.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.5.0
[1.4.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.4.1
[1.4.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.4.0
[1.3.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.3.0
[1.2.2]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.2.2
[1.2.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.2.1
[1.2.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.2.0
[1.1.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.1.1
[1.1.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.1.0
[1.0.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.0.0
