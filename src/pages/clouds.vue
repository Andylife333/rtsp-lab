<script setup lang="ts">
import type { WebdavConfig } from '~/stores/storage'

defineOptions({
  name: 'CloudsPage',
})

useHead({
  title: 'Clouds — rtsp-lab',
})

const store = useStorageStore()

const draft = reactive<WebdavConfig>({
  enabled: false,
  url: '',
  username: '',
  password: '',
  remotePath: '',
})

const normalized = computed<WebdavConfig>(() => ({
  enabled: draft.enabled,
  url: draft.url.trim(),
  username: draft.username.trim(),
  password: draft.password,
  remotePath: draft.remotePath.trim(),
}))

const hasChanges = computed(() => JSON.stringify(normalized.value) !== JSON.stringify(store.data.webdav))

function readDraft() {
  Object.assign(draft, store.data.webdav)
}

function save() {
  store.setWebdav(normalized.value)
  readDraft()
}

watch(
  () => store.data.webdav,
  () => {
    if (!hasChanges.value)
      readDraft()
  },
  { deep: true },
)

onMounted(() => {
  store.hydrate()
  readDraft()
})
</script>

<template>
  <div class="mx-auto max-w-2xl p-6 text-sm">
    <h1 class="text-lg font-medium">
      Clouds
    </h1>
    <p class="mt-1 text-gray-500 dark:text-gray-400">
      Cloud storage connections for the relay.
    </p>

    <section class="mt-4 border border-gray-200 rounded p-4 dark:border-gray-700">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-medium">
          WebDAV
        </h2>
        <label class="inline-flex cursor-pointer items-center gap-2 text-xs">
          <input v-model="draft.enabled" type="checkbox" class="cursor-pointer accent-teal-600">
          Enabled
        </label>
      </div>
      <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
        WebDAV connection settings (used for uploading recorded media to the cloud). Saved in the config JSON as
        <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">webdav</code>.
      </p>

      <div class="mt-4 space-y-3">
        <label class="block">
          <span class="text-xs text-gray-500 dark:text-gray-400">URL</span>
          <input
            v-model="draft.url"
            type="url"
            placeholder="https://webdav.example.com/remote.php/dav/files/user/"
            spellcheck="false"
            autocomplete="off"
            class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
          >
        </label>

        <label class="block">
          <span class="text-xs text-gray-500 dark:text-gray-400">Remote path</span>
          <input
            v-model="draft.remotePath"
            type="text"
            placeholder="/rtsp-lab"
            spellcheck="false"
            autocomplete="off"
            class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
          >
        </label>

        <label class="block">
          <span class="text-xs text-gray-500 dark:text-gray-400">Username</span>
          <input
            v-model="draft.username"
            type="text"
            autocomplete="off"
            spellcheck="false"
            class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600"
          >
        </label>

        <label class="block">
          <span class="text-xs text-gray-500 dark:text-gray-400">Password</span>
          <input
            v-model="draft.password"
            type="password"
            autocomplete="new-password"
            class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600"
          >
        </label>
      </div>
    </section>

    <div class="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-gray-200 pt-4 dark:border-gray-700">
      <span v-if="hasChanges" class="text-xs text-amber-600 dark:text-amber-400">Unsaved changes</span>
      <button
        type="button"
        class="cursor-pointer rounded bg-teal-600 px-4 py-1.5 text-sm text-white font-medium disabled:cursor-default hover:bg-teal-700 disabled:opacity-40"
        :disabled="!hasChanges"
        @click="save"
      >
        Save
      </button>
    </div>
  </div>
</template>

<route lang="yaml">
name: Clouds
</route>
