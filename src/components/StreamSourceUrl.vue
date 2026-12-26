<script setup lang="ts">
import { computed } from 'vue'
import { parseSourceUrl } from '~/utils/source-url'

const props = defineProps<{ source: string }>()
const parts = computed(() => parseSourceUrl(props.source))
</script>

<template>
  <template v-if="parts.secret">
    <span>{{ parts.prefix }}</span><span class="source-secret" aria-hidden="true">{{ parts.secret }}</span><span>{{ parts.suffix }}</span>
  </template>
  <template v-else>
    {{ source || '— no source —' }}
  </template>
</template>

<style scoped>
.source-secret {
  filter: blur(2px);
  user-select: none;
}
</style>
