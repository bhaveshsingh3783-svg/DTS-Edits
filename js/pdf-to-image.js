/**
 * Client-Side PDF to Images Converter (iLovePDF-inspired UX, 100% Local & Private)
 *
 * Features:
 * - Accepts active/saved edited PDF automatically or local PDF upload
 * - Preserves all signatures, watermarks, headers, footers, text edits, and whiteouts
 * - Convert entire PDF or selected pages (clickable thumbnail grid + range syntax)
 * - Supports JPG and PNG output formats
 * - Adjustable DPI resolution (72 / 150 / 300 / custom) and JPEG quality slider
 * - Preserves original page aspect ratio (including mixed page sizes)
 * - Live image previews with Lightbox zoom, individual downloads, and ZIP download
 */
class PDFToImageConverter {
    constructor(options = {}) {
        this.onBackToEditor = options.onBackToEditor || (() => {});
        this.onOpenLightbox = options.onOpenLightbox || (() => {});
        this.onGoToImageToPdf = options.onGoToImageToPdf || (() => {});

        this.pdfBytes = null;
        this.pdfDoc = null;
        this.filename = 'document.pdf';
        this.sourceBadgeText = '';
        this.totalPages = 0;

        this.pageMode = 'all'; // 'all' | 'selected'
        this.selectedPages = new Set();
        this.format = 'jpg'; // 'jpg' | 'png'
        this.dpi = 150;
        this.quality = 0.92;
        this.convertedImages = []; // [{ pageNum, name, dataUrl, blob, width, height, sizeBytes }]
        this.isConverting = false;

        this._bindEvents();
    }

    _bindEvents() {
        const fileInput = document.getElementById('p2iFileInput');
        const dropArea = document.getElementById('p2iDropArea');
        const changePdfBtn = document.getElementById('p2iChangePdfBtn');

        if (dropArea && fileInput) {
            dropArea.addEventListener('click', () => fileInput.click());
            dropArea.addEventListener('dragover', (e) => {
                e.preventDefault();
                dropArea.classList.add('drag-over');
            });
            dropArea.addEventListener('dragleave', () => dropArea.classList.remove('drag-over'));
            dropArea.addEventListener('drop', async (e) => {
                e.preventDefault();
                dropArea.classList.remove('drag-over');
                if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                    await this._handleFileUpload(e.dataTransfer.files[0]);
                }
            });
            fileInput.addEventListener('change', async (e) => {
                if (e.target.files && e.target.files[0]) {
                    await this._handleFileUpload(e.target.files[0]);
                    fileInput.value = '';
                }
            });
        }

        if (changePdfBtn && fileInput) {
            changePdfBtn.addEventListener('click', () => fileInput.click());
        }

        // Page selection mode
        document.querySelectorAll('input[name="p2iPageMode"]').forEach(r => {
            r.addEventListener('change', (e) => {
                this.pageMode = e.target.value;
                this._updatePageSelectionUI();
            });
        });

        const rangeInput = document.getElementById('p2iPageRangeInput');
        if (rangeInput) {
            rangeInput.addEventListener('input', (e) => {
                this._applyRangeString(e.target.value);
            });
        }

        const selAllBtn = document.getElementById('p2iSelectAllBtn');
        const selNoneBtn = document.getElementById('p2iSelectNoneBtn');
        const selOddBtn = document.getElementById('p2iSelectOddBtn');
        const selEvenBtn = document.getElementById('p2iSelectEvenBtn');

        if (selAllBtn) selAllBtn.addEventListener('click', () => this._selectPattern('all'));
        if (selNoneBtn) selNoneBtn.addEventListener('click', () => this._selectPattern('none'));
        if (selOddBtn) selOddBtn.addEventListener('click', () => this._selectPattern('odd'));
        if (selEvenBtn) selEvenBtn.addEventListener('click', () => this._selectPattern('even'));

        // Format selection
        document.querySelectorAll('.p2i-format-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.p2i-format-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.format = btn.getAttribute('data-format');
                this._updateQualityVisibility();
            });
        });

        // DPI presets & slider
        const dpiSlider = document.getElementById('p2iDpiSlider');
        const dpiVal = document.getElementById('p2iDpiVal');
        document.querySelectorAll('.p2i-dpi-card').forEach(card => {
            card.addEventListener('click', () => {
                document.querySelectorAll('.p2i-dpi-card').forEach(c => c.classList.remove('active'));
                card.classList.add('active');
                this.dpi = parseInt(card.getAttribute('data-dpi'), 10) || 150;
                if (dpiSlider) dpiSlider.value = String(this.dpi);
                if (dpiVal) dpiVal.textContent = `${this.dpi} DPI`;
            });
        });

        if (dpiSlider) {
            dpiSlider.addEventListener('input', (e) => {
                this.dpi = parseInt(e.target.value, 10) || 150;
                if (dpiVal) dpiVal.textContent = `${this.dpi} DPI`;
                document.querySelectorAll('.p2i-dpi-card').forEach(c => {
                    c.classList.toggle('active', parseInt(c.getAttribute('data-dpi'), 10) === this.dpi);
                });
            });
        }

        // JPEG Quality slider
        const qSlider = document.getElementById('p2iQualitySlider');
        const qVal = document.getElementById('p2iQualityVal');
        if (qSlider) {
            qSlider.addEventListener('input', (e) => {
                const pct = parseInt(e.target.value, 10);
                this.quality = pct / 100;
                if (qVal) qVal.textContent = `${pct}%`;
            });
        }

        // Convert Button
        const convertBtn = document.getElementById('p2iConvertBtn');
        if (convertBtn) {
            convertBtn.addEventListener('click', () => this.convert());
        }

        // Download All as ZIP (top & bottom buttons)
        const downloadZipBtn = document.getElementById('p2iDownloadZipBtn');
        if (downloadZipBtn) {
            downloadZipBtn.addEventListener('click', () => this.downloadAllAsZip());
        }
        const bottomZipBtn = document.getElementById('p2iBottomZipBtn');
        if (bottomZipBtn) {
            bottomZipBtn.addEventListener('click', () => this.downloadAllAsZip());
        }

        // Direct handoff of converted images from this PDF to Images-to-PDF converter
        const toI2pBtn = document.getElementById('p2iToI2pBtn');
        if (toI2pBtn) {
            toI2pBtn.addEventListener('click', () => this.sendToImageToPdf());
        }

        const backToOptionsBtn = document.getElementById('p2iBackToOptionsBtn');
        if (backToOptionsBtn) {
            backToOptionsBtn.addEventListener('click', () => {
                document.getElementById('p2iResultsSection').style.display = 'none';
                document.getElementById('p2iWorkspace').style.display = 'grid';
            });
        }

        const backEditorBtn = document.getElementById('p2iBackToEditorBtn');
        if (backEditorBtn) {
            backEditorBtn.addEventListener('click', () => this.onBackToEditor());
        }
    }

    async _handleFileUpload(file) {
        if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
            alert('Please select a valid PDF file.');
            return;
        }
        try {
            const buf = await file.arrayBuffer();
            await this.loadFromBytes(new Uint8Array(buf), file.name, 'Uploaded PDF');
        } catch (err) {
            console.error('Failed to load PDF for conversion:', err);
            alert('Could not open this PDF file: ' + err.message);
        }
    }

    async loadFromBytes(pdfBytes, filename = 'document.pdf', sourceBadgeText = 'Loaded PDF') {
        this.pdfBytes = new Uint8Array(pdfBytes);
        this.filename = filename;
        this.sourceBadgeText = sourceBadgeText;
        this.convertedImages = [];

        const loadingTask = window.pdfjsLib.getDocument({ data: new Uint8Array(this.pdfBytes) });
        this.pdfDoc = await loadingTask.promise;
        this.totalPages = this.pdfDoc.numPages;

        this.selectedPages.clear();
        for (let p = 1; p <= this.totalPages; p++) {
            this.selectedPages.add(p);
        }

        // Show workspace, hide empty upload card
        const emptyState = document.getElementById('p2iEmptyState');
        const workspace = document.getElementById('p2iWorkspace');
        const results = document.getElementById('p2iResultsSection');
        if (emptyState) emptyState.style.display = 'none';
        if (workspace) workspace.style.display = 'grid';
        if (results) results.style.display = 'none';

        const nameEl = document.getElementById('p2iFileName');
        const metaEl = document.getElementById('p2iFileMeta');
        const badgeEl = document.getElementById('p2iSourceBadge');
        if (nameEl) nameEl.textContent = filename;
        if (metaEl) metaEl.textContent = `${this.totalPages} page${this.totalPages === 1 ? '' : 's'} • ${this._formatBytes(this.pdfBytes.byteLength)}`;
        if (badgeEl) badgeEl.textContent = sourceBadgeText;

        this._updateQualityVisibility();
        this._updatePageSelectionUI();
        await this._renderSourceThumbnails();
    }

    hasDocument() {
        return !!this.pdfDoc;
    }

    reset() {
        this.pdfBytes = null;
        this.pdfDoc = null;
        this.totalPages = 0;
        this.selectedPages.clear();
        this.convertedImages = [];
        const emptyState = document.getElementById('p2iEmptyState');
        const workspace = document.getElementById('p2iWorkspace');
        const results = document.getElementById('p2iResultsSection');
        if (emptyState) emptyState.style.display = 'block';
        if (workspace) workspace.style.display = 'none';
        if (results) results.style.display = 'none';
    }

    _updateQualityVisibility() {
        const qWrap = document.getElementById('p2iQualityControlWrap');
        const pngNote = document.getElementById('p2iPngLosslessNote');
        if (qWrap) qWrap.style.display = this.format === 'jpg' ? 'block' : 'none';
        if (pngNote) pngNote.style.display = this.format === 'png' ? 'block' : 'none';
    }

    _updatePageSelectionUI() {
        const rangeBox = document.getElementById('p2iRangeWrap');
        if (rangeBox) {
            rangeBox.style.display = this.pageMode === 'selected' ? 'block' : 'none';
        }
        const countLabel = document.getElementById('p2iSelectedCountLabel');
        if (countLabel) {
            const count = this.pageMode === 'all' ? this.totalPages : this.selectedPages.size;
            countLabel.textContent = `${count} of ${this.totalPages} page(s) selected`;
        }
        const grid = document.getElementById('p2iPageThumbGrid');
        if (grid) {
            grid.querySelectorAll('.p2i-thumb-card').forEach(card => {
                const p = parseInt(card.getAttribute('data-page'), 10);
                const isSel = this.pageMode === 'all' || this.selectedPages.has(p);
                card.classList.toggle('selected', isSel);
                const cb = card.querySelector('.p2i-thumb-check');
                if (cb) cb.checked = isSel;
            });
        }
        const rangeInput = document.getElementById('p2iPageRangeInput');
        if (rangeInput && document.activeElement !== rangeInput) {
            rangeInput.value = this._formatRangeString(this.selectedPages);
        }
    }

    _selectPattern(pattern) {
        this.pageMode = 'selected';
        const selRadio = document.querySelector('input[name="p2iPageMode"][value="selected"]');
        if (selRadio) selRadio.checked = true;
        this.selectedPages.clear();
        for (let p = 1; p <= this.totalPages; p++) {
            if (pattern === 'all') this.selectedPages.add(p);
            else if (pattern === 'odd' && p % 2 !== 0) this.selectedPages.add(p);
            else if (pattern === 'even' && p % 2 === 0) this.selectedPages.add(p);
        }
        this._updatePageSelectionUI();
    }

    _applyRangeString(str) {
        this.selectedPages.clear();
        const parts = (str || '').split(',');
        for (const part of parts) {
            const clean = part.trim();
            if (!clean) continue;
            if (clean.includes('-')) {
                const [a, b] = clean.split('-').map(Number);
                if (!isNaN(a) && !isNaN(b)) {
                    const start = Math.max(1, Math.min(a, b));
                    const end = Math.min(this.totalPages, Math.max(a, b));
                    for (let p = start; p <= end; p++) this.selectedPages.add(p);
                }
            } else {
                const p = parseInt(clean, 10);
                if (!isNaN(p) && p >= 1 && p <= this.totalPages) this.selectedPages.add(p);
            }
        }
        this._updatePageSelectionUI();
    }

    _formatRangeString(set) {
        const arr = Array.from(set).sort((a, b) => a - b);
        if (arr.length === 0) return '';
        const ranges = [];
        let start = arr[0], prev = arr[0];
        for (let i = 1; i < arr.length; i++) {
            if (arr[i] === prev + 1) {
                prev = arr[i];
            } else {
                ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
                start = prev = arr[i];
            }
        }
        ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
        return ranges.join(', ');
    }

    async _renderSourceThumbnails() {
        const grid = document.getElementById('p2iPageThumbGrid');
        if (!grid || !this.pdfDoc) return;
        grid.innerHTML = '';

        for (let p = 1; p <= this.totalPages; p++) {
            const card = document.createElement('div');
            card.className = 'p2i-thumb-card selected';
            card.setAttribute('data-page', p);
            card.innerHTML = `
                <div class="p2i-thumb-check-wrap">
                    <input type="checkbox" class="p2i-thumb-check" checked>
                </div>
                <div class="p2i-thumb-canvas-wrap">
                    <canvas></canvas>
                </div>
                <div class="p2i-thumb-footer">
                    <span>Page ${p}</span>
                    <span class="p2i-thumb-dims">...</span>
                </div>
            `;

            card.addEventListener('click', () => {
                if (this.pageMode !== 'selected') {
                    this.pageMode = 'selected';
                    const selRadio = document.querySelector('input[name="p2iPageMode"][value="selected"]');
                    if (selRadio) selRadio.checked = true;
                }
                if (this.selectedPages.has(p)) {
                    this.selectedPages.delete(p);
                } else {
                    this.selectedPages.add(p);
                }
                this._updatePageSelectionUI();
            });

            grid.appendChild(card);

            try {
                const page = await this.pdfDoc.getPage(p);
                const baseVp = page.getViewport({ scale: 1 });
                const thumbScale = Math.min(0.32, 160 / Math.max(1, baseVp.width));
                const vp = page.getViewport({ scale: thumbScale });
                const canvas = card.querySelector('canvas');
                canvas.width = Math.max(1, Math.round(vp.width));
                canvas.height = Math.max(1, Math.round(vp.height));
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                await page.render({ canvasContext: ctx, viewport: vp, background: 'rgba(255,255,255,1)' }).promise;
                const dimsEl = card.querySelector('.p2i-thumb-dims');
                if (dimsEl) {
                    dimsEl.textContent = `${Math.round(baseVp.width)}×${Math.round(baseVp.height)}pt`;
                }
            } catch (err) {
                console.warn(`Thumbnail preview failed for page ${p}:`, err);
            }

            if (p % 4 === 0) await new Promise(r => setTimeout(r, 0));
        }

        this._updatePageSelectionUI();
    }

    async convert() {
        if (!this.pdfDoc || this.isConverting) return;

        const targetPages = this.pageMode === 'all'
            ? Array.from({ length: this.totalPages }, (_, i) => i + 1)
            : Array.from(this.selectedPages).sort((a, b) => a - b);

        if (targetPages.length === 0) {
            alert('Please select at least one page to convert.');
            return;
        }

        this.isConverting = true;
        this.convertedImages = [];

        const convertBtn = document.getElementById('p2iConvertBtn');
        const progressWrap = document.getElementById('p2iProgressWrap');
        const progressBar = document.getElementById('p2iProgressBar');
        const progressText = document.getElementById('p2iProgressText');

        if (convertBtn) convertBtn.disabled = true;
        if (progressWrap) progressWrap.style.display = 'block';

        const baseName = (this.filename || 'document.pdf').replace(/\.pdf$/i, '');
        const ext = this.format === 'png' ? 'png' : 'jpg';
        const mime = this.format === 'png' ? 'image/png' : 'image/jpeg';
        const scale = this.dpi / 72;

        try {
            for (let idx = 0; idx < targetPages.length; idx++) {
                const pageNum = targetPages[idx];
                const pct = Math.round(((idx) / targetPages.length) * 100);
                if (progressBar) progressBar.style.width = `${pct}%`;
                if (progressText) progressText.textContent = `Converting page ${pageNum} (${idx + 1} of ${targetPages.length}) at ${this.dpi} DPI...`;

                const page = await this.pdfDoc.getPage(pageNum);
                const viewport = page.getViewport({ scale });

                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(viewport.width));
                canvas.height = Math.max(1, Math.round(viewport.height));
                const ctx = canvas.getContext('2d');

                // White paper backdrop maintains faithful appearance in both JPG and PNG
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);

                await page.render({
                    canvasContext: ctx,
                    viewport,
                    background: 'rgba(255,255,255,1)'
                }).promise;

                const dataUrl = this.format === 'png'
                    ? canvas.toDataURL('image/png')
                    : canvas.toDataURL('image/jpeg', this.quality);

                const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, this.quality));
                const outName = `${baseName}_page-${String(pageNum).padStart(String(this.totalPages).length, '0')}.${ext}`;

                this.convertedImages.push({
                    pageNum,
                    name: outName,
                    dataUrl,
                    blob,
                    width: canvas.width,
                    height: canvas.height,
                    sizeBytes: blob ? blob.size : Math.round(dataUrl.length * 0.75)
                });

                // Yield to keep UI smooth
                await new Promise(r => setTimeout(r, 0));
            }

            if (progressBar) progressBar.style.width = '100%';
            if (progressText) progressText.textContent = `Converted ${this.convertedImages.length} page(s) successfully!`;

            this._renderResults();
            if (window.showToast) {
                window.showToast(`Converted ${this.convertedImages.length} page(s) to ${this.format.toUpperCase()}`);
            }
        } catch (err) {
            console.error('PDF to Image conversion failed:', err);
            alert('Conversion failed: ' + err.message);
        } finally {
            this.isConverting = false;
            if (convertBtn) convertBtn.disabled = false;
            setTimeout(() => {
                if (progressWrap) progressWrap.style.display = 'none';
                if (progressBar) progressBar.style.width = '0%';
            }, 600);
        }
    }

    _renderResults() {
        const workspace = document.getElementById('p2iWorkspace');
        const resultsSection = document.getElementById('p2iResultsSection');
        const grid = document.getElementById('p2iResultsGrid');
        const summary = document.getElementById('p2iResultsSummary');

        if (workspace) workspace.style.display = 'none';
        if (resultsSection) resultsSection.style.display = 'block';
        if (summary) {
            summary.textContent = `${this.convertedImages.length} ${this.format.toUpperCase()} image(s) ready at ${this.dpi} DPI • Original aspect ratio preserved`;
        }

        const bottomText = document.getElementById('p2iBottomSourceText');
        if (bottomText) {
            bottomText.textContent = `Use all ${this.convertedImages.length} converted image(s) from "${this.filename}" directly — no re-upload needed.`;
        }

        if (!grid) return;
        grid.innerHTML = '';

        this.convertedImages.forEach((imgObj, idx) => {
            const card = document.createElement('div');
            card.className = 'p2i-result-card';
            card.innerHTML = `
                <div class="p2i-result-preview" title="Click to preview full image">
                    <img src="${imgObj.dataUrl}" alt="${imgObj.name}">
                    <span class="p2i-result-badge">${this.format.toUpperCase()}</span>
                </div>
                <div class="p2i-result-info">
                    <div class="p2i-result-name" title="${imgObj.name}">${imgObj.name}</div>
                    <div class="p2i-result-meta">${imgObj.width}×${imgObj.height} px • ${this._formatBytes(imgObj.sizeBytes)}</div>
                </div>
                <div class="p2i-result-actions">
                    <button type="button" class="btn-xs p2i-preview-btn"><i class="fa-solid fa-eye"></i> Preview</button>
                    <button type="button" class="p2i-dl-one-btn"><i class="fa-solid fa-download"></i> Download</button>
                </div>
            `;

            const openLb = () => {
                this.onOpenLightbox(
                    this.convertedImages.map(c => ({ src: c.dataUrl, title: c.name, meta: `${c.width}×${c.height} px • ${this._formatBytes(c.sizeBytes)}` })),
                    idx
                );
            };
            card.querySelector('.p2i-result-preview').addEventListener('click', openLb);
            card.querySelector('.p2i-preview-btn').addEventListener('click', openLb);
            card.querySelector('.p2i-dl-one-btn').addEventListener('click', () => {
                this._downloadBlobOrDataUrl(imgObj.blob, imgObj.dataUrl, imgObj.name);
            });

            grid.appendChild(card);
        });
    }

    async downloadAllAsZip() {
        if (!this.convertedImages || this.convertedImages.length === 0) return;

        const btn = document.getElementById('p2iDownloadZipBtn');
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Packaging ZIP...`;
        }

        try {
            const entries = [];
            for (const item of this.convertedImages) {
                const buf = item.blob ? new Uint8Array(await item.blob.arrayBuffer()) : ZipBuilder.dataUrlToUint8Array(item.dataUrl);
                entries.push({ name: item.name, data: buf });
            }
            const zipBlob = await ZipBuilder.createZipBlob(entries);
            const zipName = (this.filename || 'document.pdf').replace(/\.pdf$/i, '') + `-${this.format}-images.zip`;
            this._downloadBlobOrDataUrl(zipBlob, null, zipName);
            if (window.showToast) window.showToast(`Downloaded "${zipName}"`);
        } catch (err) {
            console.error('ZIP creation failed:', err);
            alert('Failed to build ZIP archive: ' + err.message);
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = `<i class="fa-solid fa-file-zipper"></i> Download All as ZIP`;
            }
        }
    }

    async sendToImageToPdf() {
        if (!this.convertedImages || this.convertedImages.length === 0) {
            if (window.showToast) window.showToast('Convert at least one PDF page first.');
            return;
        }
        await this.onGoToImageToPdf(this.convertedImages, this.filename);
    }

    _downloadBlobOrDataUrl(blob, dataUrl, filename) {
        const url = blob ? URL.createObjectURL(blob) : dataUrl;
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        if (blob) setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    _formatBytes(bytes) {
        if (!bytes) return '0 KB';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }
}

window.PDFToImageConverter = PDFToImageConverter;
