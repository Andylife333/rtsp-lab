<script setup lang="ts">
import { APP_VERSION } from '~/generated/app-version'

useConfigSync()

const links = [
  { name: 'Streams', label: 'Streams' },
  { name: 'Options', label: 'Options' },
  { name: 'Clouds', label: 'Clouds' },
  { name: 'Alerts', label: 'Alerts' },
  { name: 'Config', label: 'Config' },
  { name: 'Stats', label: 'Stats' },
  { name: 'About', label: 'About' },
] as const
</script>

<template>
  <div class="min-h-full">
    <header class="border-b border-gray-200 dark:border-gray-700">
      <nav class="mx-auto max-w-2xl flex flex-wrap items-center justify-center gap-1 px-6 py-3" aria-label="Main menu">
        <!-- Title = Main (/), the version in <sup> opens the versions page -->
        <span class="mr-1 flex items-baseline">
          <RouterLink
            :to="{ name: 'Main' }"
            class="rounded px-2 py-1.5 text-sm text-gray-800 font-semibold hover:bg-gray-500/10 dark:text-gray-100"
            exact-active-class="bg-teal-600/15 text-teal-700 dark:text-teal-300"
          >
            Rtsp-lab
          </RouterLink>
          <RouterLink
            :to="{ name: 'Versions' }"
            class="rounded px-1 py-1.5 text-xs text-teal-600 font-medium dark:text-teal-400 hover:underline"
            :title="`Version ${APP_VERSION} — all versions`"
            :aria-label="`Version ${APP_VERSION} — all versions`"
          >
            <sup>{{ APP_VERSION }}</sup>
          </RouterLink>
        </span>

        <RouterLink
          v-for="link in links"
          :key="link.name"
          :to="{ name: link.name }"
          class="rounded px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-500/10 dark:text-gray-300"
          exact-active-class="bg-teal-600/15 font-medium text-teal-700 dark:text-teal-300"
        >
          {{ link.label }}
        </RouterLink>
      </nav>
    </header>

    <RouterView />
  </div>
</template>
