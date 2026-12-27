import type { GeoJSONSource, Map as MapLibre } from 'maplibre-gl';
import type { MapPin } from '@/api';
import { flipped, places, remarked } from './plane';

export type Drawn = { handles: number[]; found: ReadonlySet<number> };

// MapLibre can retain unsettled worker requests after removal. Release their scene callbacks on abort.
export function worker<T>(job: Promise<T>, signal: AbortSignal) {
    return new Promise<T>((resolve, reject) => {
        const cancel = () => reject(signal.reason);
        signal.addEventListener('abort', cancel, { once: true });
        job.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
    });
}

const same = (a: number[], b: number[]) => a.length === b.length && a.every((id, i) => id === b[i]);

/** Brings the pins' source to the newest filter and Found, one request at a time. `stale`: the drawn tiles are old. */
export function pinSource(
    map: MapLibre,
    pins: MapPin[],
    signal: AbortSignal,
    stale: () => void,
    failed: () => void,
    initial: Drawn,
) {
    let { handles, found } = initial;
    let clustering: boolean | undefined;
    let loading = false;
    let painted = true;
    let sent: ReturnType<typeof places> | undefined;
    // What the source lacks: all points, or only the visible ones whose Found flipped.
    let full = false;
    const dirty = new Set<number>();
    let shown: Set<number> | undefined;

    /** Whether the source lacks anything of `ids` and `marks`. */
    function lacks(ids: number[], marks: ReadonlySet<number>) {
        if (ids !== handles && !same(ids, handles)) {
            shown = undefined;
            full = true;
            dirty.clear();
        }
        if (full || marks === found) return full;
        let change = false;
        for (const id of flipped(found, marks)) {
            if (handles.length < pins.length) {
                shown ??= new Set(handles);
                if (!shown.has(id)) continue;
            }
            // A second flip before the send restores what the source holds.
            if (!dirty.delete(id)) dirty.add(id);
            change = true;
        }
        return change;
    }

    async function replace(ids: number[], marks: ReadonlySet<number>, cluster?: boolean) {
        const change = lacks(ids, marks);
        handles = ids;
        found = marks;
        if (cluster !== undefined) clustering = cluster;
        else if (!change) return;
        stale();
        painted = false;
        if (loading) return;
        loading = true;
        try {
            const source = map.getSource<GeoJSONSource>('places')!;
            // Check the queue and release loading in the same turn, so a new filter cannot fall between them.
            while (!signal.aborted && (clustering !== undefined || full || dirty.size))
                await worker(send(source), signal);
        } catch {
            if (!signal.aborted) {
                full = true;
                failed();
            }
        } finally {
            loading = false;
        }
    }

    // The worker installs a new cluster index before the renderer replaces its old tiles.
    function send(source: GeoJSONSource) {
        if (clustering !== undefined) {
            const cluster = clustering;
            clustering = undefined;
            return source.setClusterOptions({ cluster });
        }
        if (full) {
            full = false;
            dirty.clear();
            sent = places(pins, handles, found);
            return source.setData(sent);
        }
        const diff = remarked(pins, dirty, found);
        dirty.clear();
        return source.updateData(diff);
    }

    const draw = map.on('render', () => {
        if (!painted && !loading && map.isSourceLoaded('places')) painted = true;
    });
    signal.addEventListener(
        'abort',
        () => {
            draw.unsubscribe();
            if (sent) sent.features.length = 0;
            dirty.clear();
            shown = undefined;
        },
        { once: true },
    );
    return {
        replace,
        isFound: (handle: number) => found.has(handle),
        /** The tiles on screen are the newest: a hit on them counts. */
        isPainted: () => painted,
    };
}
