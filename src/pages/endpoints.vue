<script setup lang="ts">
import type { EmailEndpoint, EndpointConfig, WebdavEndpoint } from '~/stores/storage'
import { DEFAULT_EMAIL_ENDPOINT, DEFAULT_WEBDAV_ENDPOINT } from '~/stores/storage'

defineOptions({
  name: 'EndpointsPage',
})

useHead({
  title: 'Endpoints — rtsp-lab',
})

const store = useStorageStore()

const webdavDraft = reactive<WebdavEndpoint>({ ...DEFAULT_WEBDAV_ENDPOINT })
const emailDraft = ref('')

const endpointsValue = computed<EndpointConfig[]>(() => [
  {
    type: 'webdav',
    enabled: webdavDraft.enabled,
    url: webdavDraft.url.trim(),
    username: webdavDraft.username.trim(),
    password: webdavDraft.password,
    remotePath: webdavDraft.remotePath.trim(),
  },
  {
    type: 'email',
    email: emailDraft.value.trim(),
  },
])

const hasChanges = computed(() => JSON.stringify(endpointsValue.value) !== JSON.stringify(store.data.endpoints))

function readDraft() {
  const webdav = store.data.endpoints.find((endpoint): endpoint is WebdavEndpoint => endpoint.type === 'webdav')
  const email = store.data.endpoints.find((endpoint): endpoint is EmailEndpoint => endpoint.type === 'email')
  Object.assign(webdavDraft, webdav ?? DEFAULT_WEBDAV_ENDPOINT)
  emailDraft.value = email?.email ?? DEFAULT_EMAIL_ENDPOINT.email
}

function save() {
  store.setEndpoints(endpointsValue.value)
  readDraft()
}

watch(
  () => store.data.endpoints,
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
      Endpoints
    </h1>
    <p class="mt-1 text-gray-500 dark:text-gray-400">
      Cloud and notification endpoints. Stored as the <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">endpoints</code> array in the config JSON.
    </p>

    <section class="mt-4 border border-gray-200 rounded p-4 dark:border-gray-700">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-medium">
          WebDAV
        </h2>
        <label class="inline-flex cursor-pointer items-center gap-2 text-xs">
          <input v-model="webdavDraft.enabled" type="checkbox" class="cursor-pointer accent-teal-600">
          Enabled
        </label>
      </div>
      <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
        WebDAV connection settings (used for uploading recorded media to the cloud).
      </p>

      <div class="mt-4 space-y-3">
        <label class="block">
          <span class="text-xs text-gray-500 dark:text-gray-400">URL</span>
          <input
            v-model="webdavDraft.url"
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
            v-model="webdavDraft.remotePath"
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
            v-model="webdavDraft.username"
            type="text"
            autocomplete="off"
            spellcheck="false"
            class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600"
          >
        </label>

        <label class="block">
          <span class="text-xs text-gray-500 dark:text-gray-400">Password</span>
          <input
            v-model="webdavDraft.password"
            type="password"
            autocomplete="new-password"
            class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600"
          >
        </label>
      </div>
    </section>

    <section class="mt-4 border border-gray-200 rounded p-4 dark:border-gray-700">
      <h2 class="font-medium">
        Email
      </h2>
      <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
        Recipient email address for notifications. Sending is configured in Options → Sender mail.
      </p>
      <label class="mt-4 block">
        <span class="text-xs text-gray-500 dark:text-gray-400">Email</span>
        <input
          v-model="emailDraft"
          type="email"
          placeholder="alerts@example.com"
          autocomplete="off"
          spellcheck="false"
          class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
        >
      </label>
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
name: Endpoints
</route>
