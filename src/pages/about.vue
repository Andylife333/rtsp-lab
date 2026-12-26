<script setup lang="ts">
import { APP_VERSION } from '~/generated/app-version'

defineOptions({
  name: 'AboutPage',
})

useHead({
  title: 'About — rtsp-lab',
})
</script>

<template>
  <div class="mx-auto max-w-2xl p-6 text-sm leading-relaxed">
    <h1 class="text-lg font-medium">
      About rtsp-lab
    </h1>

    <p class="mt-4 text-gray-600 dark:text-gray-300">
      rtsp-lab is a compact web application for watching and managing RTSP camera streams directly from a browser.
    </p>

    <p class="mt-3 text-gray-600 dark:text-gray-300">
      Browsers cannot play RTSP natively, so the app ships with a small Node.js relay that uses ffmpeg to pull RTSP
      sources and repackage them as HLS. H.264 video is passed through untouched, other codecs are transcoded to H.264
      with a selectable quality profile (low, middle or high), and audio can be kept as AAC or switched off. Each stream
      may also define a crop region that is applied in the Main slider.
    </p>

    <p class="mt-3 text-gray-600 dark:text-gray-300">
      The Streams page lets you add, edit and remove streams: change the source URL, quality, audio and crop area, then save
      and preview the result. Config shows the synchronized storage JSON, and Options holds the motion and sound
      thresholds. Main presents your saved streams as a horizontal slider with playback and a scrollable activity
      timeline below it, showing frame-change and sound-level heatmaps.
    </p>

    <p class="mt-3 text-gray-600 dark:text-gray-300">
      The timeline is powered by lightweight background monitors on the relay: one ffmpeg process per source compares
      low-resolution frames and measures the audio level once per second. Configuration and activity history are kept in
      a local SQLite database on the server for 30 days by default, and the monitors continue collecting data even when
      the browser is closed.
    </p>

    <p class="mt-3 text-gray-600 dark:text-gray-300">
      Everything runs in a single Docker container that bundles the frontend, Node.js and ffmpeg. The interface is built
      with Vue 3, Vite, TypeScript and UnoCSS and was inspired by the Vitesse starter template.
    </p>

    <p class="mt-5 text-xs text-gray-500 dark:text-gray-400">
      Version {{ APP_VERSION }} · MIT License ·
      <a
        href="https://github.com/Andylife333/rtsp-lab"
        target="_blank"
        rel="noopener noreferrer"
        class="text-teal-600 dark:text-teal-400 hover:underline"
      >Source code on GitHub</a> ·
      Author:
      <a
        href="https://t.me/Andysmoon"
        target="_blank"
        rel="noopener noreferrer"
        data-tooltip="@Andysmoon"
        class="text-teal-600 dark:text-teal-400 hover:underline"
      >Andylife</a>
    </p>
  </div>
</template>

<route lang="yaml">
name: About
</route>
