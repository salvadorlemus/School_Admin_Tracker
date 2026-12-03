/**
 * Draws a PDF's pages as canvases inside `holder`, as wide as it is. Returns the number of pages, or
 * null when `stopped()` turned true meanwhile (the screen left, or drew again). The reader is large:
 * it loads only when a PDF opens.
 */
export async function drawPdf(data: Uint8Array, holder: HTMLElement, stopped: () => boolean): Promise<number | null> {
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const pdf = await pdfjs.getDocument({data}).promise;
    if (stopped()) return null;
    holder.replaceChildren();
    for (let n = 1; n <= pdf.numPages; n++) {
        if (stopped()) return null;
        const page = await pdf.getPage(n);
        const width = holder.clientWidth - 24;
        const viewport = page.getViewport({scale: 1});
        const scaled = page.getViewport({scale: (width / viewport.width) * window.devicePixelRatio});
        const canvas = document.createElement('canvas');
        canvas.className = 'pdf-canvas';
        canvas.width = scaled.width;
        canvas.height = scaled.height;
        canvas.style.width = `${width}px`;
        holder.appendChild(canvas);
        const context = canvas.getContext('2d');
        if (context) await page.render({canvasContext: context, viewport: scaled}).promise;
    }
    return pdf.numPages;
}
