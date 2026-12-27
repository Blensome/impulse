import { mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import SliderControl from './SliderControl.vue';

const props = {
    name: 'Speed',
    control: { kind: 'slider', min: 0, max: 100, step: 1 } as const,
    value: 10,
    disabled: false,
};

afterEach(() => vi.useRealTimers());

it('sends a key step once and follows the next value after the echo', async () => {
    const view = mount(SliderControl, { props });
    const grip = view.get('[role="slider"]');
    await grip.trigger('keydown', { key: 'ArrowRight' });
    expect(view.emitted('set')).toEqual([[11]]);
    await view.setProps({ value: 11 });
    await view.setProps({ value: 23 });
    expect(grip.attributes('aria-valuenow')).toBe('23');
    view.unmount();
});

it('releases a drag that returned to its start, even without a change to commit', async () => {
    vi.useFakeTimers();
    const view = mount(SliderControl, { props });
    const grip = view.get('[role="slider"]');
    const track = view.get('[data-slider-impl]');
    // The grip spans ten pixels, leaving a hundred pixels of travel.
    Object.defineProperty(grip.element, 'clientWidth', { value: 10 });
    Object.assign(grip.element, { getBoundingClientRect: () => ({ left: 50 }) });
    Object.assign(track.element, {
        getBoundingClientRect: () => ({ left: 0, width: 110 }),
        setPointerCapture() {},
        hasPointerCapture: () => true,
        releasePointerCapture() {},
    });
    await track.trigger('pointerdown', { clientX: 55 });
    vi.advanceTimersByTime(2000);
    await nextTick();
    expect(grip.attributes('aria-valuenow')).toBe('50');
    await track.trigger('pointermove', { clientX: 55 });
    await track.trigger('pointermove', { clientX: 15 });
    await track.trigger('pointerup');
    expect(view.emitted('set')).toEqual([[50], [10]]);
    expect(grip.attributes('aria-valuenow')).toBe('10');
    await view.setProps({ value: 23 });
    vi.advanceTimersByTime(2000);
    await nextTick();
    expect(grip.attributes('aria-valuenow')).toBe('23');
    view.unmount();
});
