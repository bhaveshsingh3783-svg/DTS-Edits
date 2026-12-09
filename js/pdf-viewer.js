/**
 * High-DPI Multi-Page PDF Viewer Engine
 * Renders pages using PDF.js with transparent canvas backing (enabling true behind-text watermarks),
 * maintains per-page normalized metrics across zoom levels & mixed page sizes,
 * supports lazy rendering for large PDFs, and tracks the active page.
 */
class PDFViewer {
    constructor(container, options = {}) {
        this.container = container;
        this.sidebar = options.sidebar || document.getElementById('navigationSidePanel');
        this.onPageClick = options.onPageClick || (() => {});
        this.onZoom = options.onZoom || (() => {});
        this.onPageChange = options.onPageChange || (() => {});

        this.scale = 1.25;
        this.pdfDoc = null;
        this.pdfBytes = null;
        this.totalPages = 0;
        this.currentPage = 1;
        this.pageElements = [];
        this.pageMetrics = new Map(); // pageNum -> { width, height, ptWidth, ptHeight, rotate, isOpaque, renderedScale }
        this._pagePromises = new Map();
        this._intersectionObserver = null;
        this._lazyRenderObserver = null;
        this._renderGeneration = 0;

        if (window.pdfjsLib) {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc =
                'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        }
    }

    async loadPdf(arrayBuffer) {
        const gen = ++this._renderGeneration;
        this._cleanupObservers();
        this.pageMetrics.clear();
        this._pagePromises.clear();
        this.currentPage = 1;

        this.pdfBytes = new Uint8Array(arrayBuffer);
        const loadingTask = window.pdfjsLib.getDocument({ data: new Uint8Array(this.pdfBytes) });
        const pdfDoc = await loadingTask.promise;
        if (gen !== this._renderGeneration) return false;

        this.pdfDoc = pdfDoc;
        this.totalPages = this.pdfDoc.numPages;

        await this.renderAllPages(gen);
        if (gen !== this._renderGeneration) return false;

        this._renderThumbnails(gen);
        this._setupPageTracking();
        this.onPageChange(1, this.totalPages);
        return true;
    }

    _cleanupObservers() {
        if (this._intersectionObserver) {
            this._intersectionObserver.disconnect();
            this._intersectionObserver = null;
        }
        if (this._lazyRenderObserver) {
            this._lazyRenderObserver.disconnect();
            this._lazyRenderObserver = null;
        }
    }

    getPageWrap(pageNum) {
        return this.container.querySelector(`.page-wrap[data-page-num="${pageNum}"]`);
    }

    getPageLogicalSize(pageNum) {
        const metrics = this.pageMetrics.get(pageNum);
        if (metrics) {
            return { width: metrics.width, height: metrics.height };
        }
        const wrap = this.getPageWrap(pageNum);
        if (wrap) {
            const w = parseFloat(wrap.dataset.logicalWidth) || parseFloat(wrap.style.width) || wrap.offsetWidth || 595;
            const h = parseFloat(wrap.dataset.logicalHeight) || parseFloat(wrap.style.height) || wrap.offsetHeight || 842;
            return { width: w, height: h };
        }
        return { width: 595, height: 842 };
    }

    async renderAllPages(expectedGen = this._renderGeneration) {
        const gen = expectedGen;
        if (gen !== this._renderGeneration) return;
        this.container.innerHTML = '';
        this.pageElements = [];

        const eagerLimit = this.totalPages <= 10 ? this.totalPages : 6;

        for (let i = 1; i <= this.totalPages; i++) {
            const page = await this.pdfDoc.getPage(i);
            if (gen !== this._renderGeneration) return;

            const baseViewport = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({ scale: this.scale });
            const cssW = Math.round(viewport.width);
            const cssH = Math.round(viewport.height);

            this.pageMetrics.set(i, {
                width: cssW,
                height: cssH,
                ptWidth: baseViewport.width,
                ptHeight: baseViewport.height,
                rotate: page.rotate || 0,
                isOpaque: false,
                renderedScale: null
            });

            const pageContainer = document.createElement('div');
            pageContainer.className = 'page-container';
            pageContainer.setAttribute('data-page-num', i);

            const pageAbove = document.createElement('div');
            pageAbove.className = 'page-above';
            pageAbove.innerHTML = `
                <span class="page-number-label">Page ${i} of ${this.totalPages}</span>
                <div class="page-tools-menu">
                    <button type="button" class="btn-xs zoom-out-btn" title="Zoom Out"><i class="fa-solid fa-magnifying-glass-minus"></i></button>
                    <button type="button" class="btn-xs zoom-in-btn" title="Zoom In"><i class="fa-solid fa-magnifying-glass-plus"></i></button>
                </div>
            `;

            const pageWrap = document.createElement('div');
            pageWrap.className = 'page-wrap';
            pageWrap.setAttribute('data-page-num', i);
            pageWrap.dataset.logicalWidth = String(cssW);
            pageWrap.dataset.logicalHeight = String(cssH);
            pageWrap.style.width = `${cssW}px`;
            pageWrap.style.height = `${cssH}px`;

            // Behind-content watermark layer (z-index: 1)
            const wmLayer = document.createElement('div');
            wmLayer.className = 'pdf-watermark-layer pdf-watermark-behind';
            pageWrap.appendChild(wmLayer);

            // Transparent PDF page canvas (z-index: 2)
            const canvas = document.createElement('canvas');
            canvas.className = 'page';
            pageWrap.appendChild(canvas);

            // Overlay layer for low-opacity scanned-mode watermarks and headers/footers (z-index: 6)
            const wmOverlayLayer = document.createElement('div');
            wmOverlayLayer.className = 'pdf-watermark-layer pdf-watermark-overlay';
            pageWrap.appendChild(wmOverlayLayer);

            const hfLayer = document.createElement('div');
            hfLayer.className = 'pdf-header-footer-layer';
            pageWrap.appendChild(hfLayer);

            pageContainer.appendChild(pageAbove);
            pageContainer.appendChild(pageWrap);
            this.container.appendChild(pageContainer);

            pageWrap.addEventListener('click', (e) => {
                this.setCurrentPage(i, false);
                if (!e.target.closest('.ui-wrapper') && !e.target.closest('.wm-interactive-box') && !e.target.closest('.hf-interactive-box')) {
                    this.onPageClick(pageWrap, e);
                }
            });

            pageAbove.querySelector('.zoom-in-btn').addEventListener('click', (e) => {
                e.stopPropagation();
                this.zoom(0.15);
            });
            pageAbove.querySelector('.zoom-out-btn').addEventListener('click', (e) => {
                e.stopPropagation();
                this.zoom(-0.15);
            });

            this.pageElements.push(pageWrap);

            if (i <= eagerLimit) {
                await this._renderPageToCanvas(i, canvas, pageWrap, page);
                if (gen !== this._renderGeneration) return;
            }
        }

        if (gen !== this._renderGeneration) return;
        if (this.totalPages > eagerLimit) {
            this._setupLazyRendering(gen);
        }
    }

    _setupLazyRendering(gen) {
        if (!('IntersectionObserver' in window)) return;
        this._lazyRenderObserver = new IntersectionObserver((entries) => {
            if (gen !== this._renderGeneration) return;
            for (const entry of entries) {
                if (entry.isIntersecting) {
                    const pageNum = parseInt(entry.target.getAttribute('data-page-num'), 10);
                    this.ensurePageRendered(pageNum);
                }
            }
        }, { root: null, rootMargin: '600px 0px', threshold: 0.01 });

        this.pageElements.forEach(pw => this._lazyRenderObserver.observe(pw));
    }

    async ensurePageRendered(pageNum) {
        const metrics = this.pageMetrics.get(pageNum);
        if (metrics && metrics.renderedScale === this.scale) return;
        if (this._pagePromises.has(pageNum)) {
            return this._pagePromises.get(pageNum);
        }
        const pageWrap = this.getPageWrap(pageNum);
        if (!pageWrap) return;
        const canvas = pageWrap.querySelector('canvas.page');
        if (!canvas) return;

        const p = (async () => {
            try {
                await this._renderPageToCanvas(pageNum, canvas, pageWrap);
            } finally {
                this._pagePromises.delete(pageNum);
            }
        })();
        this._pagePromises.set(pageNum, p);
        return p;
    }

    async _renderPageToCanvas(pageNum, canvas, pageWrap, prefetchedPage = null) {
        if (!this.pdfDoc) return;
        const page = prefetchedPage || await this.pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: this.scale });
        const baseViewport = page.getViewport({ scale: 1 });

        const cssW = Math.round(viewport.width);
        const cssH = Math.round(viewport.height);

        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        canvas.width = Math.max(1, Math.floor(cssW * dpr));
        canvas.height = Math.max(1, Math.floor(cssH * dpr));
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;

        pageWrap.dataset.logicalWidth = String(cssW);
        pageWrap.dataset.logicalHeight = String(cssH);
        pageWrap.style.width = `${cssW}px`;
        pageWrap.style.height = `${cssH}px`;

        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);

        // Render with transparent background so behind-content watermarks show cleanly behind PDF text
        const renderContext = {
            canvasContext: ctx,
            viewport: viewport,
            background: 'rgba(0,0,0,0)'
        };
        await page.render(renderContext).promise;

        const isOpaque = this._detectOpaqueCanvas(canvas);
        this.pageMetrics.set(pageNum, {
            width: cssW,
            height: cssH,
            ptWidth: baseViewport.width,
            ptHeight: baseViewport.height,
            rotate: page.rotate || 0,
            isOpaque,
            renderedScale: this.scale
        });
    }

    _detectOpaqueCanvas(canvas) {
        try {
            const ctx = canvas.getContext('2d');
            const w = canvas.width;
            const h = canvas.height;
            if (w < 10 || h < 10) return false;
            let opaqueCount = 0;
            const cols = 6;
            const rows = 8;
            const total = cols * rows;
            for (let r = 1; r <= rows; r++) {
                for (let c = 1; c <= cols; c++) {
                    const x = Math.min(w - 1, Math.floor((w * c) / (cols + 1)));
                    const y = Math.min(h - 1, Math.floor((h * r) / (rows + 1)));
                    const alpha = ctx.getImageData(x, y, 1, 1).data[3];
                    if (alpha > 235) opaqueCount++;
                }
            }
            return (opaqueCount / total) >= 0.75;
        } catch (e) {
            return false;
        }
    }

    isAnyPageOpaque() {
        for (const m of this.pageMetrics.values()) {
            if (m.isOpaque) return true;
        }
        return false;
    }

    async _renderThumbnails(expectedGen = this._renderGeneration) {
        if (!this.sidebar) return;
        const listContainer = this.sidebar.querySelector('#pdf-thumbnail-list');
        if (!listContainer) return;
        const gen = expectedGen;
        if (gen !== this._renderGeneration) return;
        listContainer.innerHTML = '';
        const thumbItems = [];

        for (let i = 1; i <= this.totalPages; i++) {
            const thumbWrap = document.createElement('div');
            thumbWrap.className = 'pdf-thumb-item' + (i === this.currentPage ? ' active' : '');
            thumbWrap.setAttribute('data-page', i);

            const thumbCanvas = document.createElement('canvas');
            thumbWrap.appendChild(thumbCanvas);

            const numLabel = document.createElement('div');
            numLabel.className = 'thumb-page-label';
            numLabel.textContent = `Page ${i}`;
            thumbWrap.appendChild(numLabel);

            thumbWrap.addEventListener('click', () => {
                this.goToPage(i);
            });

            listContainer.appendChild(thumbWrap);
            thumbItems.push({ pageNum: i, canvas: thumbCanvas });
        }

        // Render thumbnails progressively without blocking the main thread
        for (const item of thumbItems) {
            if (gen !== this._renderGeneration) return;
            try {
                const page = await this.pdfDoc.getPage(item.pageNum);
                const thumbViewport = page.getViewport({ scale: 0.2 });
                item.canvas.width = Math.max(1, Math.round(thumbViewport.width));
                item.canvas.height = Math.max(1, Math.round(thumbViewport.height));
                const tCtx = item.canvas.getContext('2d');
                await page.render({ canvasContext: tCtx, viewport: thumbViewport }).promise;
            } catch (err) {
                console.warn(`Thumbnail render failed for page ${item.pageNum}:`, err);
            }
            if (item.pageNum % 4 === 0) {
                await new Promise(r => setTimeout(r, 0));
            }
        }
    }

    _setupPageTracking() {
        if (!('IntersectionObserver' in window)) return;
        const ratios = new Map();

        this._intersectionObserver = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                const pageNum = parseInt(entry.target.getAttribute('data-page-num'), 10);
                ratios.set(pageNum, entry.isIntersecting ? entry.intersectionRatio : 0);
            });

            let bestPage = this.currentPage;
            let bestRatio = -1;
            ratios.forEach((ratio, pNum) => {
                if (ratio > bestRatio) {
                    bestRatio = ratio;
                    bestPage = pNum;
                }
            });

            if (bestRatio > 0 && bestPage !== this.currentPage) {
                this.setCurrentPage(bestPage, false);
                this.ensurePageRendered(bestPage);
            }
        }, { root: null, threshold: [0.05, 0.15, 0.35, 0.6, 0.85] });

        this.pageElements.forEach(pw => this._intersectionObserver.observe(pw));
    }

    setCurrentPage(pageNum, scrollTo = false) {
        const clamped = Math.max(1, Math.min(this.totalPages || 1, pageNum));
        this.currentPage = clamped;

        if (this.sidebar) {
            this.sidebar.querySelectorAll('.pdf-thumb-item').forEach(t => {
                t.classList.toggle('active', parseInt(t.getAttribute('data-page'), 10) === clamped);
            });
            const activeThumb = this.sidebar.querySelector(`.pdf-thumb-item[data-page="${clamped}"]`);
            if (activeThumb && this.sidebar.clientHeight > 0) {
                // Scroll ONLY inside #navigationSidePanel so ancestor window scroll never snaps back to Page 1
                const sbRect = this.sidebar.getBoundingClientRect();
                const thRect = activeThumb.getBoundingClientRect();
                if (thRect.top < sbRect.top + 8) {
                    this.sidebar.scrollBy({ top: thRect.top - sbRect.top - 12, behavior: 'auto' });
                } else if (thRect.bottom > sbRect.bottom - 8) {
                    this.sidebar.scrollBy({ top: thRect.bottom - sbRect.bottom + 12, behavior: 'auto' });
                }
            }
        }

        if (scrollTo) {
            const targetPage = this.container.querySelector(`.page-container[data-page-num="${clamped}"]`);
            if (targetPage) {
                const toolbarH = document.querySelector('.tools-menu-bar')?.getBoundingClientRect().height || 80;
                const absTop = targetPage.getBoundingClientRect().top + window.scrollY - (toolbarH + 12);
                const dist = Math.abs(window.scrollY - absTop);
                window.scrollTo({
                    top: Math.max(0, absTop),
                    behavior: dist > 2500 ? 'auto' : 'smooth'
                });
            }
        }

        this.onPageChange(clamped, this.totalPages);
    }

    goToPage(pageNum) {
        this.setCurrentPage(pageNum, true);
        this.ensurePageRendered(pageNum);
    }

    async zoom(delta) {
        return this.setZoom(this.scale + delta);
    }

    async setZoom(newScale) {
        const clamped = Math.round(Math.max(0.5, Math.min(2.5, newScale)) * 100) / 100;
        if (Math.abs(clamped - this.scale) < 0.001) return;
        this.scale = clamped;

        if (!this.pdfDoc) return;

        // First update all logical dimensions synchronously so overlays stay aligned immediately
        for (let i = 1; i <= this.totalPages; i++) {
            const pageWrap = this.getPageWrap(i);
            const metrics = this.pageMetrics.get(i);
            if (pageWrap && metrics) {
                const page = await this.pdfDoc.getPage(i);
                const viewport = page.getViewport({ scale: this.scale });
                const cssW = Math.round(viewport.width);
                const cssH = Math.round(viewport.height);

                metrics.width = cssW;
                metrics.height = cssH;
                metrics.renderedScale = null;

                pageWrap.dataset.logicalWidth = String(cssW);
                pageWrap.dataset.logicalHeight = String(cssH);
                pageWrap.style.width = `${cssW}px`;
                pageWrap.style.height = `${cssH}px`;

                const canvas = pageWrap.querySelector('canvas.page');
                if (canvas) {
                    canvas.style.width = `${cssW}px`;
                    canvas.style.height = `${cssH}px`;
                }
            }
        }

        // Notify overlays immediately so coordinates update smoothly
        this.onZoom(this.scale);

        // Re-render visible/near pages (or all if <= 10 pages)
        const renderAllNow = this.totalPages <= 10;
        for (let i = 1; i <= this.totalPages; i++) {
            const pageWrap = this.getPageWrap(i);
            if (!pageWrap) continue;
            if (renderAllNow || Math.abs(i - this.currentPage) <= 2) {
                const canvas = pageWrap.querySelector('canvas.page');
                await this._renderPageToCanvas(i, canvas, pageWrap);
            }
        }

        if (window.textEditor) {
            for (let i = 1; i <= this.totalPages; i++) {
                const items = window.textEditor.pageTextData.get(i);
                if (items) window.textEditor.renderTextOverlayLayer(i, items);
            }
            window.textEditor.relayoutAllItems();
        }
    }

    /**
     * Create a realistic default sample PDF document if user has not uploaded one
     */
    static async createSampleDocument() {
        const { PDFDocument, rgb, StandardFonts } = window.PDFLib;
        const pdfDoc = await PDFDocument.create();
        const page = pdfDoc.addPage([595.28, 841.89]);

        const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
        const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
        const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

        const primaryColor = rgb(0.0, 0.73, 0.53);
        const darkColor = rgb(0.15, 0.18, 0.22);
        const grayColor = rgb(0.45, 0.48, 0.52);
        const lightBg = rgb(0.95, 0.97, 0.99);

        page.drawRectangle({ x: 0, y: 841.89 - 80, width: 595.28, height: 80, color: lightBg });
        page.drawText('DTS PDF SERVICES', { x: 50, y: 841.89 - 45, size: 16, font: fontBold, color: primaryColor });
        page.drawText('E-SIGNATURE AUTHORIZATION AGREEMENT', { x: 50, y: 841.89 - 62, size: 10, font: fontRegular, color: grayColor });

        page.drawText('1. Purpose of Agreement', { x: 50, y: 720, size: 12, font: fontBold, color: darkColor });
        const bodyText = [
            'This agreement confirms that all signatures executed through this digital platform',
            'carry full legal validity and binding electronic acknowledgment as outlined by standard',
            'electronic transaction laws and compliance specifications.'
        ];
        let curY = 700;
        for (const line of bodyText) {
            page.drawText(line, { x: 50, y: curY, size: 10, font: fontRegular, color: darkColor });
            curY -= 16;
        }

        page.drawText('2. Terms and Acknowledgments', { x: 50, y: 630, size: 12, font: fontBold, color: darkColor });
        const termsText = [
            'By placing your signature in the designated signature area below, you acknowledge',
            'that you have reviewed the document contents and approve the terms in full.',
            'You may sign by typing your name, drawing your signature, or uploading an image of your signature.'
        ];
        curY = 610;
        for (const line of termsText) {
            page.drawText(line, { x: 50, y: curY, size: 10, font: fontRegular, color: darkColor });
            curY -= 16;
        }

        page.drawRectangle({
            x: 50, y: 400, width: 495, height: 140,
            borderColor: rgb(0.85, 0.88, 0.92), borderWidth: 1, color: rgb(0.98, 0.99, 1.0)
        });
        page.drawText('SIGNATURE EXECUTION BLOCK', { x: 70, y: 515, size: 11, font: fontBold, color: primaryColor });
        page.drawText('Authorized Signature Line:', { x: 70, y: 485, size: 9, font: fontRegular, color: grayColor });
        page.drawLine({ start: { x: 70, y: 440 }, end: { x: 340, y: 440 }, thickness: 1, color: rgb(0.7, 0.75, 0.8) });
        page.drawText('(Sign above using Type, Draw, or Upload)', { x: 70, y: 425, size: 8, font: fontItalic, color: grayColor });
        page.drawLine({ start: { x: 380, y: 440 }, end: { x: 510, y: 440 }, thickness: 1, color: rgb(0.7, 0.75, 0.8) });
        const today = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
        page.drawText(`Date: ${today}`, { x: 380, y: 425, size: 9, font: fontRegular, color: grayColor });
        page.drawText('Page 1 of 3 • Generated for DTS Sign & Signature • Confidential', { x: 130, y: 35, size: 8, font: fontRegular, color: grayColor });

        // PAGE 2
        const page2 = pdfDoc.addPage([595.28, 841.89]);
        page2.drawRectangle({ x: 0, y: 841.89 - 80, width: 595.28, height: 80, color: lightBg });
        page2.drawText('DTS PDF SERVICES', { x: 50, y: 841.89 - 45, size: 16, font: fontBold, color: primaryColor });
        page2.drawText('SCHEDULE A: SCOPE OF SERVICES & AUDIT TRAIL', { x: 50, y: 841.89 - 62, size: 10, font: fontRegular, color: grayColor });
        page2.drawText('3. Digital Audit Log & Timestamp Specifications', { x: 50, y: 720, size: 12, font: fontBold, color: darkColor });
        const p2Body = [
            'All electronic signature actions executed via this interface generate a tamper-evident audit record.',
            'Each placed signature records normalized page coordinates (x, y, width, height) relative to the',
            'PDF media box, preserving resolution across print and display viewports.',
            '',
            'Copied signatures across pages can each be positioned, resized, and rotated independently.'
        ];
        let p2Y = 690;
        for (const line of p2Body) {
            if (line) page2.drawText(line, { x: 50, y: p2Y, size: 10, font: fontRegular, color: darkColor });
            p2Y -= 16;
        }
        page2.drawRectangle({
            x: 50, y: 450, width: 495, height: 100,
            borderColor: rgb(0.85, 0.88, 0.92), borderWidth: 1, color: rgb(0.98, 0.99, 1.0)
        });
        page2.drawText('PAGE 2 INITIALS / INDEPENDENT SIGNATURE AREA', { x: 70, y: 525, size: 10, font: fontBold, color: primaryColor });
        page2.drawLine({ start: { x: 70, y: 480 }, end: { x: 250, y: 480 }, thickness: 1, color: rgb(0.7, 0.75, 0.8) });
        page2.drawText('Initial Here / Independent Placement', { x: 70, y: 465, size: 8, font: fontItalic, color: grayColor });
        page2.drawText('Page 2 of 3 • Generated for DTS Sign & Signature • Confidential', { x: 130, y: 35, size: 8, font: fontRegular, color: grayColor });

        // PAGE 3
        const page3 = pdfDoc.addPage([595.28, 841.89]);
        page3.drawRectangle({ x: 0, y: 841.89 - 80, width: 595.28, height: 80, color: lightBg });
        page3.drawText('DTS PDF SERVICES', { x: 50, y: 841.89 - 45, size: 16, font: fontBold, color: primaryColor });
        page3.drawText('SECTION 4: FINAL EXECUTION & ACKNOWLEDGMENT', { x: 50, y: 841.89 - 62, size: 10, font: fontRegular, color: grayColor });
        page3.drawText('4. Final Binding Signatures', { x: 50, y: 720, size: 12, font: fontBold, color: darkColor });
        page3.drawText('The parties hereto have executed this document as of the date first recorded below.', { x: 50, y: 690, size: 10, font: fontRegular, color: darkColor });
        page3.drawRectangle({
            x: 50, y: 400, width: 495, height: 140,
            borderColor: rgb(0.85, 0.88, 0.92), borderWidth: 1, color: rgb(0.98, 0.99, 1.0)
        });
        page3.drawText('FINAL COUNTERSIGNATURE BLOCK', { x: 70, y: 515, size: 11, font: fontBold, color: primaryColor });
        page3.drawLine({ start: { x: 70, y: 440 }, end: { x: 340, y: 440 }, thickness: 1, color: rgb(0.7, 0.75, 0.8) });
        page3.drawText('(Countersignature / Final Signature)', { x: 70, y: 425, size: 8, font: fontItalic, color: grayColor });
        page3.drawLine({ start: { x: 380, y: 440 }, end: { x: 510, y: 440 }, thickness: 1, color: rgb(0.7, 0.75, 0.8) });
        page3.drawText('Date Executed', { x: 380, y: 425, size: 9, font: fontRegular, color: grayColor });
        page3.drawText('Page 3 of 3 • Generated for DTS Sign & Signature • Confidential', { x: 130, y: 35, size: 8, font: fontRegular, color: grayColor });

        return await pdfDoc.save();
    }
}

window.PDFViewer = PDFViewer;
