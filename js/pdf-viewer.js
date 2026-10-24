/**
 * High-DPI Multi-Page PDF Viewer Engine
 * Renders pages using PDF.js, handles scale/zoom, thumbnail navigation sidebar,
 * and page container events.
 */
class PDFViewer {
    constructor(container, options = {}) {
        this.container = container;
        this.sidebar = options.sidebar || document.getElementById('navigationSidePanel');
        this.onPageClick = options.onPageClick || (() => {});
        this.scale = 1.25;
        this.pdfDoc = null;
        this.pdfBytes = null;
        this.totalPages = 0;
        this.pageElements = [];
        
        // Configure PDF.js worker
        if (window.pdfjsLib) {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        }
    }
    
    async loadPdf(arrayBuffer) {
        this.pdfBytes = new Uint8Array(arrayBuffer);
        const loadingTask = window.pdfjsLib.getDocument({ data: this.pdfBytes });
        this.pdfDoc = await loadingTask.promise;
        this.totalPages = this.pdfDoc.numPages;
        
        await this.renderAllPages();
        this._renderThumbnails();
    }
    
    async renderAllPages() {
        this.container.innerHTML = '';
        this.pageElements = [];
        
        for (let i = 1; i <= this.totalPages; i++) {
            const pageContainer = document.createElement('div');
            pageContainer.className = 'page-container';
            pageContainer.setAttribute('data-page-num', i);
            
            // Header above page with page number & tools
            const pageAbove = document.createElement('div');
            pageAbove.className = 'page-above';
            pageAbove.innerHTML = `
                <span class="page-number-label">${i}</span>
                <div class="page-tools-menu">
                    <button type="button" class="btn btn-default btn-xs zoom-in-btn" title="Zoom In"><i class="fal fa-search-plus"></i></button>
                    <button type="button" class="btn btn-default btn-xs zoom-out-btn" title="Zoom Out"><i class="fal fa-search-minus"></i></button>
                </div>
            `;
            
            // Page wrapper
            const pageWrap = document.createElement('div');
            pageWrap.className = 'page-wrap';
            pageWrap.setAttribute('data-page-num', i);
            
            const canvas = document.createElement('canvas');
            canvas.className = 'page';
            pageWrap.appendChild(canvas);
            
            pageContainer.appendChild(pageAbove);
            pageContainer.appendChild(pageWrap);
            this.container.appendChild(pageContainer);
            
            // Page click listener for signature stamping
            pageWrap.addEventListener('click', (e) => {
                if (!e.target.closest('.ui-wrapper')) {
                    this.onPageClick(pageWrap, e);
                }
            });
            
            // Zoom buttons
            pageAbove.querySelector('.zoom-in-btn').addEventListener('click', () => this.zoom(0.15));
            pageAbove.querySelector('.zoom-out-btn').addEventListener('click', () => this.zoom(-0.15));
            
            await this._renderPageToCanvas(i, canvas, pageWrap);
            this.pageElements.push(pageWrap);
        }
    }
    
    async _renderPageToCanvas(pageNum, canvas, pageWrap) {
        const page = await this.pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: this.scale });
        
        // High-DPI crisp rendering
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        
        pageWrap.style.width = `${Math.floor(viewport.width)}px`;
        pageWrap.style.height = `${Math.floor(viewport.height)}px`;
        
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        
        const renderContext = {
            canvasContext: ctx,
            viewport: viewport
        };
        await page.render(renderContext).promise;
    }
    
    async _renderThumbnails() {
        if (!this.sidebar) return;
        const listContainer = this.sidebar.querySelector('#pdf-thumbnail-list');
        if (!listContainer) return;
        listContainer.innerHTML = '';
        
        for (let i = 1; i <= this.totalPages; i++) {
            const page = await this.pdfDoc.getPage(i);
            const thumbViewport = page.getViewport({ scale: 0.2 });
            
            const thumbWrap = document.createElement('div');
            thumbWrap.className = 'pdf-thumb-item' + (i === 1 ? ' active' : '');
            thumbWrap.setAttribute('data-page', i);
            
            const thumbCanvas = document.createElement('canvas');
            thumbCanvas.width = thumbViewport.width;
            thumbCanvas.height = thumbViewport.height;
            const tCtx = thumbCanvas.getContext('2d');
            
            await page.render({ canvasContext: tCtx, viewport: thumbViewport }).promise;
            
            thumbWrap.appendChild(thumbCanvas);
            const numLabel = document.createElement('div');
            numLabel.className = 'thumb-page-label';
            numLabel.textContent = `Page ${i}`;
            thumbWrap.appendChild(numLabel);
            
            thumbWrap.addEventListener('click', () => {
                const targetPage = this.container.querySelector(`.page-container[data-page-num="${i}"]`);
                if (targetPage) {
                    targetPage.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    this.sidebar.querySelectorAll('.pdf-thumb-item').forEach(t => t.classList.remove('active'));
                    thumbWrap.classList.add('active');
                }
            });
            
            listContainer.appendChild(thumbWrap);
        }
    }
    
    async zoom(delta) {
        this.scale = Math.max(0.6, Math.min(2.5, this.scale + delta));
        for (let i = 1; i <= this.totalPages; i++) {
            const pageWrap = this.container.querySelector(`.page-wrap[data-page-num="${i}"]`);
            if (pageWrap) {
                const canvas = pageWrap.querySelector('canvas.page');
                await this._renderPageToCanvas(i, canvas, pageWrap);
            }
        }
        if (window.textEditor) {
            for (let i = 1; i <= this.totalPages; i++) {
                const items = window.textEditor.pageTextData.get(i);
                if (items) window.textEditor.renderTextOverlayLayer(i, items);
            }
        }
    }
    
    /**
     * Create a realistic default sample PDF document if user has not uploaded one
     */
    static async createSampleDocument() {
        const { PDFDocument, rgb, StandardFonts } = window.PDFLib;
        const pdfDoc = await PDFDocument.create();
        const page = pdfDoc.addPage([595.28, 841.89]); // A4 Size in points
        
        const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
        const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
        const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
        
        const primaryColor = rgb(0.0, 0.73, 0.53); // DTS Green
        const darkColor = rgb(0.15, 0.18, 0.22);
        const grayColor = rgb(0.45, 0.48, 0.52);
        const lightBg = rgb(0.95, 0.97, 0.99);
        
        // Header Banner
        page.drawRectangle({
            x: 0,
            y: 841.89 - 80,
            width: 595.28,
            height: 80,
            color: lightBg
        });
        
        page.drawText('DTS PDF SERVICES', {
            x: 50,
            y: 841.89 - 45,
            size: 16,
            font: fontBold,
            color: primaryColor
        });
        
        page.drawText('E-SIGNATURE AUTHORIZATION AGREEMENT', {
            x: 50,
            y: 841.89 - 62,
            size: 10,
            font: fontRegular,
            color: grayColor
        });
        
        // Agreement Body
        page.drawText('1. Purpose of Agreement', {
            x: 50,
            y: 720,
            size: 12,
            font: fontBold,
            color: darkColor
        });
        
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
        
        page.drawText('2. Terms and Acknowledgments', {
            x: 50,
            y: 630,
            size: 12,
            font: fontBold,
            color: darkColor
        });
        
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
        
        // Signature Block Area
        page.drawRectangle({
            x: 50,
            y: 400,
            width: 495,
            height: 140,
            borderColor: rgb(0.85, 0.88, 0.92),
            borderWidth: 1,
            color: rgb(0.98, 0.99, 1.0)
        });
        
        page.drawText('SIGNATURE EXECUTION BLOCK', {
            x: 70,
            y: 515,
            size: 11,
            font: fontBold,
            color: primaryColor
        });
        
        page.drawText('Authorized Signature Line:', {
            x: 70,
            y: 485,
            size: 9,
            font: fontRegular,
            color: grayColor
        });
        
        // Signature line
        page.drawLine({
            start: { x: 70, y: 440 },
            end: { x: 340, y: 440 },
            thickness: 1,
            color: rgb(0.7, 0.75, 0.8)
        });
        
        page.drawText('(Sign above using Type, Draw, or Upload)', {
            x: 70,
            y: 425,
            size: 8,
            font: fontItalic,
            color: grayColor
        });
        
        // Date block
        page.drawLine({
            start: { x: 380, y: 440 },
            end: { x: 510, y: 440 },
            thickness: 1,
            color: rgb(0.7, 0.75, 0.8)
        });
        
        const today = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
        page.drawText(`Date: ${today}`, {
            x: 380,
            y: 425,
            size: 9,
            font: fontRegular,
            color: grayColor
        });
        
        // Document Footer
        page.drawText('Page 1 of 3 • Generated for DTS Sign & Signature • Confidential', {
            x: 130,
            y: 35,
            size: 8,
            font: fontRegular,
            color: grayColor
        });
        
        // PAGE 2: Schedule A - Scope of Services
        const page2 = pdfDoc.addPage([595.28, 841.89]);
        page2.drawRectangle({
            x: 0,
            y: 841.89 - 80,
            width: 595.28,
            height: 80,
            color: lightBg
        });
        page2.drawText('DTS PDF SERVICES', {
            x: 50,
            y: 841.89 - 45,
            size: 16,
            font: fontBold,
            color: primaryColor
        });
        page2.drawText('SCHEDULE A: SCOPE OF SERVICES & AUDIT TRAIL', {
            x: 50,
            y: 841.89 - 62,
            size: 10,
            font: fontRegular,
            color: grayColor
        });
        page2.drawText('3. Digital Audit Log & Timestamp Specifications', {
            x: 50,
            y: 720,
            size: 12,
            font: fontBold,
            color: darkColor
        });
        const p2Body = [
            'All electronic signature actions executed via this interface generate a tamper-evident audit record.',
            'Each placed signature records normalized page coordinates (x, y, width, height) relative to the',
            'PDF media box, preserving resolution across print and display viewports.',
            '',
            'Repeated signatures maintain geometric parity across selected document pages (All, Even, Odd, or Range).'
        ];
        let p2Y = 690;
        for (const line of p2Body) {
            if (line) {
                page2.drawText(line, { x: 50, y: p2Y, size: 10, font: fontRegular, color: darkColor });
            }
            p2Y -= 16;
        }
        page2.drawRectangle({
            x: 50,
            y: 450,
            width: 495,
            height: 100,
            borderColor: rgb(0.85, 0.88, 0.92),
            borderWidth: 1,
            color: rgb(0.98, 0.99, 1.0)
        });
        page2.drawText('PAGE 2 INITIALS / REPEAT STAMP AREA', {
            x: 70,
            y: 525,
            size: 10,
            font: fontBold,
            color: primaryColor
        });
        page2.drawLine({
            start: { x: 70, y: 480 },
            end: { x: 250, y: 480 },
            thickness: 1,
            color: rgb(0.7, 0.75, 0.8)
        });
        page2.drawText('Initial Here / Repeat Signature Area', {
            x: 70,
            y: 465,
            size: 8,
            font: fontItalic,
            color: grayColor
        });
        page2.drawText('Page 2 of 3 • Generated for DTS Sign & Signature • Confidential', {
            x: 130,
            y: 35,
            size: 8,
            font: fontRegular,
            color: grayColor
        });

        // PAGE 3: Final Acceptance & Notarization
        const page3 = pdfDoc.addPage([595.28, 841.89]);
        page3.drawRectangle({
            x: 0,
            y: 841.89 - 80,
            width: 595.28,
            height: 80,
            color: lightBg
        });
        page3.drawText('DTS PDF SERVICES', {
            x: 50,
            y: 841.89 - 45,
            size: 16,
            font: fontBold,
            color: primaryColor
        });
        page3.drawText('SECTION 4: FINAL EXECUTION & ACKNOWLEDGMENT', {
            x: 50,
            y: 841.89 - 62,
            size: 10,
            font: fontRegular,
            color: grayColor
        });
        page3.drawText('4. Final Binding Signatures', {
            x: 50,
            y: 720,
            size: 12,
            font: fontBold,
            color: darkColor
        });
        page3.drawText('The parties hereto have executed this document as of the date first recorded below.', {
            x: 50,
            y: 690,
            size: 10,
            font: fontRegular,
            color: darkColor
        });
        page3.drawRectangle({
            x: 50,
            y: 400,
            width: 495,
            height: 140,
            borderColor: rgb(0.85, 0.88, 0.92),
            borderWidth: 1,
            color: rgb(0.98, 0.99, 1.0)
        });
        page3.drawText('FINAL COUNTERSIGNATURE BLOCK', {
            x: 70,
            y: 515,
            size: 11,
            font: fontBold,
            color: primaryColor
        });
        page3.drawLine({
            start: { x: 70, y: 440 },
            end: { x: 340, y: 440 },
            thickness: 1,
            color: rgb(0.7, 0.75, 0.8)
        });
        page3.drawText('(Countersignature / Final Signature)', {
            x: 70,
            y: 425,
            size: 8,
            font: fontItalic,
            color: grayColor
        });
        page3.drawLine({
            start: { x: 380, y: 440 },
            end: { x: 510, y: 440 },
            thickness: 1,
            color: rgb(0.7, 0.75, 0.8)
        });
        page3.drawText('Date Executed', {
            x: 380,
            y: 425,
            size: 9,
            font: fontRegular,
            color: grayColor
        });
        page3.drawText('Page 3 of 3 • Generated for DTS Sign & Signature • Confidential', {
            x: 130,
            y: 35,
            size: 8,
            font: fontRegular,
            color: grayColor
        });
        
        return await pdfDoc.save();
    }
}

window.PDFViewer = PDFViewer;
