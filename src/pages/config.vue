<script setup lang="ts">
import qrcode from 'qrcode-generator'
import { parseStorage } from '~/stores/storage'

defineOptions({
  name: 'ConfigPage',
})

const store = useStorageStore()

const text = computed(() => JSON.stringify(store.data, null, 2))

const notice = ref('')
const noticeError = ref(false)
let noticeTimer: ReturnType<typeof setTimeout> | null = null

const qrDialogOpen = ref(false)
const qrDataUrl = ref('')

const importDialogOpen = ref(false)
const importText = ref('')
const importHint = ref('')
const importError = ref('')
const importTextareaEl = ref<HTMLTextAreaElement | null>(null)

function setNotice(message: string, isError = false) {
  notice.value = message
  noticeError.value = isError
  if (noticeTimer)
    clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    notice.value = ''
    noticeTimer = null
  }, 4000)
}

async function copyConfig() {
  const data = text.value
  try {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(data)
        setNotice('Copied to clipboard')
        return
      }
      catch {}
    }
    const area = document.createElement('textarea')
    area.value = data
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.left = '-9999px'
    document.body.appendChild(area)
    area.select()
    let copied = false
    try {
      copied = document.execCommand('copy')
    }
    catch {}
    document.body.removeChild(area)
    if (copied)
      setNotice('Copied to clipboard')
    else
      setNotice('Failed to copy to clipboard', true)
  }
  catch (e) {
    setNotice(e instanceof Error ? e.message : 'Failed to copy to clipboard', true)
  }
}

function showQrCode() {
  const data = text.value
  try {
    const qr = qrcode(0, 'L')
    qr.addData(data)
    qr.make()
    qrDataUrl.value = qr.createDataURL(6, 4)
    qrDialogOpen.value = true
  }
  catch (e) {
    const bytes = new TextEncoder().encode(data).length
    const message = e instanceof Error ? e.message : String(e)
    if (/overflow|too long|length/i.test(message))
      setNotice(`JSON is too large for a QR code (${bytes} bytes; max ~2953)`, true)
    else
      setNotice(`Failed to create QR code: ${message}`, true)
  }
}

function closeQrDialog() {
  qrDialogOpen.value = false
}

function applyImportedJson(raw: string) {
  const trimmed = raw.trim()
  if (!trimmed)
    throw new Error('Clipboard is empty')
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  }
  catch {
    throw new Error('Clipboard does not contain valid JSON')
  }
  const result = parseStorage(parsed)
  if (!result.data)
    throw new Error(result.error || 'Invalid config JSON')
  store.setData(result.data)
}

function openImportDialog(hint: string) {
  importText.value = ''
  importError.value = ''
  importHint.value = hint
  importDialogOpen.value = true
  nextTick(() => importTextareaEl.value?.focus())
}

function closeImportDialog() {
  importDialogOpen.value = false
  importText.value = ''
  importError.value = ''
}

async function importConfig() {
  if (navigator.clipboard?.readText) {
    try {
      const raw = await navigator.clipboard.readText()
      applyImportedJson(raw)
      qrDialogOpen.value = false
      setNotice('Config imported from clipboard')
      return
    }
    catch (e) {
      const message = e instanceof Error ? e.message : ''
      if (message && !/permission|denied|notallowed|clipboard/i.test(message)) {
        setNotice(message, true)
        return
      }
    }
  }
  openImportDialog('Clipboard access is unavailable on this page (requires localhost/HTTPS or permission). Paste the JSON below (Ctrl+V) and press Import.')
}

function confirmImportDialog() {
  try {
    applyImportedJson(importText.value)
    closeImportDialog()
    qrDialogOpen.value = false
    setNotice('Config imported from clipboard')
  }
  catch (e) {
    importError.value = e instanceof Error ? e.message : 'Import failed'
  }
}

function onWindowKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape')
    return
  if (importDialogOpen.value)
    closeImportDialog()
  else if (qrDialogOpen.value)
    closeQrDialog()
}

onMounted(() => {
  store.hydrate()
  window.addEventListener('keydown', onWindowKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown)
  if (noticeTimer)
    clearTimeout(noticeTimer)
})
</script>

<template>
  <div class="mx-auto max-w-2xl p-6">
    <h1 class="text-lg font-medium">
      Config
    </h1>
    <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
      Storage as JSON (read-only). Kept in the browser (localStorage) and synced with the server. Use the buttons
      below to copy it, show it as a QR code, or import JSON from the clipboard (replaces the current config).
    </p>

    <textarea
      :value="text"
      readonly
      rows="16"
      spellcheck="false"
      aria-label="Storage JSON"
      class="mt-4 w-full cursor-default resize-y border border-gray-300 rounded bg-transparent p-3 text-xs font-mono outline-none dark:border-gray-700 focus:border-teal-600"
    />

    <div class="mt-3 flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="h-8 w-8 inline-flex shrink-0 cursor-pointer items-center justify-center border border-gray-300 rounded text-gray-600 dark:border-gray-600 hover:bg-gray-500/10 dark:text-gray-300"
        title="Copy to clipboard"
        aria-label="Copy to clipboard"
        @click="copyConfig"
      >
        <span class="i-carbon-copy-to-clipboard block text-base" />
      </button>
      <button
        type="button"
        class="h-8 w-8 inline-flex shrink-0 cursor-pointer items-center justify-center border border-gray-300 rounded text-gray-600 dark:border-gray-600 hover:bg-gray-500/10 dark:text-gray-300"
        title="Show QR code"
        aria-label="Show QR code"
        @click="showQrCode"
      >
        <span class="i-carbon-qr-code block text-base" />
      </button>
      <button
        type="button"
        class="h-8 w-8 inline-flex shrink-0 cursor-pointer items-center justify-center border border-gray-300 rounded text-gray-600 dark:border-gray-600 hover:bg-gray-500/10 dark:text-gray-300"
        title="Import from clipboard"
        aria-label="Import from clipboard"
        @click="importConfig"
      >
        <span class="i-carbon-paste block text-base" />
      </button>

      <span
        v-if="notice"
        class="text-xs"
        :class="noticeError ? 'text-red-600 dark:text-red-400' : 'text-teal-600 dark:text-teal-400'"
      >{{ notice }}</span>
    </div>

    <Teleport to="body">
      <div
        v-if="qrDialogOpen"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Config QR code"
        @click.self="closeQrDialog"
      >
        <div class="max-w-md w-full overflow-hidden border border-gray-300 rounded-lg bg-white text-gray-900 shadow-xl">
          <div class="flex items-center justify-between gap-3 border-b border-gray-200 px-3 py-2">
            <span class="text-sm font-medium">Config QR code</span>
            <button
              type="button"
              class="h-6 w-6 inline-flex shrink-0 cursor-pointer items-center justify-center rounded text-gray-500 hover:bg-gray-500/10"
              aria-label="Close"
              title="Close"
              @click="closeQrDialog"
            >
              ✕
            </button>
          </div>
          <div class="flex justify-center p-5">
            <img
              :src="qrDataUrl"
              alt="Config QR code"
              class="block h-auto max-w-80 w-full"
              style="image-rendering: pixelated;"
            >
          </div>
          <p class="px-4 pb-4 text-center text-xs text-gray-500">
            QR code contains the current config JSON
          </p>
        </div>
      </div>
    </Teleport>

    <Teleport to="body">
      <div
        v-if="importDialogOpen"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Import from clipboard"
        @click.self="closeImportDialog"
      >
        <div class="max-w-lg w-full overflow-hidden border border-gray-300 rounded-lg bg-white text-xs shadow-xl dark:border-gray-700 dark:bg-gray-900">
          <div class="flex items-center justify-between gap-3 border-b border-gray-200 px-3 py-2 dark:border-gray-700">
            <span class="text-sm font-medium">Import from clipboard</span>
            <button
              type="button"
              class="h-6 w-6 inline-flex shrink-0 cursor-pointer items-center justify-center rounded text-gray-500 hover:bg-gray-500/10 dark:text-gray-400"
              aria-label="Close"
              title="Close"
              @click="closeImportDialog"
            >
              ✕
            </button>
          </div>
          <div class="p-4">
            <p class="text-gray-600 dark:text-gray-300">
              {{ importHint }}
            </p>
            <textarea
              ref="importTextareaEl"
              v-model="importText"
              rows="12"
              spellcheck="false"
              placeholder="Config JSON"
              aria-label="Config JSON to import"
              class="mt-3 w-full resize-y border border-gray-300 rounded bg-transparent p-3 text-xs font-mono outline-none dark:border-gray-700 focus:border-teal-600"
            />
            <p v-if="importError" class="mt-2 text-red-600 dark:text-red-400">
              {{ importError }}
            </p>
            <div class="mt-4 flex justify-end gap-2">
              <button
                type="button"
                class="cursor-pointer border border-gray-300 rounded px-3 py-1 dark:border-gray-600 hover:bg-gray-500/10"
                @click="closeImportDialog"
              >
                Cancel
              </button>
              <button
                type="button"
                class="cursor-pointer rounded bg-teal-600 px-3 py-1 text-white font-medium hover:bg-teal-700"
                @click="confirmImportDialog"
              >
                Import
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<route lang="yaml">
name: Config
</route>
