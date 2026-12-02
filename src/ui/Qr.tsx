import QRCode from 'qrcode';

/** A QR drawn as an SVG (crisp at any size, prints well): a ticket's, or anything short. */
export function Qr({value, size = 160, label}: { value: string; size?: number; label: string }) {
    const modules = QRCode.create(value, {errorCorrectionLevel: 'M'}).modules;
    const n = modules.size;
    return (
        <svg viewBox={`-2 -2 ${n + 4} ${n + 4}`} width={size} height={size} role="img" aria-label={label}
             shapeRendering="crispEdges" className="qr-code">
            {Array.from({length: n * n}, (_, i) => modules.data[i] ?
                <rect key={i} x={i % n} y={Math.floor(i / n)} width="1" height="1"/> : null)}
        </svg>
    );
}
