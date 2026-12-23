<script setup lang="ts">
import type { EmailConfig } from '~/stores/storage'

defineOptions({
  name: 'AlertsPage',
})

useHead({
  title: 'Alerts — rtsp-lab',
})

const store = useStorageStore()

const draft = reactive({
  enabled: false,
  smtpHost: '',
  smtpPort: 587,
  secure: false,
  username: '',
  password: '',
  from: '',
  to: '',
})

const normalized = computed<EmailConfig>(() => {
  const port = Number(draft.smtpPort)
  return {
    enabled: draft.enabled,
    smtpHost: draft.smtpHost.trim(),
    smtpPort: Number.isFinite(port) ? Math.min(65535, Math.max(1, Math.round(port))) : 587,
    secure: draft.secure,
    username: draft.username.trim(),
    password: draft.password,
    from: draft.from.trim(),
    to: draft.to.trim(),
  }
})

const hasChanges = computed(() => JSON.stringify(normalized.value) !== JSON.stringify(store.data.email))

function readDraft() {
  Object.assign(draft, store.data.email)
}

function save() {
  store.setEmail(normalized.value)
  readDraft()
}

watch(
  () => store.data.email,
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
      Alerts
    </h1>
    <p class="mt-1 text-gray-500 dark:text-gray-400">
      Notification channels for relay alerts.
    </p>

    <section class="mt-4 border border-gray-200 rounded p-4 dark:border-gray-700">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-medium">
          Email
        </h2>
        <label class="inline-flex cursor-pointer items-center gap-2 text-xs">
          <input v-model="draft.enabled" type="checkbox" class="cursor-pointer accent-teal-600">
          Enabled
        </label>
      </div>
      <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
        Email notification settings (SMTP server and recipients). Saved in the config JSON as
        <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">email</code>.
      </p>

      <div class="mt-4 space-y-3">
        <div class="flex flex-wrap gap-3">
          <label class="min-w-0 flex-1">
            <span class="text-xs text-gray-500 dark:text-gray-400">SMTP host</span>
            <input
              v-model="draft.smtpHost"
              type="text"
              placeholder="smtp.example.com"
              spellcheck="false"
              autocomplete="off"
              class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
            >
          </label>

          <label class="w-32 shrink-0">
            <span class="text-xs text-gray-500 dark:text-gray-400">SMTP port</span>
            <input
              v-model.number="draft.smtpPort"
              type="number"
              min="1"
              max="65535"
              class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600"
            >
          </label>
        </div>

        <label class="inline-flex cursor-pointer items-center gap-2 text-xs">
          <input v-model="draft.secure" type="checkbox" class="cursor-pointer accent-teal-600">
          Use TLS/SSL (SMTPS, usually port 465)
        </label>

        <div class="flex flex-wrap gap-3">
          <label class="min-w-0 flex-1">
            <span class="text-xs text-gray-500 dark:text-gray-400">Username</span>
            <input
              v-model="draft.username"
              type="text"
              autocomplete="off"
              spellcheck="false"
              class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600"
            >
          </label>

          <label class="min-w-0 flex-1">
            <span class="text-xs text-gray-500 dark:text-gray-400">Password</span>
            <input
              v-model="draft.password"
              type="password"
              autocomplete="new-password"
              class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600"
            >
          </label>
        </div>

        <div class="flex flex-wrap gap-3">
          <label class="min-w-0 flex-1">
            <span class="text-xs text-gray-500 dark:text-gray-400">From</span>
            <input
              v-model="draft.from"
              type="email"
              placeholder="rtsp-lab@example.com"
              autocomplete="off"
              spellcheck="false"
              class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
            >
          </label>

          <label class="min-w-0 flex-1">
            <span class="text-xs text-gray-500 dark:text-gray-400">To</span>
            <input
              v-model="draft.to"
              type="email"
              placeholder="alerts@example.com"
              autocomplete="off"
              spellcheck="false"
              class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
            >
          </label>
        </div>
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
name: Alerts
</route>
