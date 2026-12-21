<script setup lang="ts">
const links = [
  { name: 'Main', label: 'Main' },
  { name: 'Editor', label: 'Editor' },
  { name: 'Config', label: 'Config' },
  { name: 'Options', label: 'Options' },
] as const
</script>

<template>
  <div class="min-h-full">
    <header class="border-b border-gray-200 dark:border-gray-700">
      <nav class="mx-auto max-w-2xl flex flex-wrap items-center justify-center gap-1 px-6 py-3" aria-label="Главное меню">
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
