import { computed, reactive, ref, shallowRef, watch } from 'vue';
import type { MapCommand, MapGroup, MapList, MapLook, MapPin } from '@/api';
import { bits, type ReadyMap } from '@/session/map';

export type Category = number | 'mine' | 'packs';
type Switch = keyof MapLook | 'teleport_only' | 'group';
type Group = MapGroup & { index: number; at: [number, number] };
type Header = { category: Category; name: string; checked: boolean | 'mixed'; count: string };
type Row = { key: string } & (Header | { pair: Group[] } | { pin: number });

export function tally([done, total]: [number, number]) {
    return done ? `${done}/${total}` : String(total);
}

/** An equal value keeps its identity, so its watchers stay quiet. */
function decoded(text: () => string) {
    const encoded = computed(text);
    return computed(() => bits(encoded.value));
}

function section(
    category: number,
    name: string,
    items: Group[],
    counts: MapList['groups'],
    hidden: Set<number>,
    manage: boolean,
) {
    let shown = 0;
    let done = 0;
    let total = 0;
    const cells: Group[] = [];
    for (const group of items) {
        const [found, count] = counts[group.index]!;
        if (!hidden.has(group.index)) shown++;
        done += found;
        total += count;
        if (manage || count) cells.push(group);
    }
    const checked = shown === items.length || (shown ? 'mixed' : false);
    const header = {
        key: `c${category}`,
        category,
        name,
        count: tally([done, total]),
        checked,
    } satisfies Row;
    return { header, cells };
}

/** The PC owns the list; this screen keeps navigation and input drafts. */
export function listing(data: () => ReadyMap, dispatch: (command: MapCommand) => void) {
    const { scene } = data();
    const current = computed(() => data().list);
    // A second tap can precede the PC's reply, even across a drawer reopen.
    const pending = reactive(new Map<Switch | 'pins' | number, boolean>());
    function send(change: MapCommand) {
        if (change.type === 'view') pending.clear();
        if (change.type === 'category') pending.set(change.category, change.shown);
        if (change.type === 'pins') pending.set('pins', change.shown);
        if (change.type === 'show_only') pending.set('group', true);
        dispatch(change);
    }
    function confirmed(type: Switch | 'pins') {
        if (type === 'group') return !!scope.value && !hidden.value.has(scope.value.index);
        if (type === 'teleport_only' || type === 'pins') return current.value[type];
        return current.value.look[type];
    }
    watch(current, () => {
        for (const [key, on] of pending) {
            const checked =
                typeof key === 'number' ? sections.value[key]?.header.checked : confirmed(key);
            if (checked === on) pending.delete(key);
        }
    });
    function toggle(type: Switch) {
        return computed({
            get: () => pending.get(type) ?? confirmed(type),
            set(on: boolean) {
                if (type === 'group') {
                    if (!scope.value) return;
                    const [category, group] = scope.value.at;
                    pending.set(type, on);
                    return send({ type, category, group, shown: on });
                }
                pending.set(type, on);
                send({ type, on });
            },
        });
    }
    const results = ref(false);
    const manage = ref(false);
    const folded = reactive(new Set<Category>());
    let index = 0;
    const groups = scene.categories.map((c, category) =>
        c.groups.map((g, slot): Group => ({ ...g, index: index++, at: [category, slot] })),
    );
    const groupOf = ({ group }: MapPin) => group && groups[group[0]]![group[1]];
    const scope = computed(() => {
        const at = current.value.scope;
        return at && groups[at[0]]![at[1]]!;
    });
    const found = computed(() => data().found);
    const off = decoded(() => current.value.hidden);
    const hidden = computed(() => new Set(off.value));
    const handles = decoded(() => current.value.places);
    const scoped = decoded(() => current.value.stage ?? '');
    const visible = computed(() => (current.value.stage === null ? handles.value : scoped.value));
    const regions = decoded(() => current.value.regions);
    const stage = computed(() => ({
        handles: visible.value,
        found: found.value,
        look: current.value.look,
        regions: regions.value,
    }));
    // A new view catalog or layer switch alone must not reindex the windowed rows.
    const counts = computed<MapList['groups']>((previous) => {
        const next = current.value.groups;
        return previous &&
            next.every(([done, total], i) => previous[i]![0] === done && previous[i]![1] === total)
            ? previous
            : next;
    });
    const sections = computed(() =>
        groups.map((items, i) =>
            section(i, scene.categories[i]!.name, items, counts.value, hidden.value, manage.value),
        ),
    );
    const hasLoose = scene.pins.some((pin) => !pin.group);
    const hasMine = hasLoose && scene.pins.some((pin) => !pin.group && pin.mine);
    const pins = computed(() => pending.get('pins') ?? current.value.pins);
    const loose = computed(() => {
        const rows: Record<'mine' | 'packs', Row[]> = { mine: [], packs: [] };
        if (hasLoose)
            for (const pin of handles.value) {
                const item = scene.pins[pin]!;
                if (!item.group) rows[item.mine ? 'mine' : 'packs'].push({ key: `p${pin}`, pin });
            }
        return rows;
    });
    const rows = computed(() => {
        const rows: Row[] = [];
        for (const category of ['mine', 'packs'] as const) {
            const items = loose.value[category];
            if (!items.length && !(category === 'mine' && hasMine && manage.value)) continue;
            rows.push({
                key: category,
                category,
                name: '',
                count: String(items.length),
                checked: pins.value,
            });
            if (!folded.has(category)) for (const item of items) rows.push(item);
        }
        for (const { header, cells } of sections.value) {
            if (!cells.length) continue;
            const checked = pending.get(header.category);
            rows.push(checked === undefined ? header : { ...header, checked });
            if (folded.has(header.category)) continue;
            for (let i = 0; i < cells.length; i += 2) {
                const pair = cells.slice(i, i + 2);
                rows.push({ key: `g${pair[0]!.index}:${pair[1]?.index ?? ''}`, pair });
            }
        }
        return rows;
    });
    // A late list of a retired watch can seed the field before the first keystroke.
    const draft = ref<string>();
    const query = computed({
        get: () => draft.value ?? current.value.query,
        set(text: string) {
            draft.value = text;
            manage.value = false;
            send({ type: 'query', query: text });
        },
    });
    const filter = computed(() => {
        const { view } = current.value;
        return view?.kind === 'builtin' ? view.view : view?.id;
    });
    const root = shallowRef({ y: 0 });
    const group = shallowRef({ y: 0 });
    const scroll = computed(() => (scope.value ? group.value : root.value));
    watch([query, filter, results, manage], () => {
        root.value = { y: 0 };
        group.value = { y: 0 };
    });
    watch(scope, () => {
        // A group's scope replaces the category controls and vice versa.
        for (const key of pending.keys())
            if (typeof key === 'number' || key === 'group') pending.delete(key);
        group.value = { y: 0 };
    });
    return {
        scene,
        current,
        query,
        results,
        manage,
        found,
        folded,
        hidden,
        rows,
        groupOf,
        handles,
        stage,
        visible,
        filter,
        scroll,
        scope,
        onMap: toggle('group'),
        teleportOnly: toggle('teleport_only'),
        labels: toggle('labels'),
        regions: toggle('regions'),
        clusters: toggle('clusters'),
        send,
    };
}

export type Listing = ReturnType<typeof listing>;
