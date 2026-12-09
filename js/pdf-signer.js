/**
 * Interactive PDF Signer & Field Stamping Controller
 * Supports: Signatures, Initials, Images, Date Stamps, Symbols, and Whiteouts.
 * Key features:
 * - Normalized coordinates for pixel-exact positioning across all zoom levels & page sizes
 * - Independent per-page signature instances (moving/resizing/rotating/deleting one never affects others)
 * - Apply to current page, all pages, or selected pages + Remove from current / all pages
 * - Smooth drag & drop, 8-point resize, 90° step rotation + free-angle rotation handle
 * - Pointer-event support for desktop, tablet, and touch devices
 * - Full Undo/Redo snapshot integration via HistoryManager
 */
class PDFSigner {
    constructor(viewer, options = {}) {
        this.viewer = viewer;
        this.historyManager = options.historyManager || null;
        this.onSelectionChange = options.onSelectionChange || (() => {});
        this.onItemsChange = options.onItemsChange || (() => {});
        this.onOpenApplyPagesModal = options.onOpenApplyPagesModal || (() => {});

        this.activeItem = null;
        this.lastSignature = null; // { type: 'signature'|'initials', dataUrl, aspectRatio }
        this.lastTemplate = null; // { type: 'template', dataUrl, opacity, layerMode, aspectRatio }
        this.placedItems = [];
        this.selectedElement = null;
        this.ghostElement = null;
        this.isPlacingMode = false;
        this.isWhiteoutMode = false;
        this.whiteoutDragStart = null;
        this.whiteoutBoxEl = null;
        this._rafDrag = null;
        this._rafResize = null;
        this._rafRotate = null;
        this._rafWhiteout = null;

        this.preferredDimensions = this._loadPreferredDimensions();

        this._initGhost();
        this._initEvents();
    }

    setHistoryManager(hm) {
        this.historyManager = hm;
    }

    _recordHistory(label) {
        if (this.historyManager && !this.historyManager.isRestoring) {
            this.historyManager.record(label);
        }
        this.onItemsChange(this.placedItems);
    }

    _loadPreferredDimensions() {
        const defaults = {
            signature: { width: 180, height: 70 },
            initials: { width: 90, height: 55 },
            template: { width: 460, height: 640 },
            image: { width: 220, height: 110 },
            whiteout: { width: 160, height: 40 },
            date: { width: 140, height: 35 },
            symbol: { width: 32, height: 32 }
        };
        try {
            const raw = sessionStorage.getItem('dts_preferred_dimensions') || localStorage.getItem('dts_preferred_dimensions');
            if (raw) {
                return Object.assign({}, defaults, JSON.parse(raw));
            }
        } catch (e) {
            console.error('Failed to load preferred dimensions:', e);
        }
        return defaults;
    }

    _savePreferredDimensions(type, width, height) {
        width = Math.round(width);
        height = Math.round(height);
        this.preferredDimensions[type] = { width, height };
        try {
            const jsonStr = JSON.stringify(this.preferredDimensions);
            sessionStorage.setItem('dts_preferred_dimensions', jsonStr);
            localStorage.setItem('dts_preferred_dimensions', jsonStr);
        } catch (e) {
            console.error('Failed to save preferred dimensions:', e);
        }
    }

    _measureImageAspect(dataUrl) {
        return new Promise((resolve) => {
            if (!dataUrl) return resolve(null);
            const img = new Image();
            img.onload = () => {
                if (img.naturalWidth && img.naturalHeight) {
                    resolve(img.naturalWidth / img.naturalHeight);
                } else {
                    resolve(null);
                }
            };
            img.onerror = () => resolve(null);
            img.src = dataUrl;
        });
    }

    _initGhost() {
        this.ghostElement = document.createElement('div');
        this.ghostElement.className = 'signature-ghost';
        this.ghostElement.style.display = 'none';
        this.ghostElement.innerHTML = `<img src="" style="width: 100%; height: 100%; object-fit: contain; opacity: 0.65;">`;
        document.body.appendChild(this.ghostElement);
    }

    setSignature(dataUrl, type = 'signature') {
        this.lastSignature = { type, dataUrl, aspectRatio: null };
        this._measureImageAspect(dataUrl).then(ar => {
            if (ar && this.lastSignature && this.lastSignature.dataUrl === dataUrl) {
                this.lastSignature.aspectRatio = ar;
            }
        });
        this.setItem({ type, dataUrl });
    }

    setBehindTemplate(dataUrl, options = {}) {
        const opacity = typeof options.opacity === 'number' ? options.opacity : 1;
        const layerMode = options.layerMode || 'scanned-low-opacity';
        this.lastTemplate = { type: 'template', dataUrl, opacity, layerMode, aspectRatio: null };
        this._measureImageAspect(dataUrl).then(ar => {
            if (ar && this.lastTemplate && this.lastTemplate.dataUrl === dataUrl) {
                this.lastTemplate.aspectRatio = ar;
            }
        });
        this.setItem({ type: 'template', dataUrl, opacity, layerMode });
    }

    setItem(item) {
        this.cancelWhiteout();
        this.activeItem = item;
        this.isPlacingMode = true;

        const type = item.type || 'signature';
        const pref = this.preferredDimensions[type] || this.preferredDimensions['signature'];
        let w = pref ? pref.width : 180;
        let h = pref ? pref.height : 70;

        const img = this.ghostElement.querySelector('img');
        if (item.dataUrl) {
            img.src = item.dataUrl;
            img.style.display = 'block';
            this.ghostElement.style.padding = '4px';

            const tempImg = new Image();
            tempImg.onload = () => {
                if (tempImg.width && tempImg.height) {
                    item.aspectRatio = tempImg.width / tempImg.height;
                    const curPref = this.preferredDimensions[type] || this.preferredDimensions['signature'];
                    const targetW = curPref ? curPref.width : 180;
                    const targetH = Math.round(targetW / item.aspectRatio);
                    this.ghostElement.style.width = `${targetW}px`;
                    this.ghostElement.style.height = `${targetH}px`;
                }
            };
            tempImg.src = item.dataUrl;
        } else if (item.type === 'symbol') {
            img.src = this._symbolToDataUrl(item.content);
            img.style.display = 'block';
            w = 32;
            h = 32;
        } else if (item.type === 'date') {
            img.src = this._textToDataUrl(item.content);
            img.style.display = 'block';
            w = 140;
            h = 35;
        }

        this.ghostElement.style.width = `${w}px`;
        this.ghostElement.style.height = `${h}px`;

        document.body.classList.add('placing-signature');
        if (window.showToast) {
            const label = item.type === 'template' ? 'header (sinks behind text)' : item.type;
            window.showToast(`Click anywhere on a PDF page to place ${label}`);
        }
    }

    startWhiteoutMode() {
        this.cancelPlacing();
        this.isWhiteoutMode = true;
        document.body.classList.add('drawing-whiteout');
        if (window.showToast) {
            window.showToast('Click and drag on any page to whiteout an area, or click to place a box');
        }
    }

    cancelWhiteout() {
        this.isWhiteoutMode = false;
        this.whiteoutDragStart = null;
        if (this.whiteoutBoxEl && this.whiteoutBoxEl.parentElement) {
            this.whiteoutBoxEl.parentElement.removeChild(this.whiteoutBoxEl);
            this.whiteoutBoxEl = null;
        }
        document.body.classList.remove('drawing-whiteout');
    }

    cancelPlacing() {
        this.isPlacingMode = false;
        if (this.ghostElement) this.ghostElement.style.display = 'none';
        document.body.classList.remove('placing-signature');
        this.cancelWhiteout();
    }

    _initEvents() {
        window.addEventListener('pointermove', (e) => {
            if (this.isWhiteoutMode && this.whiteoutDragStart) {
                if (this._rafWhiteout) return;
                this._rafWhiteout = requestAnimationFrame(() => {
                    this._rafWhiteout = null;
                    if (!this.whiteoutDragStart) return;
                    const { pageWrap, rect, startX, startY } = this.whiteoutDragStart;
                    const pageSize = this.viewer.getPageLogicalSize(this.whiteoutDragStart.pageNum);
                    const curX = Math.max(0, Math.min(pageSize.width, e.clientX - rect.left));
                    const curY = Math.max(0, Math.min(pageSize.height, e.clientY - rect.top));

                    const x = Math.min(startX, curX);
                    const y = Math.min(startY, curY);
                    const w = Math.abs(curX - startX);
                    const h = Math.abs(curY - startY);

                    if (this.whiteoutBoxEl) {
                        this.whiteoutBoxEl.style.left = `${x}px`;
                        this.whiteoutBoxEl.style.top = `${y}px`;
                        this.whiteoutBoxEl.style.width = `${w}px`;
                        this.whiteoutBoxEl.style.height = `${h}px`;
                    }
                });
                return;
            }

            if (!this.isPlacingMode || !this.activeItem) {
                if (this.ghostElement) this.ghostElement.style.display = 'none';
                return;
            }

            const pageWrap = e.target.closest ? e.target.closest('.page-wrap') : null;
            if (pageWrap) {
                this.ghostElement.style.display = 'block';
                const curW = parseFloat(this.ghostElement.style.width) || 150;
                const curH = parseFloat(this.ghostElement.style.height) || 60;
                this.ghostElement.style.left = `${e.clientX - (curW / 2)}px`;
                this.ghostElement.style.top = `${e.clientY - (curH / 2)}px`;
            } else {
                this.ghostElement.style.display = 'none';
            }
        });

        window.addEventListener('keydown', (e) => {
            const activeTag = document.activeElement ? document.activeElement.tagName : '';
            const isEditable = document.activeElement && (
                activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT' || document.activeElement.isContentEditable
            );

            if (e.key === 'Escape') {
                this.cancelPlacing();
                this.cancelWhiteout();
                this.deselectAll();
            }

            if ((e.key === 'Delete' || e.key === 'Backspace') && this.selectedElement && !isEditable) {
                e.preventDefault();
                this._removeItem(this.selectedElement);
            }

            if (this.selectedElement && !isEditable && (
                e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight'
            )) {
                const selectedItem = this.getSelectedItem();
                if (selectedItem) {
                    e.preventDefault();
                    const step = e.shiftKey ? 20 : 6;
                    const deltas = {
                        ArrowUp: [0, -step],
                        ArrowDown: [0, step],
                        ArrowLeft: [-step, 0],
                        ArrowRight: [step, 0]
                    };
                    const [dx, dy] = deltas[e.key];
                    this.nudgeItem(selectedItem, dx, dy);
                }
            }
        });

        window.addEventListener('pointerdown', (e) => {
            if (this.isWhiteoutMode) {
                const pageWrap = e.target.closest ? e.target.closest('.page-wrap') : null;
                if (pageWrap && !e.target.closest('.ui-wrapper')) {
                    e.preventDefault();
                    const rect = pageWrap.getBoundingClientRect();
                    const startX = e.clientX - rect.left;
                    const startY = e.clientY - rect.top;

                    this.whiteoutDragStart = {
                        pageWrap,
                        pageNum: parseInt(pageWrap.getAttribute('data-page-num'), 10) || 1,
                        rect,
                        startX,
                        startY
                    };

                    if (!this.whiteoutBoxEl) {
                        this.whiteoutBoxEl = document.createElement('div');
                        this.whiteoutBoxEl.className = 'whiteout-drag-preview';
                    }
                    this.whiteoutBoxEl.style.left = `${startX}px`;
                    this.whiteoutBoxEl.style.top = `${startY}px`;
                    this.whiteoutBoxEl.style.width = '0px';
                    this.whiteoutBoxEl.style.height = '0px';
                    this.whiteoutBoxEl.style.display = 'block';
                    pageWrap.appendChild(this.whiteoutBoxEl);
                    return;
                }
            }

            if (
                !e.target.closest('.ui-wrapper') &&
                !e.target.closest('.signature-action-bar') &&
                !e.target.closest('.repeat-dropdown-menu') &&
                !e.target.closest('#signaturePageActionsBar') &&
                !e.target.closest('#applySignaturePagesModal')
            ) {
                this.deselectAll();
            }
        });

        window.addEventListener('pointerup', (e) => {
            if (this.isWhiteoutMode && this.whiteoutDragStart) {
                const { pageWrap, pageNum, rect, startX, startY } = this.whiteoutDragStart;
                const pageSize = this.viewer.getPageLogicalSize(pageNum);
                const curX = Math.max(0, Math.min(pageSize.width, e.clientX - rect.left));
                const curY = Math.max(0, Math.min(pageSize.height, e.clientY - rect.top));

                let x = Math.min(startX, curX);
                let y = Math.min(startY, curY);
                let w = Math.abs(curX - startX);
                let h = Math.abs(curY - startY);

                if (this.whiteoutBoxEl && this.whiteoutBoxEl.parentElement) {
                    this.whiteoutBoxEl.parentElement.removeChild(this.whiteoutBoxEl);
                    this.whiteoutBoxEl = null;
                }
                this.whiteoutDragStart = null;

                if (w < 12 || h < 12) {
                    const pref = this.preferredDimensions['whiteout'] || { width: 160, height: 40 };
                    w = pref.width;
                    h = pref.height;
                    x = Math.max(0, Math.min(pageSize.width - w, startX - (w / 2)));
                    y = Math.max(0, Math.min(pageSize.height - h, startY - (h / 2)));
                }

                this.addItemToPage({
                    pageWrap,
                    pageNum,
                    x: Math.round(x),
                    y: Math.round(y),
                    width: Math.round(w),
                    height: Math.round(h),
                    rotation: 0,
                    dataUrl: null,
                    type: 'whiteout'
                });

                this.cancelWhiteout();
            }
        });
    }

    handlePageClick(pageWrap, e) {
        if (this.isWhiteoutMode) return;
        if (!this.isPlacingMode || !this.activeItem) return;

        const rect = pageWrap.getBoundingClientRect();
        const pageNum = parseInt(pageWrap.getAttribute('data-page-num'), 10) || 1;
        const pageSize = this.viewer.getPageLogicalSize(pageNum);

        const clickX = e.clientX - rect.left;
        const clickY = e.clientY - rect.top;

        const type = this.activeItem.type || 'signature';
        const pref = this.preferredDimensions[type] || this.preferredDimensions['signature'];

        let width = pref ? pref.width : 180;
        let height = pref ? pref.height : 70;

        if (this.activeItem.aspectRatio) {
            height = Math.round(width / this.activeItem.aspectRatio);
        } else if (type === 'symbol') {
            width = 32;
            height = 32;
        } else if (type === 'date') {
            width = pref ? pref.width : 140;
            height = pref ? pref.height : 35;
        } else if (type === 'whiteout') {
            width = pref ? pref.width : 160;
            height = pref ? pref.height : 40;
        }

        const isTemplateType = type === 'template';
        const maxRatio = isTemplateType ? 0.96 : 0.9;
        const fitScale = Math.min(1, (pageSize.width * maxRatio) / Math.max(1, width), (pageSize.height * maxRatio) / Math.max(1, height));
        width = Math.round(width * fitScale);
        height = Math.round(height * fitScale);

        const posX = Math.max(0, Math.min(pageSize.width - width, clickX - (width / 2)));
        const posY = Math.max(0, Math.min(pageSize.height - height, clickY - (height / 2)));

        let dataUrl = this.activeItem.dataUrl;
        if (this.activeItem.type === 'symbol') {
            dataUrl = this._symbolToDataUrl(this.activeItem.content);
        } else if (this.activeItem.type === 'date') {
            dataUrl = this._textToDataUrl(this.activeItem.content);
        }

        const sigGroupId = (type === 'signature' || type === 'initials')
            ? ('siggrp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6))
            : null;

        this.addItemToPage({
            pageWrap,
            pageNum,
            x: posX,
            y: posY,
            width,
            height,
            rotation: 0,
            dataUrl,
            type,
            opacity: typeof this.activeItem.opacity === 'number' ? this.activeItem.opacity : 1,
            layerMode: this.activeItem.layerMode || (isTemplateType ? 'scanned-low-opacity' : 'behind'),
            sigGroupId
        });

        this.cancelPlacing();
    }

    _getDragBounds(itemObj, pageSize) {
        if (itemObj.type === 'template') {
            // Templates/letterheads need vertical & horizontal bleed freedom to align top header/footer margins
            return {
                minX: -Math.round(itemObj.width * 0.75),
                minY: -Math.round(itemObj.height * 0.75),
                maxX: Math.round(pageSize.width - itemObj.width * 0.25),
                maxY: Math.round(pageSize.height - itemObj.height * 0.25)
            };
        }
        return {
            minX: 0,
            minY: 0,
            maxX: Math.max(0, pageSize.width - itemObj.width),
            maxY: Math.max(0, pageSize.height - itemObj.height)
        };
    }

    nudgeItem(itemObj, dx, dy, recordHistory = true) {
        if (!itemObj || !itemObj.element) return false;
        const pageSize = this.viewer.getPageLogicalSize(itemObj.pageNum);
        const bounds = this._getDragBounds(itemObj, pageSize);
        const newLeft = Math.max(bounds.minX, Math.min(bounds.maxX, itemObj.x + dx));
        const newTop = Math.max(bounds.minY, Math.min(bounds.maxY, itemObj.y + dy));
        if (Math.abs(newLeft - itemObj.x) < 0.1 && Math.abs(newTop - itemObj.y) < 0.1) return false;

        itemObj.x = newLeft;
        itemObj.y = newTop;
        itemObj.element.style.left = `${newLeft}px`;
        itemObj.element.style.top = `${newTop}px`;
        this._updateNormalized(itemObj);
        this._syncBehindVisual(itemObj);
        if (recordHistory) {
            this._recordHistory(`Move ${itemObj.type} on page ${itemObj.pageNum}`);
        }
        return true;
    }

    _syncBehindVisual(itemObj) {
        if (!itemObj || itemObj.type !== 'template' || !itemObj.pageWrap) return;
        const isMultiply = itemObj.layerMode === 'scanned-low-opacity';
        const targetLayer = itemObj.pageWrap.querySelector(
            isMultiply ? '.pdf-watermark-overlay' : '.pdf-watermark-behind'
        );
        if (!targetLayer) return;

        let vis = itemObj.behindVisualEl;
        if (!vis) {
            vis = document.createElement('div');
            vis.className = 'behind-template-visual';
            vis.innerHTML = `<img src="${itemObj.dataUrl}" alt="Page Template" draggable="false">`;
            itemObj.behindVisualEl = vis;
        } else {
            const imgEl = vis.querySelector('img');
            if (imgEl && itemObj.dataUrl && imgEl.getAttribute('src') !== itemObj.dataUrl) {
                imgEl.src = itemObj.dataUrl;
            }
        }
        if (vis.parentElement !== targetLayer) {
            targetLayer.appendChild(vis);
        }

        vis.style.left = `${itemObj.x}px`;
        vis.style.top = `${itemObj.y}px`;
        vis.style.width = `${itemObj.width}px`;
        vis.style.height = `${itemObj.height}px`;
        vis.style.transform = `rotate(${itemObj.rotation || 0}deg)`;
        vis.style.opacity = String(typeof itemObj.opacity === 'number' ? itemObj.opacity : 1);
        vis.classList.toggle('wm-scanned-blend', isMultiply);

        // Keep template action bar reachable inside page viewport even when nudged above top edge
        if (itemObj.element) {
            const bar = itemObj.element.querySelector('.signature-action-bar');
            if (bar) {
                bar.style.top = `${Math.max(8, Math.round(-itemObj.y + 8))}px`;
                bar.style.bottom = 'auto';
                bar.style.left = `${Math.max(8, Math.round(-itemObj.x + 8))}px`;
            }
        }
    }

    _removeBehindVisual(itemObj) {
        if (itemObj && itemObj.behindVisualEl && itemObj.behindVisualEl.parentElement) {
            itemObj.behindVisualEl.parentElement.removeChild(itemObj.behindVisualEl);
        }
        if (itemObj) itemObj.behindVisualEl = null;
    }

    syncAllBehindVisuals() {
        for (const item of this.placedItems) {
            if (item.type === 'template') {
                this._syncBehindVisual(item);
            }
        }
    }

    updateTemplateAppearance(itemObj, changes = {}, recordHistory = true) {
        if (!itemObj || itemObj.type !== 'template') return;
        if (typeof changes.dataUrl === 'string' && changes.dataUrl) {
            itemObj.dataUrl = changes.dataUrl;
        }
        if (typeof changes.opacity === 'number') {
            itemObj.opacity = Math.max(0.05, Math.min(1, changes.opacity));
        }
        if (changes.layerMode) {
            itemObj.layerMode = changes.layerMode;
            if (itemObj.element) {
                const tag = itemObj.element.querySelector('.tpl-corner-tag');
                if (tag) {
                    tag.textContent = changes.layerMode === 'scanned-low-opacity'
                        ? 'Header • Multiply'
                        : 'Header • Behind Text';
                }
            }
        }
        if (this.lastTemplate) {
            this.lastTemplate.dataUrl = itemObj.dataUrl;
            this.lastTemplate.opacity = itemObj.opacity;
            this.lastTemplate.layerMode = itemObj.layerMode;
        }
        this._syncBehindVisual(itemObj);
        if (recordHistory) {
            this._recordHistory(`Update header appearance on page ${itemObj.pageNum}`);
        }
    }

    fitItemToFullPage(itemObj) {
        if (!itemObj) return;
        const pageSize = this.viewer.getPageLogicalSize(itemObj.pageNum);
        itemObj.normX = 0;
        itemObj.normY = 0;
        itemObj.normWidth = 1;
        itemObj.normHeight = 1;
        itemObj.x = 0;
        itemObj.y = 0;
        itemObj.width = pageSize.width;
        itemObj.height = pageSize.height;
        itemObj.rotation = 0;

        if (itemObj.element) {
            itemObj.element.style.left = '0px';
            itemObj.element.style.top = '0px';
            itemObj.element.style.width = `${pageSize.width}px`;
            itemObj.element.style.height = `${pageSize.height}px`;
            itemObj.element.style.transform = 'rotate(0deg)';
        }
        this._syncBehindVisual(itemObj);
        this._recordHistory(`Fit template full page on page ${itemObj.pageNum}`);
    }

    _updateNormalized(itemObj) {
        const pageSize = this.viewer.getPageLogicalSize(itemObj.pageNum);
        const pw = Math.max(1, pageSize.width);
        const ph = Math.max(1, pageSize.height);
        itemObj.normX = itemObj.x / pw;
        itemObj.normY = itemObj.y / ph;
        itemObj.normWidth = itemObj.width / pw;
        itemObj.normHeight = itemObj.height / ph;
    }

    relayoutAllItems() {
        for (const item of this.placedItems) {
            const pageWrap = this.viewer.getPageWrap(item.pageNum);
            if (!pageWrap) continue;
            item.pageWrap = pageWrap;
            if (!item.element.parentElement || item.element.parentElement !== pageWrap) {
                pageWrap.appendChild(item.element);
            }
            const pageSize = this.viewer.getPageLogicalSize(item.pageNum);
            item.x = item.normX * pageSize.width;
            item.y = item.normY * pageSize.height;
            item.width = item.normWidth * pageSize.width;
            item.height = item.normHeight * pageSize.height;

            item.element.style.left = `${item.x}px`;
            item.element.style.top = `${item.y}px`;
            item.element.style.width = `${item.width}px`;
            item.element.style.height = `${item.height}px`;
            item.element.style.transform = `rotate(${item.rotation || 0}deg)`;
            this._syncBehindVisual(item);
        }
    }

    addItemToPage(config, options = {}) {
        const { skipHistory = false, select = true } = options;
        const pageNum = config.pageNum || 1;
        const pageWrap = config.pageWrap || this.viewer.getPageWrap(pageNum);
        if (!pageWrap) return null;

        const pageSize = this.viewer.getPageLogicalSize(pageNum);
        const id = config.id || ('item_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
        const type = config.type || 'signature';
        const rotation = typeof config.rotation === 'number' ? config.rotation : 0;

        let x, y, width, height, normX, normY, normWidth, normHeight;
        if (typeof config.normX === 'number' && typeof config.normWidth === 'number') {
            normX = config.normX;
            normY = config.normY;
            normWidth = config.normWidth;
            normHeight = config.normHeight;
            x = normX * pageSize.width;
            y = normY * pageSize.height;
            width = normWidth * pageSize.width;
            height = normHeight * pageSize.height;
        } else {
            x = config.x ?? 40;
            y = config.y ?? 40;
            width = config.width ?? 180;
            height = config.height ?? 70;
            normX = x / Math.max(1, pageSize.width);
            normY = y / Math.max(1, pageSize.height);
            normWidth = width / Math.max(1, pageSize.width);
            normHeight = height / Math.max(1, pageSize.height);
        }

        const isWhiteout = type === 'whiteout';
        const isSigType = type === 'signature' || type === 'initials';
        const isTemplate = type === 'template';
        const isMultiPage = isSigType || isTemplate;
        const layerMode = config.layerMode || (isTemplate ? 'scanned-low-opacity' : 'behind');
        const opacity = typeof config.opacity === 'number' ? config.opacity : 1;

        const wrapper = document.createElement('div');
        wrapper.className = 'ui-wrapper' +
            (select ? ' active' : '') +
            (isWhiteout ? ' shape-editable whiteout' : '') +
            (isSigType ? ' signature-item-wrapper' : '') +
            (isTemplate ? ' template-item-wrapper' : '');
        wrapper.id = id;
        wrapper.setAttribute('data-item-type', type);
        wrapper.setAttribute('data-page-num', String(pageNum));
        if (config.sigGroupId) wrapper.setAttribute('data-sig-group', config.sigGroupId);

        wrapper.style.left = `${x}px`;
        wrapper.style.top = `${y}px`;
        wrapper.style.width = `${width}px`;
        wrapper.style.height = `${height}px`;
        wrapper.style.transform = `rotate(${rotation}deg)`;

        let contentHtml;
        if (isWhiteout) {
            contentHtml = `<div class="image-editable shape-editable whiteout"></div>`;
        } else if (isTemplate) {
            const tagLabel = layerMode === 'scanned-low-opacity' ? 'Header • Multiply' : 'Header • Behind Text';
            contentHtml = `<div class="image-editable template-handle-surface"><span class="tpl-corner-tag">${tagLabel}</span></div>`;
        } else {
            contentHtml = `<div class="image-editable"><img src="${config.dataUrl}" alt="${type}" draggable="false"></div>`;
        }

        const ddHeading = isTemplate ? 'Apply Header To:' : 'Apply Signature To:';
        const applyMenuHtml = isMultiPage
            ? `
                <div class="repeat-group-container">
                    <button type="button" class="action-btn apply-pages-btn" title="Apply to pages">
                        <i class="fa-regular fa-clone"></i> <span class="action-btn-label">Pages</span>
                    </button>
                    <div class="repeat-dropdown-menu sig-pages-dropdown">
                        <div class="sig-dd-title">${ddHeading}</div>
                        <button type="button" class="sig-dd-btn" data-action="apply-current"><i class="fa-solid fa-file"></i> Current page (${pageNum})</button>
                        <button type="button" class="sig-dd-btn" data-action="apply-all"><i class="fa-solid fa-copy"></i> All pages</button>
                        <button type="button" class="sig-dd-btn" data-action="apply-selected"><i class="fa-solid fa-list-check"></i> Selected pages...</button>
                        <div class="dropdown-divider"></div>
                        <button type="button" class="sig-dd-btn danger" data-action="remove-current"><i class="fa-solid fa-eraser"></i> Remove from this page</button>
                        <button type="button" class="sig-dd-btn danger" data-action="remove-all"><i class="fa-solid fa-trash-can"></i> Remove from all pages</button>
                    </div>
                </div>
            `
            : `
                <div class="repeat-group-container">
                    <button type="button" class="action-btn repeat-btn" title="Copy to pages"><i class="fa-regular fa-clone"></i></button>
                    <div class="repeat-dropdown-menu">
                        <div class="sig-dd-title">Copy Element To:</div>
                        <button type="button" class="sig-dd-btn" data-action="apply-all"><i class="fa-solid fa-copy"></i> All pages</button>
                        <button type="button" class="sig-dd-btn" data-action="apply-selected"><i class="fa-solid fa-list-check"></i> Selected pages...</button>
                    </div>
                </div>
            `;

        wrapper.innerHTML = `
            <div class="signature-action-bar">
                <button type="button" class="action-btn rotate-btn" title="Rotate 90°"><i class="fa-solid fa-rotate-right"></i></button>
                ${applyMenuHtml}
                <button type="button" class="action-btn duplicate-btn" title="Duplicate on this page"><i class="fa-solid fa-copy"></i></button>
                <button type="button" class="action-btn delete-btn" title="Delete from this page"><i class="fa-solid fa-trash"></i></button>
            </div>
            <div class="ui-rotate-stem"></div>
            <div class="ui-rotate-handle" title="Drag to rotate freely (hold Shift to snap 15°)">
                <i class="fa-solid fa-rotate"></i>
                <span class="rotate-angle-badge">0°</span>
            </div>
            ${contentHtml}
            <div class="ui-resizable-handle ui-resizable-nw" data-handle="nw"></div>
            <div class="ui-resizable-handle ui-resizable-ne" data-handle="ne"></div>
            <div class="ui-resizable-handle ui-resizable-sw" data-handle="sw"></div>
            <div class="ui-resizable-handle ui-resizable-se" data-handle="se"></div>
            <div class="ui-resizable-handle ui-resizable-n" data-handle="n"></div>
            <div class="ui-resizable-handle ui-resizable-s" data-handle="s"></div>
            <div class="ui-resizable-handle ui-resizable-w" data-handle="w"></div>
            <div class="ui-resizable-handle ui-resizable-e" data-handle="e"></div>
        `;

        pageWrap.appendChild(wrapper);

        const itemObj = {
            id,
            pageNum,
            x,
            y,
            width,
            height,
            normX,
            normY,
            normWidth,
            normHeight,
            rotation,
            dataUrl: config.dataUrl || null,
            type,
            opacity,
            layerMode,
            behindVisualEl: null,
            sigGroupId: config.sigGroupId || null,
            element: wrapper,
            pageWrap
        };
        this.placedItems.push(itemObj);

        if (isTemplate) {
            this._syncBehindVisual(itemObj);
        }
        this._makeInteractive(itemObj);
        if (select) {
            this.selectItem(wrapper);
        }

        if (isSigType && config.dataUrl) {
            this.lastSignature = {
                type,
                dataUrl: config.dataUrl,
                aspectRatio: width / Math.max(1, height)
            };
        } else if (isTemplate && config.dataUrl) {
            this.lastTemplate = {
                type: 'template',
                dataUrl: config.dataUrl,
                opacity,
                layerMode,
                aspectRatio: width / Math.max(1, height)
            };
        }

        if (!skipHistory) {
            this._recordHistory(`Place ${type} on page ${pageNum}`);
        }
        return itemObj;
    }

    getSelectedItem() {
        if (!this.selectedElement) return null;
        return this.placedItems.find(i => i.element === this.selectedElement) || null;
    }

    selectItem(wrapper) {
        this.deselectAll();
        wrapper.classList.add('active');
        this.selectedElement = wrapper;
        const pageContainer = wrapper.closest('.page-container');
        if (pageContainer) pageContainer.classList.add('has-active-item');
        const item = this.getSelectedItem();
        if (item) {
            this.viewer.setCurrentPage(item.pageNum, false);
        }
        this.onSelectionChange(item || null);
    }

    deselectAll() {
        const wrappers = document.querySelectorAll('.ui-wrapper');
        wrappers.forEach(w => w.classList.remove('active'));
        this.selectedElement = null;
        document.querySelectorAll('.repeat-group-container.open').forEach(g => g.classList.remove('open'));
        document.querySelectorAll('.page-container.has-active-item, .page-container.has-active-dropdown').forEach(pc => {
            pc.classList.remove('has-active-item', 'has-active-dropdown');
        });
        this.onSelectionChange(null);
    }

    _removeItem(wrapper, options = {}) {
        const { skipHistory = false } = options;
        const idx = this.placedItems.findIndex(s => s.element === wrapper);
        let label = 'Remove item';
        if (idx !== -1) {
            const removed = this.placedItems[idx];
            label = `Remove ${removed.type} from page ${removed.pageNum}`;
            this._removeBehindVisual(removed);
            this.placedItems.splice(idx, 1);
        }
        if (wrapper.parentElement) {
            wrapper.parentElement.removeChild(wrapper);
        }
        if (this.selectedElement === wrapper) {
            this.selectedElement = null;
            this.onSelectionChange(null);
        }
        if (!skipHistory) {
            this._recordHistory(label);
        }
    }

    /**
     * Apply a signature (either a selected placed item or lastSignature) to specified pages.
     * Every created instance is completely independent and individually editable.
     */
    async applySignatureToPages(sourceSpec, targetPages, options = {}) {
        const { presetPosition = 'bottom-right', includeSourcePage = false } = options;
        const total = this.viewer.totalPages || 1;
        const validPages = Array.from(new Set(
            (targetPages || []).map(Number).filter(p => p >= 1 && p <= total)
        )).sort((a, b) => a - b);

        if (validPages.length === 0) return [];

        const isPlacedSource = !!(sourceSpec && sourceSpec.id && typeof sourceSpec.normX === 'number');
        const dataUrl = sourceSpec ? sourceSpec.dataUrl : (this.lastSignature && this.lastSignature.dataUrl);
        const type = (sourceSpec && sourceSpec.type) || (this.lastSignature && this.lastSignature.type) || 'signature';
        const isTemplateType = type === 'template';
        const templateOpacity = isTemplateType
            ? (typeof sourceSpec?.opacity === 'number' ? sourceSpec.opacity : (this.lastTemplate?.opacity ?? 1))
            : 1;
        const templateLayer = isTemplateType
            ? (sourceSpec?.layerMode || this.lastTemplate?.layerMode || 'behind')
            : 'behind';

        if (!dataUrl) {
            if (window.showToast) window.showToast(isTemplateType ? 'Please upload or select a header image first.' : 'Please create or select a signature first.');
            return [];
        }

        const sigGroupId = (sourceSpec && sourceSpec.sigGroupId) || ('siggrp_' + Date.now());
        if (isPlacedSource) sourceSpec.sigGroupId = sigGroupId;

        const aspectRatio = isPlacedSource
            ? (sourceSpec.width / Math.max(1, sourceSpec.height))
            : ((sourceSpec && sourceSpec.aspectRatio) || await this._measureImageAspect(dataUrl) || (isTemplateType ? 0.72 : 2.5));

        const created = [];

        for (const pNum of validPages) {
            if (isPlacedSource && !includeSourcePage && pNum === sourceSpec.pageNum) {
                continue;
            }

            const targetSize = this.viewer.getPageLogicalSize(pNum);
            let normX, normY, normW, normH, rotation = 0;

            if (isPlacedSource) {
                if (isTemplateType && Math.abs(sourceSpec.normWidth - 1) < 0.02 && Math.abs(sourceSpec.normHeight - 1) < 0.02) {
                    normX = 0;
                    normY = 0;
                    normW = 1;
                    normH = 1;
                } else {
                    const srcMetrics = this.viewer.pageMetrics.get(sourceSpec.pageNum);
                    const dstMetrics = this.viewer.pageMetrics.get(pNum);

                    if (srcMetrics && dstMetrics) {
                        // Preserve physical point dimensions across different page sizes/orientations, clamped cleanly
                        const srcPtW = sourceSpec.normWidth * srcMetrics.ptWidth;
                        const srcPtH = sourceSpec.normHeight * srcMetrics.ptHeight;
                        const maxPtW = dstMetrics.ptWidth * (isTemplateType ? 1 : 0.9);
                        const maxPtH = dstMetrics.ptHeight * (isTemplateType ? 1 : 0.9);
                        const fitScale = Math.min(1, maxPtW / Math.max(1, srcPtW), maxPtH / Math.max(1, srcPtH));

                        normW = (srcPtW * fitScale) / dstMetrics.ptWidth;
                        normH = (srcPtH * fitScale) / dstMetrics.ptHeight;
                    } else {
                        normW = sourceSpec.normWidth;
                        normH = sourceSpec.normHeight;
                    }

                    if (isTemplateType) {
                        normX = Math.max(-0.75 * normW, Math.min(1 - 0.25 * normW, sourceSpec.normX));
                        normY = Math.max(-0.75 * normH, Math.min(1 - 0.25 * normH, sourceSpec.normY));
                    } else {
                        normX = Math.max(0, Math.min(1 - normW, sourceSpec.normX));
                        normY = Math.max(0, Math.min(1 - normH, sourceSpec.normY));
                    }
                }
                rotation = sourceSpec.rotation || 0;
            } else if (isTemplateType && presetPosition === 'full-page') {
                normX = 0;
                normY = 0;
                normW = 1;
                normH = 1;
            } else {
                const pref = this.preferredDimensions[type] || this.preferredDimensions['signature'];
                const maxWRatio = isTemplateType ? 0.92 : 0.45;
                const maxHRatio = isTemplateType ? 0.92 : 0.35;
                const baseW = Math.min(pref.width, targetSize.width * maxWRatio);
                const baseH = Math.min(baseW / Math.max(0.2, aspectRatio), targetSize.height * maxHRatio);
                normW = baseW / targetSize.width;
                normH = baseH / targetSize.height;

                const marginX = isTemplateType ? Math.max(0, (1 - normW) / 2) : 0.06;
                const marginY = isTemplateType ? Math.max(0, (1 - normH) / 2) : 0.06;
                if (presetPosition === 'top-left') {
                    normX = marginX;
                    normY = marginY;
                } else if (presetPosition === 'top-right') {
                    normX = Math.max(0, 1 - normW - marginX);
                    normY = marginY;
                } else if (presetPosition === 'bottom-left') {
                    normX = marginX;
                    normY = Math.max(0, 1 - normH - marginY);
                } else if (presetPosition === 'bottom-center') {
                    normX = Math.max(0, (1 - normW) / 2);
                    normY = Math.max(0, 1 - normH - marginY);
                } else if (presetPosition === 'center' || isTemplateType) {
                    normX = Math.max(0, (1 - normW) / 2);
                    normY = Math.max(0, (1 - normH) / 2);
                } else {
                    // default bottom-right
                    normX = Math.max(0, 1 - normW - marginX);
                    normY = Math.max(0, 1 - normH - marginY);
                }
            }

            const placed = this.addItemToPage({
                pageNum: pNum,
                normX,
                normY,
                normWidth: normW,
                normHeight: normH,
                rotation,
                dataUrl,
                type,
                opacity: templateOpacity,
                layerMode: templateLayer,
                sigGroupId
            }, { skipHistory: true, select: false });

            if (placed) created.push(placed);
        }

        if (created.length > 0) {
            this.selectItem(created[0].element);
            const displayType = type === 'template' ? 'header' : type;
            this._recordHistory(`Apply ${displayType} to ${created.length} page(s)`);
            if (window.showToast) {
                window.showToast(`Applied independent ${displayType} to ${created.length} page(s)`);
            }
        }
        return created;
    }

    async copyNonSignatureItemToPages(sourceItem, targetPages) {
        const total = this.viewer.totalPages || 1;
        const validPages = Array.from(new Set(
            (targetPages || []).map(Number).filter(p => p >= 1 && p <= total && p !== sourceItem.pageNum)
        ));
        let count = 0;
        for (const pNum of validPages) {
            const placed = this.addItemToPage({
                pageNum: pNum,
                normX: Math.max(0, Math.min(1 - sourceItem.normWidth, sourceItem.normX)),
                normY: Math.max(0, Math.min(1 - sourceItem.normHeight, sourceItem.normY)),
                normWidth: sourceItem.normWidth,
                normHeight: sourceItem.normHeight,
                rotation: sourceItem.rotation || 0,
                dataUrl: sourceItem.dataUrl,
                type: sourceItem.type
            }, { skipHistory: true, select: false });
            if (placed) count++;
        }
        if (count > 0) {
            this._recordHistory(`Copy ${sourceItem.type} to ${count} page(s)`);
            if (window.showToast) window.showToast(`Copied to ${count} page(s)`);
        }
    }

    _removeByTypes(types, targetPage, historyLabel, emptyMsg, doneFn) {
        const toRemove = this.placedItems.filter(i =>
            types.includes(i.type) && (targetPage === null || i.pageNum === targetPage)
        );
        if (toRemove.length === 0) {
            if (window.showToast) window.showToast(emptyMsg);
            return 0;
        }
        toRemove.forEach(item => this._removeItem(item.element, { skipHistory: true }));
        this._recordHistory(historyLabel(toRemove.length));
        if (window.showToast) window.showToast(doneFn(toRemove.length));
        return toRemove.length;
    }

    removeSignaturesFromPage(pageNum) {
        const p = pageNum || this.viewer.currentPage || 1;
        return this._removeByTypes(
            ['signature', 'initials'],
            p,
            () => `Remove signatures from page ${p}`,
            `No signatures on page ${p}.`,
            (n) => `Removed ${n} signature(s) from page ${p}`
        );
    }

    removeAllSignatures() {
        return this._removeByTypes(
            ['signature', 'initials'],
            null,
            (n) => `Remove all signatures (${n})`,
            'No signatures on document to remove.',
            (n) => `Removed ${n} signature(s) across all pages`
        );
    }

    removeTemplatesFromPage(pageNum) {
        const p = pageNum || this.viewer.currentPage || 1;
        return this._removeByTypes(
            ['template'],
            p,
            () => `Remove header from page ${p}`,
            `No behind-text header on page ${p}.`,
            (n) => `Removed ${n} header(s) from page ${p}`
        );
    }

    removeAllTemplates() {
        return this._removeByTypes(
            ['template'],
            null,
            (n) => `Remove all headers (${n})`,
            'No behind-text headers on document to remove.',
            (n) => `Removed ${n} header(s) across all pages`
        );
    }

    _makeInteractive(itemObj) {
        const el = itemObj.element;
        const pageWrap = itemObj.pageWrap;
        const isSigType = itemObj.type === 'signature' || itemObj.type === 'initials';
        const isTemplate = itemObj.type === 'template';
        const isMultiPage = isSigType || isTemplate;

        // Delete button (removes ONLY this item on this page)
        el.querySelector('.delete-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            this._removeItem(el);
        });

        // Rotate 90° step button
        el.querySelector('.rotate-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            itemObj.rotation = ((itemObj.rotation || 0) + 90) % 360;
            el.style.transform = `rotate(${itemObj.rotation}deg)`;
            this._syncBehindVisual(itemObj);
            this._recordHistory(`Rotate ${itemObj.type} on page ${itemObj.pageNum}`);
        });

        // Free-angle rotation handle
        const rotHandle = el.querySelector('.ui-rotate-handle');
        const angleBadge = el.querySelector('.rotate-angle-badge');
        if (rotHandle) {
            rotHandle.addEventListener('pointerdown', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.selectItem(el);

                const rect = el.getBoundingClientRect();
                const cx = rect.left + rect.width / 2;
                const cy = rect.top + rect.height / 2;
                const origRot = itemObj.rotation || 0;
                rotHandle.classList.add('rotating');

                const onMove = (mv) => {
                    if (this._rafRotate) return;
                    this._rafRotate = requestAnimationFrame(() => {
                        this._rafRotate = null;
                        let deg = Math.atan2(mv.clientY - cy, mv.clientX - cx) * (180 / Math.PI) + 90;
                        deg = ((deg % 360) + 360) % 360;
                        if (mv.shiftKey) {
                            deg = Math.round(deg / 15) * 15;
                        } else {
                            // Subtle snap to cardinal angles (0, 90, 180, 270) within 3 deg
                            for (const snap of [0, 90, 180, 270, 360]) {
                                if (Math.abs(deg - snap) < 3) {
                                    deg = snap % 360;
                                    break;
                                }
                            }
                        }
                        deg = Math.round(deg);
                        itemObj.rotation = deg;
                        el.style.transform = `rotate(${deg}deg)`;
                        this._syncBehindVisual(itemObj);
                        if (angleBadge) angleBadge.textContent = `${deg}°`;
                    });
                };

                const onUp = () => {
                    if (this._rafRotate) {
                        cancelAnimationFrame(this._rafRotate);
                        this._rafRotate = null;
                    }
                    rotHandle.classList.remove('rotating');
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    window.removeEventListener('pointercancel', onUp);
                    if (itemObj.rotation !== origRot) {
                        this._recordHistory(`Rotate ${itemObj.type} on page ${itemObj.pageNum}`);
                    }
                };

                window.addEventListener('pointermove', onMove);
                window.addEventListener('pointerup', onUp);
                window.addEventListener('pointercancel', onUp);
            });
        }

        // Pages / Repeat dropdown actions
        const repeatGroup = el.querySelector('.repeat-group-container');
        const toggleBtn = el.querySelector('.apply-pages-btn') || el.querySelector('.repeat-btn');
        if (toggleBtn && repeatGroup) {
            toggleBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                document.querySelectorAll('.repeat-group-container.open').forEach(g => {
                    if (g !== repeatGroup) g.classList.remove('open');
                });
                const isOpen = repeatGroup.classList.toggle('open');
                const pageContainer = pageWrap.closest('.page-container');
                if (pageContainer) {
                    pageContainer.classList.toggle('has-active-dropdown', isOpen);
                }
            });

            repeatGroup.querySelectorAll('.sig-dd-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const action = btn.getAttribute('data-action');
                    repeatGroup.classList.remove('open');
                    const pageContainer = pageWrap.closest('.page-container');
                    if (pageContainer) pageContainer.classList.remove('has-active-dropdown');

                    if (action === 'apply-current') {
                        const cur = this.viewer.currentPage || itemObj.pageNum;
                        if (cur === itemObj.pageNum) {
                            if (window.showToast) window.showToast(`Already placed on current page (${cur})`);
                        } else {
                            this.applySignatureToPages(itemObj, [cur], { includeSourcePage: true });
                        }
                    } else if (action === 'apply-all') {
                        const all = [];
                        for (let p = 1; p <= (this.viewer.totalPages || 1); p++) all.push(p);
                        if (isMultiPage) {
                            this.applySignatureToPages(itemObj, all, { includeSourcePage: false });
                        } else {
                            this.copyNonSignatureItemToPages(itemObj, all);
                        }
                    } else if (action === 'apply-selected') {
                        this.onOpenApplyPagesModal(itemObj);
                    } else if (action === 'remove-current') {
                        this._removeItem(el);
                    } else if (action === 'remove-all') {
                        if (isTemplate) {
                            this.removeAllTemplates();
                        } else {
                            this.removeAllSignatures();
                        }
                    }
                });
            });
        }

        // Duplicate button (duplicates on same page offset slightly)
        el.querySelector('.duplicate-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            const pageSize = this.viewer.getPageLogicalSize(itemObj.pageNum);
            const bounds = this._getDragBounds(itemObj, pageSize);
            const newX = Math.max(bounds.minX, Math.min(bounds.maxX, itemObj.x + 20));
            const newY = Math.max(bounds.minY, Math.min(bounds.maxY, itemObj.y + 20));
            this.addItemToPage({
                pageWrap: itemObj.pageWrap,
                pageNum: itemObj.pageNum,
                x: newX,
                y: newY,
                width: itemObj.width,
                height: itemObj.height,
                rotation: itemObj.rotation,
                dataUrl: itemObj.dataUrl,
                type: itemObj.type,
                opacity: itemObj.opacity,
                layerMode: itemObj.layerMode,
                sigGroupId: itemObj.sigGroupId
            });
        });

        // Selection
        el.addEventListener('pointerdown', (e) => {
            if (e.target.closest('.signature-action-bar') || e.target.closest('.ui-rotate-handle')) return;
            if (e.pointerType === 'touch' && itemObj.type === 'template' && !el.classList.contains('active')) return;
            this.selectItem(el);
        });
        if (itemObj.type === 'template') {
            el.addEventListener('click', (e) => {
                if (e.target.closest('.signature-action-bar') || e.target.closest('.ui-rotate-handle')) return;
                if (!el.classList.contains('active')) {
                    e.stopPropagation();
                    this.selectItem(el);
                }
            });
        }

        // Independent Dragging with boundary clamping (NEVER syncs to other pages)
        const editable = el.querySelector('.image-editable');
        editable.addEventListener('pointerdown', (e) => {
            if (e.target.classList.contains('ui-resizable-handle')) return;
            if (e.pointerType === 'touch' && itemObj.type === 'template' && !el.classList.contains('active')) return;
            e.preventDefault();
            this.selectItem(el);

            const startX = e.clientX;
            const startY = e.clientY;
            const startLeft = itemObj.x;
            const startTop = itemObj.y;
            const pageSize = this.viewer.getPageLogicalSize(itemObj.pageNum);

            const onMove = (moveEvent) => {
                if (this._rafDrag) return;
                this._rafDrag = requestAnimationFrame(() => {
                    this._rafDrag = null;
                    const deltaX = moveEvent.clientX - startX;
                    const deltaY = moveEvent.clientY - startY;

                    const bounds = this._getDragBounds(itemObj, pageSize);
                    const newLeft = Math.max(bounds.minX, Math.min(bounds.maxX, startLeft + deltaX));
                    const newTop = Math.max(bounds.minY, Math.min(bounds.maxY, startTop + deltaY));

                    el.style.left = `${newLeft}px`;
                    el.style.top = `${newTop}px`;

                    itemObj.x = newLeft;
                    itemObj.y = newTop;
                    this._updateNormalized(itemObj);
                    this._syncBehindVisual(itemObj);
                });
            };

            const onUp = () => {
                if (this._rafDrag) {
                    cancelAnimationFrame(this._rafDrag);
                    this._rafDrag = null;
                }
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onUp);
                if (Math.abs(itemObj.x - startLeft) > 0.5 || Math.abs(itemObj.y - startTop) > 0.5) {
                    this._recordHistory(`Move ${itemObj.type} on page ${itemObj.pageNum}`);
                }
            };

            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
            window.addEventListener('pointercancel', onUp);
        });

        // Independent 8-Point Resizing
        const handles = el.querySelectorAll('.ui-resizable-handle');
        handles.forEach(handle => {
            handle.addEventListener('pointerdown', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.selectItem(el);

                const dir = handle.getAttribute('data-handle');
                const startX = e.clientX;
                const startY = e.clientY;
                const startLeft = itemObj.x;
                const startTop = itemObj.y;
                const startW = itemObj.width;
                const startH = itemObj.height;
                const aspectRatio = startW / Math.max(1, startH);
                const pageSize = this.viewer.getPageLogicalSize(itemObj.pageNum);

                const onResizeMove = (moveEvent) => {
                    if (this._rafResize) return;
                    this._rafResize = requestAnimationFrame(() => {
                        this._rafResize = null;
                        const deltaX = moveEvent.clientX - startX;
                        const deltaY = moveEvent.clientY - startY;

                        let newW = startW;
                        let newH = startH;
                        let newLeft = startLeft;
                        let newTop = startTop;

                        if (dir.includes('e')) newW = Math.max(24, startW + deltaX);
                        if (dir.includes('s')) newH = Math.max(16, startH + deltaY);
                        if (dir.includes('w')) {
                            const cand = startW - deltaX;
                            if (cand >= 24) {
                                newW = cand;
                                newLeft = startLeft + deltaX;
                            }
                        }
                        if (dir.includes('n')) {
                            const cand = startH - deltaY;
                            if (cand >= 16) {
                                newH = cand;
                                newTop = startTop + deltaY;
                            }
                        }

                        if (dir === 'se' || dir === 'nw' || dir === 'ne' || dir === 'sw') {
                            if (itemObj.type !== 'whiteout') {
                                newH = newW / aspectRatio;
                                if (dir.includes('n')) {
                                    newTop = startTop + (startH - newH);
                                }
                            }
                        }

                        if (itemObj.type === 'template') {
                            newW = Math.min(newW, pageSize.width * 2);
                            newH = Math.min(newH, pageSize.height * 2);
                            newLeft = Math.max(-newW * 0.75, Math.min(pageSize.width - 24, newLeft));
                            newTop = Math.max(-newH * 0.75, Math.min(pageSize.height - 24, newTop));
                        } else {
                            // Clamp inside page boundaries
                            newLeft = Math.max(0, newLeft);
                            newTop = Math.max(0, newTop);
                            newW = Math.min(newW, pageSize.width - newLeft);
                            newH = Math.min(newH, pageSize.height - newTop);
                        }

                        el.style.width = `${newW}px`;
                        el.style.height = `${newH}px`;
                        el.style.left = `${newLeft}px`;
                        el.style.top = `${newTop}px`;

                        itemObj.x = newLeft;
                        itemObj.y = newTop;
                        itemObj.width = newW;
                        itemObj.height = newH;
                        this._updateNormalized(itemObj);
                        this._syncBehindVisual(itemObj);
                    });
                };

                const onResizeUp = () => {
                    if (this._rafResize) {
                        cancelAnimationFrame(this._rafResize);
                        this._rafResize = null;
                    }
                    window.removeEventListener('pointermove', onResizeMove);
                    window.removeEventListener('pointerup', onResizeUp);
                    window.removeEventListener('pointercancel', onResizeUp);

                    this._savePreferredDimensions(itemObj.type, itemObj.width, itemObj.height);
                    if (
                        Math.abs(itemObj.width - startW) > 0.5 ||
                        Math.abs(itemObj.height - startH) > 0.5 ||
                        Math.abs(itemObj.x - startLeft) > 0.5 ||
                        Math.abs(itemObj.y - startTop) > 0.5
                    ) {
                        this._recordHistory(`Resize ${itemObj.type} on page ${itemObj.pageNum}`);
                    }
                };

                window.addEventListener('pointermove', onResizeMove);
                window.addEventListener('pointerup', onResizeUp);
                window.addEventListener('pointercancel', onResizeUp);
            });
        });
    }

    _symbolToDataUrl(symbolChar) {
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#000000';
        ctx.font = 'bold 88px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(symbolChar, 64, 64);
        return SmoothSignaturePad.trimCanvas(canvas);
    }

    _textToDataUrl(textStr) {
        const canvas = document.createElement('canvas');
        canvas.width = 600;
        canvas.height = 120;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#1e293b';
        ctx.font = '500 36px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(textStr, canvas.width / 2, canvas.height / 2);
        return SmoothSignaturePad.trimCanvas(canvas);
    }

    exportState() {
        return this.placedItems.map(item => ({
            id: item.id,
            pageNum: item.pageNum,
            normX: item.normX,
            normY: item.normY,
            normWidth: item.normWidth,
            normHeight: item.normHeight,
            rotation: item.rotation || 0,
            dataUrl: item.dataUrl,
            type: item.type,
            opacity: typeof item.opacity === 'number' ? item.opacity : 1,
            layerMode: item.layerMode || 'behind',
            sigGroupId: item.sigGroupId || null
        }));
    }

    restoreState(items) {
        this.placedItems.forEach(item => {
            this._removeBehindVisual(item);
            if (item.element && item.element.parentElement) {
                item.element.parentElement.removeChild(item.element);
            }
        });
        this.placedItems = [];
        this.selectedElement = null;

        (items || []).forEach(spec => {
            this.addItemToPage(spec, { skipHistory: true, select: false });
        });
        this.onSelectionChange(null);
        this.onItemsChange(this.placedItems);
    }

    getItemsForEmbedding() {
        return this.placedItems
            .filter(item => item.type !== 'template')
            .map(item => ({
                pageNum: item.pageNum,
                normX: item.normX,
                normY: item.normY,
                normWidth: item.normWidth,
                normHeight: item.normHeight,
                rotation: item.rotation || 0,
                dataUrl: item.dataUrl,
                type: item.type
            }));
    }

    getBehindTemplatesForEmbedding() {
        return this.placedItems
            .filter(item => item.type === 'template')
            .map(item => ({
                pageNum: item.pageNum,
                normX: item.normX,
                normY: item.normY,
                normWidth: item.normWidth,
                normHeight: item.normHeight,
                rotation: item.rotation || 0,
                dataUrl: item.dataUrl,
                opacity: typeof item.opacity === 'number' ? item.opacity : 1,
                placementMode: item.layerMode === 'scanned-low-opacity' ? 'scanned-low-opacity' : 'behind',
                tiled: false
            }));
    }

    getSignaturesForEmbedding() {
        return this.getItemsForEmbedding();
    }
}

window.PDFSigner = PDFSigner;
