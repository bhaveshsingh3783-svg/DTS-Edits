/**
 * Client-Side Image to PDF Converter (iLovePDF-inspired UX, 100% Local & Private)
 *
 * Features:
 * - Multi-image upload & drag-and-drop (JPG, JPEG, PNG, WebP)
 * - Drag-and-drop card reordering + accessible move left/right controls
 * - Per-image rotation (90° CW/CCW), full-size preview lightbox, and removal
 * - Orientation selection (Portrait / Landscape)
 * - Page size selection (Fit / Original image size, A4, US Letter)
 * - Margins selection (No margin, Small 20pt, Big 40pt, Custom)
 * - High-quality PDF generation via PDF-Lib (lossless direct JPEG/PNG stream embedding when unrotated)
 * - Download PDF OR open the newly generated PDF directly inside the DTS PDF Editor!
 */
class ImageToPdfConverter {
    constructor(options = {}) {
        this.onOpenInEditor = options.onOpenInEditor || (() => {});
        this.onOpenLightbox = options.onOpenLightbox || (() => {});

        this.images = []; // [{ id, name, mime, bytes, dataUrl, width, height, rotation, sizeBytes }]
        this.orientation = 'portrait'; // 'portrait' | 'landscape'
        this.pageSize = 'A4'; // 'fit' | 'A4' | 'letter'
        this.marginPt = 20; // 0 | 20 | 40 | custom
        this.sortAsc = true;
        this.generatedPdfBytes = null;
        this.generatedFilename = 'images-combined.pdf';
        this._dragSrcIdx = null;
        this.isConverting = false;

        this._bindEvents();
    }

    _bindEvents() {
        const dropArea = document.getElementById('i2pDropArea');
        const fileInput = document.getElementById('i2pFileInput');
        const addMoreBtn = document.getElementById('i2pAddMoreBtn');
        const gridArea = document.getElementById('i2pGridWrap');

        const wireDropTarget = (el) => {
            if (!el) return;
            el.addEventListener('dragover', (e) => {
                // Only highlight if dropping external files (not internal card drag)
                if (this._dragSrcIdx === null) {
                    e.preventDefault();
                    el.classList.add('drag-over');
                }
            });
            el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
            el.addEventListener('drop', async (e) => {
                if (this._dragSrcIdx !== null) return;
                e.preventDefault();
                el.classList.remove('drag-over');
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                    await this.addFiles(e.dataTransfer.files);
                }
            });
        };

        if (dropArea && fileInput) {
            dropArea.addEventListener('click', () => fileInput.click());
            wireDropTarget(dropArea);
            fileInput.addEventListener('change', async (e) => {
                if (e.target.files && e.target.files.length > 0) {
                    await this.addFiles(e.target.files);
                    fileInput.value = '';
                }
            });
        }
        wireDropTarget(gridArea);

        if (addMoreBtn && fileInput) {
            addMoreBtn.addEventListener('click', () => fileInput.click());
        }

        const sortBtn = document.getElementById('i2pSortNameBtn');
        if (sortBtn) {
            sortBtn.addEventListener('click', () => {
                this.images.sort((a, b) => this.sortAsc
                    ? a.name.localeCompare(b.name)
                    : b.name.localeCompare(a.name)
                );
                this.sortAsc = !this.sortAsc;
                this._renderGrid();
            });
        }

        const clearBtn = document.getElementById('i2pClearAllBtn');
        if (clearBtn) {
            clearBtn.addEventListener('click', () => {
                if (this.images.length === 0) return;
                this.images = [];
                this.generatedPdfBytes = null;
                this._updateWorkspaceVisibility();
                this._renderGrid();
            });
        }

        // Orientation cards
        document.querySelectorAll('.i2p-orient-card').forEach(card => {
            card.addEventListener('click', () => {
                document.querySelectorAll('.i2p-orient-card').forEach(c => c.classList.remove('active'));
                card.classList.add('active');
                this.orientation = card.getAttribute('data-orient');
            });
        });

        // Page size select
        const pageSizeSel = document.getElementById('i2pPageSizeSelect');
        if (pageSizeSel) {
            pageSizeSel.addEventListener('change', (e) => {
                this.pageSize = e.target.value;
                const orientWrap = document.getElementById('i2pOrientSection');
                if (orientWrap) {
                    orientWrap.classList.toggle('is-dimmed', this.pageSize === 'fit');
                }
            });
        }

        // Margin cards + custom slider
        const customMarginSlider = document.getElementById('i2pCustomMarginSlider');
        const customMarginVal = document.getElementById('i2pCustomMarginVal');
        document.querySelectorAll('.i2p-margin-card').forEach(card => {
            card.addEventListener('click', () => {
                document.querySelectorAll('.i2p-margin-card').forEach(c => c.classList.remove('active'));
                card.classList.add('active');
                this.marginPt = parseInt(card.getAttribute('data-margin'), 10) || 0;
                if (customMarginSlider) customMarginSlider.value = String(this.marginPt);
                if (customMarginVal) customMarginVal.textContent = `${this.marginPt} pt`;
            });
        });
        if (customMarginSlider) {
            customMarginSlider.addEventListener('input', (e) => {
                this.marginPt = parseInt(e.target.value, 10) || 0;
                if (customMarginVal) customMarginVal.textContent = `${this.marginPt} pt`;
                document.querySelectorAll('.i2p-margin-card').forEach(c => {
                    c.classList.toggle('active', parseInt(c.getAttribute('data-margin'), 10) === this.marginPt);
                });
            });
        }

        // Convert to PDF CTA
        const convertBtn = document.getElementById('i2pConvertBtn');
        if (convertBtn) {
            convertBtn.addEventListener('click', () => this.convert());
        }

        // Output Actions
        const downloadBtn = document.getElementById('i2pDownloadPdfBtn');
        if (downloadBtn) {
            downloadBtn.addEventListener('click', () => {
                if (this.generatedPdfBytes) {
                    PDFEmbedder.downloadPdf(this.generatedPdfBytes, this.generatedFilename);
                }
            });
        }

        const openEditorBtn = document.getElementById('i2pOpenInEditorBtn');
        if (openEditorBtn) {
            openEditorBtn.addEventListener('click', () => {
                if (this.generatedPdfBytes) {
                    this.onOpenInEditor(this.generatedPdfBytes, this.generatedFilename);
                }
            });
        }

        const backEditListBtn = document.getElementById('i2pBackToListBtn');
        if (backEditListBtn) {
            backEditListBtn.addEventListener('click', () => {
                document.getElementById('i2pResultSection').style.display = 'none';
                document.getElementById('i2pWorkspace').style.display = 'grid';
            });
        }
    }

    async addFiles(fileList) {
        const files = Array.from(fileList);
        let added = 0;
        let skipped = 0;

        for (const file of files) {
            const isValid = /\.(jpe?g|png|webp)$/i.test(file.name) ||
                            /^image\/(jpeg|png|webp)$/i.test(file.type);
            if (!isValid) {
                skipped++;
                continue;
            }
            try {
                const entry = await this._readImageFile(file);
                this.images.push(entry);
                added++;
            } catch (err) {
                console.warn(`Failed to read image "${file.name}":`, err);
                skipped++;
            }
        }

        if (skipped > 0 && window.showToast) {
            window.showToast(`Added ${added} image(s). Skipped ${skipped} unsupported or unreadable file(s).`);
        } else if (added > 0 && window.showToast) {
            window.showToast(`Added ${added} image(s)`);
        }

        this._updateWorkspaceVisibility();
        this._renderGrid();
    }

    async loadFromConvertedImages(convertedList, sourcePdfName = 'document.pdf') {
        this.images = [];
        this.generatedPdfBytes = null;
        this.generatedFilename = (sourcePdfName || 'document.pdf').replace(/\.pdf$/i, '') + '-from-images.pdf';

        for (const item of (convertedList || [])) {
            const bytes = item.blob
                ? new Uint8Array(await item.blob.arrayBuffer())
                : ZipBuilder.dataUrlToUint8Array(item.dataUrl);
            const isPng = (item.blob && item.blob.type === 'image/png') || /\.png$/i.test(item.name || '');
            this.images.push({
                id: 'i2p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
                name: item.name || `page-${this.images.length + 1}.jpg`,
                mime: isPng ? 'image/png' : 'image/jpeg',
                bytes,
                dataUrl: item.dataUrl,
                width: item.width || 1240,
                height: item.height || 1754,
                rotation: 0,
                sizeBytes: bytes.byteLength
            });
        }

        this._updateWorkspaceVisibility();
        this._renderGrid();
        if (window.showToast) {
            window.showToast(`Loaded ${this.images.length} converted image(s) from "${sourcePdfName}" into Images to PDF.`);
        }
    }

    _readImageFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = async (e) => {
                const dataUrl = e.target.result;
                const img = new Image();
                img.onload = async () => {
                    const bytes = new Uint8Array(await file.arrayBuffer());
                    resolve({
                        id: 'i2p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
                        name: file.name,
                        mime: file.type || (file.name.toLowerCase().endsWith('.png') ? 'image/png' : (file.name.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg')),
                        bytes,
                        dataUrl,
                        width: img.naturalWidth,
                        height: img.naturalHeight,
                        rotation: 0,
                        sizeBytes: file.size
                    });
                };
                img.onerror = () => reject(new Error('Image decode failed'));
                img.src = dataUrl;
            };
            reader.onerror = () => reject(new Error('File read failed'));
            reader.readAsDataURL(file);
        });
    }

    _updateWorkspaceVisibility() {
        const emptyState = document.getElementById('i2pEmptyState');
        const workspace = document.getElementById('i2pWorkspace');
        const resultSec = document.getElementById('i2pResultSection');
        if (resultSec) resultSec.style.display = 'none';

        if (this.images.length === 0) {
            if (emptyState) emptyState.style.display = 'block';
            if (workspace) workspace.style.display = 'none';
        } else {
            if (emptyState) emptyState.style.display = 'none';
            if (workspace) workspace.style.display = 'grid';
        }
    }

    _renderGrid() {
        const grid = document.getElementById('i2pImageGrid');
        const countEl = document.getElementById('i2pCountBadge');
        if (countEl) countEl.textContent = `${this.images.length} image${this.images.length === 1 ? '' : 's'}`;
        if (!grid) return;
        grid.innerHTML = '';

        this.images.forEach((item, idx) => {
            const card = document.createElement('div');
            card.className = 'i2p-card';
            card.draggable = true;
            card.setAttribute('data-idx', String(idx));

            const isRotatedSwap = item.rotation % 180 !== 0;
            const effW = isRotatedSwap ? item.height : item.width;
            const effH = isRotatedSwap ? item.width : item.height;

            card.innerHTML = `
                <div class="i2p-card-top">
                    <span class="i2p-order-badge">${idx + 1}</span>
                    <div class="i2p-card-quick">
                        <button type="button" class="i2p-icon-btn i2p-rot-left" title="Rotate 90° left"><i class="fa-solid fa-rotate-left"></i></button>
                        <button type="button" class="i2p-icon-btn i2p-rot-right" title="Rotate 90° right"><i class="fa-solid fa-rotate-right"></i></button>
                        <button type="button" class="i2p-icon-btn i2p-preview-btn" title="Preview image"><i class="fa-solid fa-magnifying-glass-plus"></i></button>
                        <button type="button" class="i2p-icon-btn danger i2p-remove-btn" title="Remove image"><i class="fa-solid fa-trash"></i></button>
                    </div>
                </div>
                <div class="i2p-card-thumb">
                    <img src="${item.dataUrl}" alt="${item.name}" style="transform: rotate(${item.rotation}deg);" draggable="false">
                </div>
                <div class="i2p-card-footer">
                    <div class="i2p-card-name" title="${item.name}">${item.name}</div>
                    <div class="i2p-card-meta">
                        <span>${effW}×${effH}px</span>
                        <div class="i2p-move-btns">
                            <button type="button" class="btn-xs i2p-move-prev" ${idx === 0 ? 'disabled' : ''} title="Move earlier"><i class="fa-solid fa-arrow-left"></i></button>
                            <button type="button" class="btn-xs i2p-move-next" ${idx === this.images.length - 1 ? 'disabled' : ''} title="Move later"><i class="fa-solid fa-arrow-right"></i></button>
                        </div>
                    </div>
                </div>
            `;

            // Card Controls
            card.querySelector('.i2p-rot-left').addEventListener('click', (e) => {
                e.stopPropagation();
                item.rotation = (item.rotation + 270) % 360;
                this._renderGrid();
            });
            card.querySelector('.i2p-rot-right').addEventListener('click', (e) => {
                e.stopPropagation();
                item.rotation = (item.rotation + 90) % 360;
                this._renderGrid();
            });
            card.querySelector('.i2p-remove-btn').addEventListener('click', (e) => {
                e.stopPropagation();
                this.images.splice(idx, 1);
                this._updateWorkspaceVisibility();
                this._renderGrid();
            });
            const openLb = async () => {
                const previews = await Promise.all(this.images.map(async im => ({
                    src: im.rotation ? await this._getRotatedPreviewUrl(im) : im.dataUrl,
                    title: im.name,
                    meta: `${im.width}×${im.height}px • Rotation ${im.rotation}°`
                })));
                this.onOpenLightbox(previews, idx);
            };
            card.querySelector('.i2p-preview-btn').addEventListener('click', (e) => { e.stopPropagation(); openLb(); });
            card.querySelector('.i2p-card-thumb').addEventListener('click', openLb);

            card.querySelector('.i2p-move-prev').addEventListener('click', (e) => {
                e.stopPropagation();
                if (idx > 0) {
                    const [moved] = this.images.splice(idx, 1);
                    this.images.splice(idx - 1, 0, moved);
                    this._renderGrid();
                }
            });
            card.querySelector('.i2p-move-next').addEventListener('click', (e) => {
                e.stopPropagation();
                if (idx < this.images.length - 1) {
                    const [moved] = this.images.splice(idx, 1);
                    this.images.splice(idx + 1, 0, moved);
                    this._renderGrid();
                }
            });

            // HTML5 Drag & Drop Reorder
            card.addEventListener('dragstart', (e) => {
                this._dragSrcIdx = idx;
                card.classList.add('dragging');
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(idx));
            });
            card.addEventListener('dragend', () => {
                this._dragSrcIdx = null;
                card.classList.remove('dragging');
                grid.querySelectorAll('.i2p-card').forEach(c => c.classList.remove('drop-target'));
            });
            card.addEventListener('dragover', (e) => {
                if (this._dragSrcIdx === null || this._dragSrcIdx === idx) return;
                e.preventDefault();
                card.classList.add('drop-target');
            });
            card.addEventListener('dragleave', () => card.classList.remove('drop-target'));
            card.addEventListener('drop', (e) => {
                if (this._dragSrcIdx === null || this._dragSrcIdx === idx) return;
                e.preventDefault();
                e.stopPropagation();
                const fromIdx = this._dragSrcIdx;
                this._dragSrcIdx = null;
                const [moved] = this.images.splice(fromIdx, 1);
                this.images.splice(idx, 0, moved);
                this._renderGrid();
            });

            grid.appendChild(card);
        });
    }

    async _getRotatedPreviewUrl(item) {
        if (!item.rotation) return item.dataUrl;
        const { canvas } = await this._renderRotatedCanvas(item);
        return canvas.toDataURL('image/png');
    }

    _renderRotatedCanvas(item) {
        return new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
                const rot = ((item.rotation % 360) + 360) % 360;
                const swap = rot === 90 || rot === 270;
                const canvas = document.createElement('canvas');
                canvas.width = swap ? img.naturalHeight : img.naturalWidth;
                canvas.height = swap ? img.naturalWidth : img.naturalHeight;
                const ctx = canvas.getContext('2d');
                ctx.translate(canvas.width / 2, canvas.height / 2);
                ctx.rotate((rot * Math.PI) / 180);
                ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
                resolve({ canvas, width: canvas.width, height: canvas.height });
            };
            img.src = item.dataUrl;
        });
    }

    async convert() {
        if (this.images.length === 0 || this.isConverting) return;
        if (!window.PDFLib) {
            alert('PDFLib library not loaded.');
            return;
        }

        this.isConverting = true;
        const convertBtn = document.getElementById('i2pConvertBtn');
        const progressWrap = document.getElementById('i2pProgressWrap');
        const progressBar = document.getElementById('i2pProgressBar');
        const progressText = document.getElementById('i2pProgressText');

        if (convertBtn) convertBtn.disabled = true;
        if (progressWrap) progressWrap.style.display = 'block';

        try {
            const { PDFDocument } = window.PDFLib;
            const pdfDoc = await PDFDocument.create();

            for (let i = 0; i < this.images.length; i++) {
                const item = this.images[i];
                const pct = Math.round((i / this.images.length) * 100);
                if (progressBar) progressBar.style.width = `${pct}%`;
                if (progressText) progressText.textContent = `Embedding image ${i + 1} of ${this.images.length} (${item.name})...`;

                let embeddedImage;
                const isJpg = /jpe?g$/i.test(item.mime) || /\.(jpe?g)$/i.test(item.name);
                const isPng = /png$/i.test(item.mime) || /\.png$/i.test(item.name);
                const rot = ((item.rotation % 360) + 360) % 360;

                if (rot === 0 && isJpg) {
                    embeddedImage = await pdfDoc.embedJpg(item.bytes);
                } else if (rot === 0 && isPng) {
                    embeddedImage = await pdfDoc.embedPng(item.bytes);
                } else {
                    // Bake rotation or convert WebP cleanly at native pixel resolution
                    const { canvas } = await this._renderRotatedCanvas(item);
                    if (isJpg) {
                        const jpgUrl = canvas.toDataURL('image/jpeg', 0.96);
                        embeddedImage = await pdfDoc.embedJpg(jpgUrl);
                    } else {
                        const pngUrl = canvas.toDataURL('image/png');
                        embeddedImage = await pdfDoc.embedPng(pngUrl);
                    }
                }

                const imgW = embeddedImage.width;
                const imgH = embeddedImage.height;
                const margin = this.marginPt || 0;

                let pageW, pageH;
                if (this.pageSize === 'fit') {
                    // Use exact image proportions in PDF points (cap oversized images cleanly to <= 1440pt max dim while keeping native pixel density inside XObject)
                    const maxPageDim = 1440;
                    const fitRatio = Math.min(1, maxPageDim / Math.max(imgW, imgH));
                    pageW = (imgW * fitRatio) + (margin * 2);
                    pageH = (imgH * fitRatio) + (margin * 2);
                } else {
                    let baseW = 595.28, baseH = 841.89; // A4
                    if (this.pageSize === 'letter') {
                        baseW = 612;
                        baseH = 792;
                    }
                    if (this.orientation === 'landscape') {
                        pageW = baseH;
                        pageH = baseW;
                    } else {
                        pageW = baseW;
                        pageH = baseH;
                    }
                }

                const page = pdfDoc.addPage([pageW, pageH]);
                const availW = Math.max(10, pageW - margin * 2);
                const availH = Math.max(10, pageH - margin * 2);
                const drawScale = Math.min(availW / imgW, availH / imgH);
                const drawW = imgW * drawScale;
                const drawH = imgH * drawScale;
                const drawX = margin + (availW - drawW) / 2;
                const drawY = margin + (availH - drawH) / 2;

                page.drawImage(embeddedImage, {
                    x: drawX,
                    y: drawY,
                    width: drawW,
                    height: drawH
                });

                await new Promise(r => setTimeout(r, 0));
            }

            if (progressBar) progressBar.style.width = '100%';
            if (progressText) progressText.textContent = 'Finalizing PDF document...';

            this.generatedPdfBytes = await pdfDoc.save();
            const firstBase = (this.images[0].name || 'images').replace(/\.[^.]+$/, '');
            this.generatedFilename = this.images.length === 1
                ? `${firstBase}.pdf`
                : `${firstBase}-combined.pdf`;

            const workspace = document.getElementById('i2pWorkspace');
            const resultSec = document.getElementById('i2pResultSection');
            const summaryEl = document.getElementById('i2pResultSummary');

            if (workspace) workspace.style.display = 'none';
            if (resultSec) resultSec.style.display = 'block';
            if (summaryEl) {
                summaryEl.textContent = `${this.generatedFilename} • ${this.images.length} page(s) • ${this._formatBytes(this.generatedPdfBytes.byteLength)}`;
            }

            if (window.showToast) window.showToast(`Created PDF with ${this.images.length} page(s)!`);
        } catch (err) {
            console.error('Image to PDF conversion failed:', err);
            alert('Failed to create PDF: ' + err.message);
        } finally {
            this.isConverting = false;
            if (convertBtn) convertBtn.disabled = false;
            setTimeout(() => {
                if (progressWrap) progressWrap.style.display = 'none';
                if (progressBar) progressBar.style.width = '0%';
            }, 600);
        }
    }

    _formatBytes(bytes) {
        if (!bytes) return '0 KB';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }
}

window.ImageToPdfConverter = ImageToPdfConverter;
