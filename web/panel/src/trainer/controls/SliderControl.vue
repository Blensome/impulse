<script setup lang="ts">
import { TwNumberField, TwSlider } from '@tweak/ui';
import { computed } from 'vue';

import type { Control } from '@/api';
import { useLanguage, useT } from '@/i18n/texts';

import { useDraft } from './useDraft';

const props = defineProps<{
    name: string;
    control: Extract<Control, { kind: 'slider' }>;
    value: number | undefined;
    disabled: boolean;
}>();
const emit = defineEmits<{ set: [value: number] }>();

const t = useT();
const tag = useLanguage();
const { shown, show, release } = useDraft(() => props.value);

// Reka commits before a keyboard update and skips the commit if a drag returns to its start.
// Only the model sends changes. Pointer capture determines how long a drag holds its draft.
let dragging = false;
function finishDrag(): void {
    dragging = false;
    release();
}
const moving = computed({
    get: () => shown.value ?? props.control.min,
    set: (next: number) => {
        if (props.disabled) return;
        show(next, dragging);
        emit('set', next);
    },
});
function typed(next: number | undefined): void {
    if (next !== undefined && next !== shown.value) moving.value = next;
}
</script>

<template>
    <div class="flex items-center gap-u-3">
        <TwSlider
            v-model="moving"
            look="ticks"
            cells
            :min="control.min"
            :max="control.max"
            :step="control.step"
            :aria-label="name"
            :disabled
            class="flex-1"
            @pointerdown.capture="dragging = true"
            @pointerup="finishDrag"
            @pointercancel="finishDrag"
            @lostpointercapture="finishDrag" />
        <TwNumberField
            :model-value="moving"
            compact
            :snap="false"
            :min="control.min"
            :max="control.max"
            :step="control.step"
            :aria-label="t('panel-control-value', { name })"
            :locale="tag"
            :disabled
            @update:model-value="typed" />
    </div>
</template>
