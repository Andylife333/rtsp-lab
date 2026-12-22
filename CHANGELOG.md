# Changelog

All notable changes to the **rtsp-lab** project.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/) (`MAJOR.MINOR.PATCH`). The project grew out of the [Vitesse](https://github.com/antfu-collective/vitesse) template (Vue 3 + Vite).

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

[1.4.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.4.1
[1.4.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.4.0
[1.3.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.3.0
[1.2.2]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.2.2
[1.2.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.2.1
[1.2.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.2.0
[1.1.1]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.1.1
[1.1.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.1.0
[1.0.0]: https://github.com/Andylife333/rtsp-lab/releases/tag/v1.0.0
