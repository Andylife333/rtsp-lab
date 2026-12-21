<script setup lang="ts">
defineOptions({
  name: 'ConfigPage',
})

const store = useStorageStore()

const text = computed(() => JSON.stringify(store.data, null, 2))

onMounted(() => {
  store.hydrate()
})
</script>

<template>
  <div class="mx-auto max-w-2xl p-6">
    <h1 class="text-lg font-medium">
      Config
    </h1>
    <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
      Storage as JSON (read-only). Kept in the browser (localStorage) and preserved after the browser is closed.
    </p>

    <textarea
      :value="text"
      readonly
      rows="16"
      spellcheck="false"
      aria-label="Storage JSON"
      class="mt-4 w-full cursor-default resize-y border border-gray-300 rounded bg-transparent p-3 text-xs font-mono outline-none dark:border-gray-700 focus:border-teal-600"
    />
  </div>
</template>

<route lang="yaml">
name: Config
</route>
