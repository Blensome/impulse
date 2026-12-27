import { mount } from '@vue/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import EngineTabs from '@/library/ui/EngineTabs.vue';
import LibraryDrawer from '@/library/ui/LibraryDrawer.vue';
import { receive, useSession } from '@/session/store';
import * as layout from '@/shared/wide';
import { play } from '../../demo';

import App from './App.vue';

afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
});

it('shows the open game and its mods as the app sends them', async () => {
    const app = mount(App, { attachTo: document.body });
    play();
    await nextTick();
    expect(app.text()).toContain('Ashfall Frontier');
    expect(app.text()).toContain('Unlimited Health');
    expect(app.find('[aria-label="Unlimited Health"]').exists()).toBe(true);
    app.unmount();
});

it('keeps the engine tabs and their focus while a new sheet comes', async () => {
    const app = mount(App, { attachTo: document.body });
    play();
    await nextTick();
    const { trainer } = useSession();
    const tab = app.getComponent(EngineTabs).get('button').element;
    tab.focus();
    receive({ ...trainer!, sheet: trainer!.sheet + 1 });
    await nextTick();
    expect(document.activeElement).toBe(tab);
    app.unmount();
});

it('leaves the phone library closed after browsing in the wide sidebar', async () => {
    const wide = ref(false);
    vi.spyOn(layout, 'useWide').mockReturnValue(wide);
    const app = mount(App, { attachTo: document.body });
    play();
    await nextTick();
    await app.get('footer [aria-label="Library"]').trigger('click');
    expect(app.getComponent(LibraryDrawer).props('open')).toBe(true);
    wide.value = true;
    await nextTick();
    expect(app.findComponent(LibraryDrawer).exists()).toBe(false);
    wide.value = false;
    await nextTick();
    expect(app.getComponent(LibraryDrawer).props('open')).toBe(false);
    app.unmount();
});

it('speaks the language the app names, over its own layer', async () => {
    const app = mount(App, { attachTo: document.body });
    receive({ type: 'locale', tag: 'ja', layers: ['panel-run-start = 開始！\n'], script: 'ja' });
    await nextTick();
    expect(document.documentElement.lang).toBe('ja');
    expect(app.text()).toContain('開始！');
    app.unmount();
});
