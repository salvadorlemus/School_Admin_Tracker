/**
 * Work that many parts of one screen ask for while it renders (who evaluates each solo, which
 * students a teacher has, who comes on which weekday) is worked out once and shared, then forgotten
 * as soon as the render is over, so the next one sees any change to the data. Nothing has to say
 * when the data changed, and nothing goes stale.
 */
const cache = new Map<string, unknown>();
let clearing = false;

export function perRender<T>(key: string, compute: () => T): T {
    if (cache.has(key)) return cache.get(key) as T;
    const value = compute();
    cache.set(key, value);
    if (!clearing) {
        clearing = true;
        setTimeout(() => {
            cache.clear();
            clearing = false;
        }, 0);
    }
    return value;
}
