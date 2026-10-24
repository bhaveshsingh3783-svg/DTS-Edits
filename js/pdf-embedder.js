/**
 * PDF Embedder Engine using PDF-Lib
 * Converts placed signatures, whiteout rectangles, and images into vector/raster PDF streams,
 * mathematically projects top-left DOM coordinates to bottom-left PDF points,
 * and saves the finalized digitally signed PDF.
 */
class PDFEmbedder {
    static async embedSignaturesAndSave(originalPdfBytes, items) {
        if (!window.PDFLib) {
            throw new Error('PDFLib library not loaded');
        }
        
        const { PDFDocument, rgb, degrees } = window.PDFLib;
        const cleanBytes = originalPdfBytes instanceof Uint8Array 
            ? new Uint8Array(originalPdfBytes.buffer, originalPdfBytes.byteOffset, originalPdfBytes.byteLength)
            : originalPdfBytes;
        const pdfDoc = await PDFDocument.load(cleanBytes);
        const pages = pdfDoc.getPages();
        
        for (const item of items) {
            const pageIndex = Math.max(0, Math.min(pages.length - 1, item.pageNum - 1));
            const page = pages[pageIndex];
            
            const pageWidth = page.getWidth();
            const pageHeight = page.getHeight();
            
            // Map normalized coordinates (0..1) to PDF point coordinates (1 point = 1/72 inch)
            const x = item.normX * pageWidth;
            const width = item.normWidth * pageWidth;
            const height = item.normHeight * pageHeight;
            // Coordinate inversion: PDF Y=0 is at bottom, Web Y=0 is at top
            const y = pageHeight - (item.normY * pageHeight) - height;
            
            if (item.type === 'whiteout') {
                // Vector whiteout rectangle overlay hiding content
                let rectColor = rgb(1, 1, 1);
                if (item.color) {
                    if (item.color.startsWith('rgb')) {
                        const m = item.color.match(/\d+/g);
                        if (m && m.length >= 3) {
                            rectColor = rgb(parseInt(m[0], 10)/255, parseInt(m[1], 10)/255, parseInt(m[2], 10)/255);
                        }
                    } else if (item.color.startsWith('#')) {
                        const hex = item.color.replace('#', '');
                        if (hex.length === 6) {
                            rectColor = rgb(
                                parseInt(hex.substr(0, 2), 16)/255,
                                parseInt(hex.substr(2, 2), 16)/255,
                                parseInt(hex.substr(4, 2), 16)/255
                            );
                        }
                    }
                }
                page.drawRectangle({
                    x: Math.round(x),
                    y: Math.round(y),
                    width: Math.round(width),
                    height: Math.round(height),
                    color: rectColor,
                    opacity: 1
                });
            } else if (item.dataUrl) {
                // Embed signature or photo image
                let img;
                if (item.dataUrl.startsWith('data:image/jpeg') || item.dataUrl.startsWith('data:image/jpg')) {
                    img = await pdfDoc.embedJpg(item.dataUrl);
                } else {
                    img = await pdfDoc.embedPng(item.dataUrl);
                }
                
                const drawOpts = {
                    x: Math.round(x),
                    y: Math.round(y),
                    width: Math.round(width),
                    height: Math.round(height)
                };
                
                if (item.rotation) {
                    drawOpts.rotate = degrees(-item.rotation);
                }
                
                page.drawImage(img, drawOpts);
            }
        }
        
        // Serialize the PDFDocument to bytes (a Uint8Array)
        const pdfBytes = await pdfDoc.save();
        return pdfBytes;
    }
    
    static downloadPdf(pdfBytes, filename = 'signed-document.pdf') {
        const blob = new Blob([pdfBytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
}

window.PDFEmbedder = PDFEmbedder;
