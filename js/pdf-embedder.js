/**
 * PDF Embedder Engine using PDF-Lib
 * Converts placed signatures, initials, images, dates, symbols, whiteouts, text boxes,
 * watermarks (behind-text stream insertion & scanned low-opacity Multiply blend),
 * and headers/footers into vector/raster PDF streams with center-pivot rotation
 * and PDF /Rotate handling.
 */
class PDFEmbedder {
    static async embedSignaturesAndSave(originalPdfBytes, items) {
        return await PDFEmbedder.embedAllAndSave(originalPdfBytes, { items });
    }

    static async embedAllAndSave(originalPdfBytes, payload = {}) {
        if (!window.PDFLib) {
            throw new Error('PDFLib library not loaded');
        }

        const {
            PDFDocument,
            PDFName,
            StandardFonts,
            BlendMode,
            rgb,
            degrees,
            pushGraphicsState,
            popGraphicsState
        } = window.PDFLib;

        const items = payload.items || [];
        const watermarks = payload.watermarks || [];
        const headersFooters = payload.headersFooters || [];

        const cleanBytes = originalPdfBytes instanceof Uint8Array
            ? new Uint8Array(originalPdfBytes)
            : new Uint8Array(originalPdfBytes);

        const pdfDoc = await PDFDocument.load(cleanBytes, { ignoreEncryption: true });
        const pages = pdfDoc.getPages();

        // Cache embedded assets & fonts to avoid duplicating XObjects across pages
        const imageCache = new Map();
        const fontCache = new Map();

        const getEmbeddedImage = async (dataUrl) => {
            if (!dataUrl) return null;
            if (imageCache.has(dataUrl)) return imageCache.get(dataUrl);

            let embedded;
            if (dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')) {
                embedded = await pdfDoc.embedJpg(dataUrl);
            } else if (dataUrl.startsWith('data:image/png')) {
                embedded = await pdfDoc.embedPng(dataUrl);
            } else {
                // Convert WebP/GIF/other data URLs to PNG first
                const pngUrl = await PDFEmbedder._convertDataUrlToPng(dataUrl);
                embedded = await pdfDoc.embedPng(pngUrl);
            }
            imageCache.set(dataUrl, embedded);
            return embedded;
        };

        const getStandardFont = async (fontFamily, bold, italic) => {
            const ff = (fontFamily || '').toLowerCase();
            let key = StandardFonts.Helvetica;
            if (ff.includes('times') || ff.includes('georgia') || ff.includes('serif')) {
                if (bold && italic) key = StandardFonts.TimesRomanBoldItalic;
                else if (bold) key = StandardFonts.TimesRomanBold;
                else if (italic) key = StandardFonts.TimesRomanItalic;
                else key = StandardFonts.TimesRoman;
            } else if (ff.includes('courier') || ff.includes('mono')) {
                if (bold && italic) key = StandardFonts.CourierBoldOblique;
                else if (bold) key = StandardFonts.CourierBold;
                else if (italic) key = StandardFonts.CourierOblique;
                else key = StandardFonts.Courier;
            } else {
                if (bold && italic) key = StandardFonts.HelveticaBoldOblique;
                else if (bold) key = StandardFonts.HelveticaBold;
                else if (italic) key = StandardFonts.HelveticaOblique;
                else key = StandardFonts.Helvetica;
            }
            if (fontCache.has(key)) return fontCache.get(key);
            const font = await pdfDoc.embedFont(key);
            fontCache.set(key, font);
            return font;
        };

        // Group entries by 0-based pageIndex
        const wmByPage = new Map();
        for (const wm of watermarks) {
            const idx = Math.max(0, Math.min(pages.length - 1, wm.pageNum - 1));
            if (!wmByPage.has(idx)) wmByPage.set(idx, []);
            wmByPage.get(idx).push(wm);
        }

        const hfByPage = new Map();
        for (const hf of headersFooters) {
            const idx = Math.max(0, Math.min(pages.length - 1, hf.pageNum - 1));
            if (!hfByPage.has(idx)) hfByPage.set(idx, []);
            hfByPage.get(idx).push(hf);
        }

        const itemsByPage = new Map();
        for (const item of items) {
            const idx = Math.max(0, Math.min(pages.length - 1, item.pageNum - 1));
            if (!itemsByPage.has(idx)) itemsByPage.set(idx, []);
            itemsByPage.get(idx).push(item);
        }

        // Process page by page in strict layering order:
        // 1) Optional safe margin padding (if Header/Footer overlap protection requires it)
        // 2) Behind-content watermarks (inserted BEFORE existing PDF content streams)
        // 3) Original PDF content
        // 4) Low-opacity Multiply watermarks (for scanned/opaque pages)
        // 5) Whiteouts, Text edits, Signatures, Initials, Dates, Symbols, Images
        // 6) Headers & Footers
        for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
            const page = pages[pageIndex];
            const pageWms = wmByPage.get(pageIndex) || [];
            const pageHfs = hfByPage.get(pageIndex) || [];
            const pageItems = itemsByPage.get(pageIndex) || [];

            if (pageWms.length === 0 && pageHfs.length === 0 && pageItems.length === 0) {
                continue;
            }

            const pageRot = ((page.getRotation().angle % 360) + 360) % 360;
            const rawW = page.getWidth();
            const rawH = page.getHeight();
            const visW = (pageRot === 90 || pageRot === 270) ? rawH : rawW;
            const visH = (pageRot === 90 || pageRot === 270) ? rawW : rawH;

            // Step 1: Safe Margin Padding for Headers & Footers on non-rotated pages if overlap was detected
            if (pageRot === 0 && pageHfs.some(h => h.needsSafePad)) {
                let topPad = 0;
                let bottomPad = 0;
                for (const hf of pageHfs) {
                    if (!hf.needsSafePad) continue;
                    const bandH = hf.contentType === 'image'
                        ? (hf.logoHeightPt || 22)
                        : Math.max((hf.fontSize || 10) * 1.4, hf.contentType === 'both' ? (hf.logoHeightPt || 22) : 14);
                    const totalNeeded = (hf.marginY || 20) + bandH + 8;
                    if (hf.slot === 'header') topPad = Math.max(topPad, totalNeeded);
                    if (hf.slot === 'footer') bottomPad = Math.max(bottomPad, totalNeeded);
                }
                if (topPad + bottomPad > 0 && topPad + bottomPad < visH * 0.45) {
                    const availH = visH - topPad - bottomPad;
                    const scale = Math.min(1, availH / visH);
                    const tx = (visW * (1 - scale)) / 2;
                    const ty = bottomPad;
                    page.scaleContent(scale, scale);
                    page.translateContent(tx, ty);
                }
            }

            // Step 2: Behind-content watermarks
            const behindWms = pageWms.filter(w => w.placementMode !== 'scanned-low-opacity');
            const overlayWms = pageWms.filter(w => w.placementMode === 'scanned-low-opacity');

            if (behindWms.length > 0) {
                page.node.normalize();
                const existingContents = page.node.Contents();
                if (existingContents && existingContents.size() > 0 && pushGraphicsState && popGraphicsState) {
                    const qStream = page.createContentStream(pushGraphicsState());
                    const QStream = page.createContentStream(popGraphicsState());
                    const qRef = pdfDoc.context.register(qStream);
                    const QRef = pdfDoc.context.register(QStream);
                    page.node.wrapContentStreams(qRef, QRef);
                }

                // Allocate a dedicated content stream for behind-content watermarks
                page.getContentStream(false);
                const contentsBeforeMove = page.node.Contents();
                const wmStreamIdx = contentsBeforeMove ? contentsBeforeMove.size() - 1 : -1;

                for (const wm of behindWms) {
                    await PDFEmbedder._drawWatermarkOnPage(page, wm, getEmbeddedImage, {
                        BlendMode,
                        isMultiply: false
                    });
                }

                // Move watermark stream to index 0 so it renders BEHIND original page content
                if (contentsBeforeMove && wmStreamIdx > 0) {
                    const wmRef = contentsBeforeMove.get(wmStreamIdx);
                    contentsBeforeMove.remove(wmStreamIdx);
                    contentsBeforeMove.insert(0, wmRef);
                }

                // Force subsequent foreground draws into a brand-new stream AFTER original content
                page.getContentStream(false);
            }

            // Step 4: Low-opacity Multiply watermarks (for scanned/opaque PDFs)
            for (const wm of overlayWms) {
                await PDFEmbedder._drawWatermarkOnPage(page, wm, getEmbeddedImage, {
                    BlendMode,
                    isMultiply: true
                });
            }

            // Step 5: Placed editor items (whiteouts first, then text/signatures/images)
            const sortedItems = [...pageItems].sort((a, b) => {
                if (a.type === 'whiteout' && b.type !== 'whiteout') return -1;
                if (a.type !== 'whiteout' && b.type === 'whiteout') return 1;
                return 0;
            });

            for (const item of sortedItems) {
                const proj = PDFEmbedder._projectVisualBoxToPdf(
                    page,
                    item.normX,
                    item.normY,
                    item.normWidth,
                    item.normHeight,
                    item.rotation || 0
                );

                if (item.type === 'whiteout') {
                    const rectColor = PDFEmbedder._parseColor(item.color || '#ffffff', rgb);
                    const opts = {
                        x: proj.x,
                        y: proj.y,
                        width: proj.width,
                        height: proj.height,
                        color: rectColor,
                        opacity: 1
                    };
                    if (Math.abs(proj.rotateDeg) > 0.01) {
                        opts.rotate = degrees(proj.rotateDeg);
                    }
                    page.drawRectangle(opts);
                } else if (item.dataUrl) {
                    const img = await getEmbeddedImage(item.dataUrl);
                    if (!img) continue;
                    const drawOpts = {
                        x: proj.x,
                        y: proj.y,
                        width: proj.width,
                        height: proj.height
                    };
                    if (Math.abs(proj.rotateDeg) > 0.01) {
                        drawOpts.rotate = degrees(proj.rotateDeg);
                    }
                    page.drawImage(img, drawOpts);
                }
            }

            // Step 6: Headers & Footers
            for (const hf of pageHfs) {
                await PDFEmbedder._drawHeaderFooterOnPage(page, hf, {
                    getEmbeddedImage,
                    getStandardFont,
                    rgb,
                    degrees
                });
            }
        }

        return await pdfDoc.save();
    }

    static async _drawWatermarkOnPage(page, wm, getEmbeddedImage, { BlendMode, isMultiply }) {
        if (!wm.dataUrl) return;
        const img = await getEmbeddedImage(wm.dataUrl);
        if (!img) return;

        const { degrees } = window.PDFLib;
        const opacity = Math.max(0.02, Math.min(1, typeof wm.opacity === 'number' ? wm.opacity : 0.35));

        if (wm.tiled) {
            const tileNormW = Math.max(0.14, Math.min(0.28, (wm.sizePct || 45) * 0.55 / 100));
            const rawW = page.getWidth();
            const rawH = page.getHeight();
            const pageRot = ((page.getRotation().angle % 360) + 360) % 360;
            const visW = (pageRot === 90 || pageRot === 270) ? rawH : rawW;
            const visH = (pageRot === 90 || pageRot === 270) ? rawW : rawH;
            const aspect = wm.aspectRatio || (img.width / Math.max(1, img.height));
            const tileNormH = ((tileNormW * visW) / Math.max(0.1, aspect)) / visH;

            for (let r = 0; r < 3; r++) {
                for (let c = 0; c < 3; c++) {
                    const cxNorm = (c + 0.5) / 3;
                    const cyNorm = (r + 0.5) / 3;
                    const proj = PDFEmbedder._projectVisualBoxToPdf(
                        page,
                        cxNorm - tileNormW / 2,
                        cyNorm - tileNormH / 2,
                        tileNormW,
                        tileNormH,
                        wm.rotation || 0
                    );
                    const opts = {
                        x: proj.x,
                        y: proj.y,
                        width: proj.width,
                        height: proj.height,
                        opacity
                    };
                    if (Math.abs(proj.rotateDeg) > 0.01) opts.rotate = degrees(proj.rotateDeg);
                    if (isMultiply && BlendMode) opts.blendMode = BlendMode.Multiply;
                    page.drawImage(img, opts);
                }
            }
            return;
        }

        const proj = PDFEmbedder._projectVisualBoxToPdf(
            page,
            wm.normX,
            wm.normY,
            wm.normWidth,
            wm.normHeight,
            wm.rotation || 0
        );
        const drawOpts = {
            x: proj.x,
            y: proj.y,
            width: proj.width,
            height: proj.height,
            opacity
        };
        if (Math.abs(proj.rotateDeg) > 0.01) {
            drawOpts.rotate = degrees(proj.rotateDeg);
        }
        if (isMultiply && BlendMode) {
            drawOpts.blendMode = BlendMode.Multiply;
        }
        page.drawImage(img, drawOpts);
    }

    static async _drawHeaderFooterOnPage(page, hf, { getEmbeddedImage, getStandardFont, rgb, degrees }) {
        const pageRot = ((page.getRotation().angle % 360) + 360) % 360;
        const rawW = page.getWidth();
        const rawH = page.getHeight();
        const visW = (pageRot === 90 || pageRot === 270) ? rawH : rawW;
        const visH = (pageRot === 90 || pageRot === 270) ? rawW : rawH;

        const marginX = hf.marginX || 36;
        const marginY = hf.marginY || 20;
        const boxW = Math.max(80, visW - marginX * 2);
        const offsetX = (hf.offsetXNorm || 0) * visW;
        const offsetY = (hf.offsetYNorm || 0) * visH;
        const leftVis = marginX + offsetX;

        const hasLogo = (hf.contentType === 'image' || hf.contentType === 'both') && !!hf.dataUrl;
        const hasText = (hf.contentType === 'text' || hf.contentType === 'both') && !!(hf.expandedText || '').trim();
        if (!hasLogo && !hasText) return;

        let logoImg = null;
        let logoW = 0;
        let logoH = 0;
        if (hasLogo) {
            logoImg = await getEmbeddedImage(hf.dataUrl);
            if (logoImg) {
                logoH = hf.logoHeightPt || 22;
                logoW = logoH * (logoImg.width / Math.max(1, logoImg.height));
            }
        }

        const fontSize = hf.fontSize || 10;
        const font = hasText ? await getStandardFont(hf.fontFamily, hf.bold, hf.italic) : null;
        const textStr = hf.expandedText || '';
        const textColor = PDFEmbedder._parseColor(hf.color || '#334155', rgb);

        let canDrawVectorText = false;
        let textW = 0;
        if (hasText && font) {
            try {
                // Verify WinAnsi encodability & standard font suitability (non-cursive)
                const isCursive = (hf.fontFamily || '').toLowerCase().includes('caveat');
                if (!isCursive) {
                    font.encodeText(textStr);
                    textW = font.widthOfTextAtSize(textStr, fontSize);
                    canDrawVectorText = true;
                }
            } catch (e) {
                canDrawVectorText = false;
            }
        }

        // If Unicode/custom font isn't WinAnsi-compatible, rasterize crisp 3x PNG for text
        let textFallbackPng = null;
        let textFallbackW = 0;
        let textFallbackH = 0;
        if (hasText && !canDrawVectorText) {
            const rendered = await PDFEmbedder._renderHeaderTextPng(textStr, hf);
            textFallbackPng = await getEmbeddedImage(rendered.dataUrl);
            textFallbackW = rendered.widthPt;
            textFallbackH = rendered.heightPt;
            textW = textFallbackW;
        }

        const gap = (hasLogo && hasText) ? 8 : 0;
        const totalContentW = logoW + gap + textW;
        const bandH = Math.max(logoH, canDrawVectorText ? fontSize * 1.25 : textFallbackH);

        let startXVis = leftVis;
        if (hf.align === 'center') {
            startXVis = leftVis + (boxW - totalContentW) / 2;
        } else if (hf.align === 'right') {
            startXVis = leftVis + (boxW - totalContentW);
        }

        const topYVis = hf.slot === 'header'
            ? (marginY + offsetY)
            : (visH - marginY - bandH + offsetY);

        if (logoImg) {
            const logoTopVis = topYVis + (bandH - logoH) / 2;
            const proj = PDFEmbedder._projectVisualBoxToPdf(
                page,
                startXVis / visW,
                logoTopVis / visH,
                logoW / visW,
                logoH / visH,
                0
            );
            const opts = { x: proj.x, y: proj.y, width: proj.width, height: proj.height };
            if (Math.abs(proj.rotateDeg) > 0.01) opts.rotate = degrees(proj.rotateDeg);
            page.drawImage(logoImg, opts);
        }

        if (hasText) {
            const textStartXVis = startXVis + logoW + gap;
            if (canDrawVectorText && font) {
                const textTopVis = topYVis + (bandH - fontSize) / 2;
                const proj = PDFEmbedder._projectVisualBoxToPdf(
                    page,
                    textStartXVis / visW,
                    textTopVis / visH,
                    textW / visW,
                    fontSize / visH,
                    0
                );
                const opts = {
                    x: proj.x,
                    y: proj.y + fontSize * 0.15,
                    size: fontSize,
                    font,
                    color: textColor
                };
                if (Math.abs(proj.rotateDeg) > 0.01) opts.rotate = degrees(proj.rotateDeg);
                page.drawText(textStr, opts);
            } else if (textFallbackPng) {
                const textTopVis = topYVis + (bandH - textFallbackH) / 2;
                const proj = PDFEmbedder._projectVisualBoxToPdf(
                    page,
                    textStartXVis / visW,
                    textTopVis / visH,
                    textFallbackW / visW,
                    textFallbackH / visH,
                    0
                );
                const opts = { x: proj.x, y: proj.y, width: proj.width, height: proj.height };
                if (Math.abs(proj.rotateDeg) > 0.01) opts.rotate = degrees(proj.rotateDeg);
                page.drawImage(textFallbackPng, opts);
            }
        }
    }

    static async _renderHeaderTextPng(text, hf) {
        const dpr = 3;
        const fontSize = hf.fontSize || 10;
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const weight = hf.bold ? '700 ' : '400 ';
        const italic = hf.italic ? 'italic ' : '';
        const fontDecl = `${italic}${weight}${fontSize * dpr}px ${hf.fontFamily || 'Inter'}, sans-serif`;
        ctx.font = fontDecl;
        const m = ctx.measureText(text);
        const widthPt = Math.max(10, Math.ceil(m.width / dpr) + 4);
        const heightPt = Math.ceil(fontSize * 1.4);

        canvas.width = Math.round(widthPt * dpr);
        canvas.height = Math.round(heightPt * dpr);
        const c2 = canvas.getContext('2d');
        c2.font = fontDecl;
        c2.fillStyle = hf.color || '#334155';
        c2.textBaseline = 'middle';
        c2.textAlign = 'left';
        c2.fillText(text, 2 * dpr, canvas.height / 2);
        return { dataUrl: canvas.toDataURL('image/png'), widthPt, heightPt };
    }

    /**
     * Maps normalized visual CSS coordinates (origin top-left, clockwise item rotation)
     * into PDF page MediaBox coordinates (origin bottom-left, center-pivoted CCW rotation),
     * handling PDF page /Rotate (0, 90, 180, 270) accurately.
     */
    static _projectVisualBoxToPdf(page, normX, normY, normW, normH, itemRotDegCW = 0) {
        const rawW = page.getWidth();
        const rawH = page.getHeight();
        const pageRot = ((page.getRotation().angle % 360) + 360) % 360;

        const visW = (pageRot === 90 || pageRot === 270) ? rawH : rawW;
        const visH = (pageRot === 90 || pageRot === 270) ? rawW : rawH;

        const w = normW * visW;
        const h = normH * visH;
        const vx = (normX * visW) + (w / 2);
        const vy = visH - (normY * visH) - (h / 2);

        let cx, cy, pdfRotCCW;
        if (pageRot === 90) {
            cx = rawW - vy;
            cy = vx;
            pdfRotCCW = 90 - itemRotDegCW;
        } else if (pageRot === 180) {
            cx = rawW - vx;
            cy = rawH - vy;
            pdfRotCCW = 180 - itemRotDegCW;
        } else if (pageRot === 270) {
            cx = vy;
            cy = rawH - vx;
            pdfRotCCW = 270 - itemRotDegCW;
        } else {
            cx = vx;
            cy = vy;
            pdfRotCCW = -itemRotDegCW;
        }

        const phi = (pdfRotCCW * Math.PI) / 180;
        const cos = Math.cos(phi);
        const sin = Math.sin(phi);
        const drawX = cx - ((w / 2) * cos - (h / 2) * sin);
        const drawY = cy - ((w / 2) * sin + (h / 2) * cos);

        return {
            x: drawX,
            y: drawY,
            width: w,
            height: h,
            rotateDeg: pdfRotCCW
        };
    }

    static _parseColor(colorStr, rgb) {
        if (!colorStr) return rgb(1, 1, 1);
        if (colorStr.startsWith('rgb')) {
            const m = colorStr.match(/\d+/g);
            if (m && m.length >= 3) {
                return rgb(parseInt(m[0], 10) / 255, parseInt(m[1], 10) / 255, parseInt(m[2], 10) / 255);
            }
        } else if (colorStr.startsWith('#')) {
            const hex = colorStr.replace('#', '');
            if (hex.length === 3) {
                return rgb(
                    parseInt(hex[0] + hex[0], 16) / 255,
                    parseInt(hex[1] + hex[1], 16) / 255,
                    parseInt(hex[2] + hex[2], 16) / 255
                );
            }
            if (hex.length === 6) {
                return rgb(
                    parseInt(hex.substr(0, 2), 16) / 255,
                    parseInt(hex.substr(2, 2), 16) / 255,
                    parseInt(hex.substr(4, 2), 16) / 255
                );
            }
        }
        return rgb(0, 0, 0);
    }

    static _convertDataUrlToPng(dataUrl) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                const c = document.createElement('canvas');
                c.width = img.naturalWidth || img.width;
                c.height = img.naturalHeight || img.height;
                c.getContext('2d').drawImage(img, 0, 0);
                resolve(c.toDataURL('image/png'));
            };
            img.onerror = reject;
            img.src = dataUrl;
        });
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
