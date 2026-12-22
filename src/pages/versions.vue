<script setup lang="ts">
import { APP_VERSION, CHANGELOG } from '~/generated/app-version'

defineOptions({
  name: 'VersionsPage',
})

const VISIBLE_RELEASES = 10
const visibleReleases = CHANGELOG.slice(0, VISIBLE_RELEASES)
const hasOlderReleases = CHANGELOG.length > VISIBLE_RELEASES

function formatDate(date: string | null) {
  if (!date)
    return ''
  const [year, month, day] = date.split('-')
  return year && month && day ? `${day}.${month}.${year}` : date
}

useHead({
  title: 'Versions — rtsp-lab',
})
</script>

<template>
  <div class="mx-auto max-w-2xl p-6">
    <section class="flex flex-wrap items-end justify-between gap-4 border border-gray-200 rounded p-5 dark:border-gray-700">
      <div>
        <div class="text-xs text-gray-500 tracking-wide uppercase dark:text-gray-400">
          Current version
        </div>
        <div class="mt-1 text-3xl font-bold">
          v{{ APP_VERSION }}
        </div>
      </div>
      <div class="text-right text-sm text-gray-500 dark:text-gray-400">
        <div>
          Author:
          <a
            href="https://github.com/Andylife333"
            target="_blank"
            rel="noopener noreferrer"
            class="text-teal-600 dark:text-teal-400 hover:underline"
          >Andylife</a>
        </div>
        <div v-if="CHANGELOG[0]?.date">
          {{ formatDate(CHANGELOG[0].date) }}
        </div>
      </div>
    </section>

    <div v-if="visibleReleases.length" class="mt-5 space-y-4">
      <article
        v-for="release in visibleReleases"
        :key="release.version"
        class="border border-gray-200 rounded p-5 dark:border-gray-700"
      >
        <h2 class="flex flex-wrap items-center gap-2 text-lg font-semibold">
          <span>v{{ release.version }}</span>
          <span
            v-if="release.version === APP_VERSION"
            class="rounded-full bg-teal-600/15 px-2 py-0.5 text-xs text-teal-700 font-medium dark:text-teal-300"
          >
            current
          </span>
          <span v-if="release.date" class="ml-auto text-xs text-gray-500 font-normal dark:text-gray-400">
            {{ formatDate(release.date) }}
          </span>
        </h2>

        <p v-if="release.summary" class="mt-2 text-sm text-gray-600 dark:text-gray-300">
          {{ release.summary }}
        </p>

        <div v-for="section in release.sections" :key="section.title" class="mt-4">
          <h3 class="text-xs text-gray-500 font-semibold tracking-wide uppercase dark:text-gray-400">
            {{ section.title }}
          </h3>
          <ul class="mt-1.5 list-disc pl-5 text-sm space-y-1">
            <li v-for="(item, index) in section.items" :key="index">
              {{ item }}
            </li>
          </ul>
        </div>
      </article>
    </div>

    <p v-else class="mt-5 text-sm text-gray-500 dark:text-gray-400">
      No releases yet.
    </p>

    <p v-if="hasOlderReleases" class="mt-4 text-center text-sm">
      <a
        href="https://github.com/Andylife333/rtsp-lab/releases"
        target="_blank"
        rel="noopener noreferrer"
        class="text-teal-600 dark:text-teal-400 hover:underline"
      >Older versions on GitHub →</a>
    </p>
  </div>
</template>

<route lang="yaml">
name: Versions
</route>
