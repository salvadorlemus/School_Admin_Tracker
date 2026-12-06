import {Fragment, type HTMLAttributes, type ReactNode} from 'react';

/**
 * Small pieces that show something and do nothing: banners, chips, stats and progress bars. Each
 * draws the classes in app.css, so screens never write those class names by hand.
 */

const classes = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

export type BannerTone = 'error' | 'warning' | 'ok' | 'important' | 'over' | 'terms' | 'vacation' | 'substitute';

/** A message across the screen; its tone says what kind (an error, a warning, done…). */
export function Banner({tone, small, className, children, ...rest}: {
    tone?: BannerTone;
    /** Smaller text, for a banner inside a card or a popup. */
    small?: boolean;
    children: ReactNode;
} & HTMLAttributes<HTMLDivElement>) {
    return <div
        className={classes('banner', tone && `banner-${tone}`, small && 'small', className)} {...rest}>{children}</div>;
}

export type ChipTone =
    'cancelled'
    | 'confirmed'
    | 'important'
    | 'outline'
    | 'over'
    | 'rejected'
    | 'substitute'
    | 'terms'
    | 'uploaded'
    | 'vacation'
    | 'warning';

/** A short tag; its tone says what it means (confirmed, cancelled, a warning…). */
export function Chip({tone, className, children, ...rest}: {
    tone?: ChipTone;
    children: ReactNode;
} & HTMLAttributes<HTMLSpanElement>) {
    return <span className={classes('chip', tone && `chip-${tone}`, className)} {...rest}>{children}</span>;
}

/** One number with what it counts, in a row of `.stats`. */
export function Stat({value, label}: { value: ReactNode; label: ReactNode }) {
    return <div className="stat"><strong>{value}</strong>{label}</div>;
}

/**
 * A progress bar: the native element, so it reads out its value and needs no inline width.
 * `value` and `max` in the same unit (sessions used of the plan's, MB of the plan's…).
 */
export function Progress({value, max = 100, label, inline, over}: {
    value: number;
    max?: number;
    /** What it measures, for screen readers when nothing beside it says so. */
    label?: string;
    /** Inside a line of text (a list row's second line). */
    inline?: boolean;
    /** Over the plan: drawn in the over-plan colour. */
    over?: boolean;
}) {
    const top = max > 0 ? max : 1;
    return <progress className={classes('progress', inline && 'progress-inline', over && 'progress-over')}
                     value={Math.max(0, Math.min(value, top))} max={top} aria-label={label}/>;
}

/**
 * A column of a bar chart, drawn as SVG so its height is data, not an inline style. `value` is a
 * share of the chart's height (0 to 1); the top corners are rounded.
 */
export function BarColumn({value}: { value: number }) {
    const height = Math.round(Math.max(0, Math.min(1, value)) * 90);
    const top = 90 - height;
    const corner = Math.min(6, height);
    return (
        <svg className="bar" viewBox="0 0 36 90" preserveAspectRatio="none" aria-hidden="true">
            {height > 0 && <path
                d={`M0 90V${top + corner}Q0 ${top} ${corner} ${top}H${36 - corner}Q36 ${top} 36 ${top + corner}V90Z`}/>}
        </svg>
    );
}

/**
 * A confirmation box's facts, each on its own line beside its label, so dates and amounts don't run
 * together in a sentence; then what happens, one line each.
 */
export function ConfirmFacts({rows, notes = []}: { rows: [ReactNode, ReactNode][]; notes?: ReactNode[] }) {
    return (
        <div className="stack-sm">
            <dl className="dl">
                {rows.map(([label, value], index) => (
                    <Fragment key={index}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                    </Fragment>
                ))}
            </dl>
            {notes.map((note, index) => <span key={index}>{note}</span>)}
        </div>
    );
}

/**
 * Short facts joined by " · ", each kept on one line: a long line wraps between them, never
 * leaving a number alone at the start of a line.
 */
export function Parts({items, className}: { items: ReactNode[]; className?: string }) {
    const facts = items.filter(item => item !== '' && item !== null && item !== undefined && item !== false);
    return (
        <span className={className ? `parts ${className}` : 'parts'}>
            {/* An empty fact (no method, no date) leaves no lone "·"; the dot ends a fact, so a wrapped line never starts with one. */}
            {facts.map((item, index) => (
                // A long fact may wrap inside itself; a short one (a number, a date, a time) never splits.
                <span key={index}
                      className={typeof item === 'string' && item.length > 28 ? 'part part-long' : 'part'}>{item}{index < facts.length - 1 && ' ·'}</span>
            ))}
        </span>
    );
}
