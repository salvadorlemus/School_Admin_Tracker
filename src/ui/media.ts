import {useEffect, useState} from 'react';

/** The desktop width from which wide screens use columns and tiles; the same number as app.css's `@media (min-width: 1200px)`. */
const WIDE_QUERY = '(min-width: 1200px)';

/** True on a desktop window wide enough for columns and tiles (never inside the ?frame phone). */
export function useWide(): boolean {
    const query = () => window.matchMedia(WIDE_QUERY).matches && !document.documentElement.classList.contains('framed');
    const [wide, setWide] = useState(query);
    useEffect(() => {
        const media = window.matchMedia(WIDE_QUERY);
        const update = () => setWide(query());
        media.addEventListener('change', update);
        return () => media.removeEventListener('change', update);
    }, []);
    return wide;
}
