/**
 * Interactive PDF Signer, Repeat-On-All-Pages Engine & Field Stamping Controller
 * Supports: Signatures, Initials, Date Stamps, Checkmarks, Crosses, Dots, and Text.
 * Features: Drag & Drop, 8-Point Resizing, 90° Rotation, Repeat on All Pages / Even / Odd / Range,
 * Synchronized Repeat State, and Boundary Clamping.
 */
class PDFSigner {
    constructor(viewer) {
        this.viewer = viewer;
        this.activeItem = null; // { type: 'signature'|'initials'|'date'|'symbol'|'text', dataUrl|content, subType }
        this.placedItems = []; // Array of placed item objects
        this.selectedElement = null;
        this.ghostElement = null;
        this.isPlacingMode = false;
        this.isWhiteoutMode = false;
        this.whiteoutDragStart = null;
        this.whiteoutBoxEl = null;
        this._rafDrag = null;
        this._rafResize = null;
        this._rafWhiteout = null;
        
        this.preferredDimensions = this._loadPreferredDimensions();
        
        this._initGhost();
        this._initEvents();
    }
    
    _loadPreferredDimensions() {
        const defaults = {
            signature: { width: 180, height: 70 },
            initials: { width: 90, height: 55 },
            image: { width: 220, height: 110 },
            whiteout: { width: 160, height: 40 },
            date: { width: 140, height: 35 },
            symbol: { width: 32, height: 32 }
        };
        try {
            const raw = sessionStorage.getItem('dts_preferred_dimensions') || localStorage.getItem('dts_preferred_dimensions');
            if (raw) {
                const parsed = JSON.parse(raw);
                return Object.assign({}, defaults, parsed);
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

        // For signatures, images, and whiteout, persist dimensions across subsequent placements throughout the session
        if (type === 'signature' || type === 'image' || type === 'whiteout') {
            this.preferredDimensions[type] = { width, height };
        }

        try {
            const jsonStr = JSON.stringify(this.preferredDimensions);
            sessionStorage.setItem('dts_preferred_dimensions', jsonStr);
            localStorage.setItem('dts_preferred_dimensions', jsonStr);
        } catch (e) {
            console.error('Failed to save preferred dimensions:', e);
        }
    }
    
    _initGhost() {
        this.ghostElement = document.createElement('div');
        this.ghostElement.className = 'signature-ghost';
        this.ghostElement.style.display = 'none';
        this.ghostElement.innerHTML = `<img src="" style="width: 100%; height: 100%; object-fit: contain; opacity: 0.65;">`;
        document.body.appendChild(this.ghostElement);
    }
    
    // Set active item to place on next click
    setSignature(dataUrl, type = 'signature') {
        this.setItem({ type, dataUrl });
    }

    setItem(item) {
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
            
            // Measure natural aspect ratio from dataUrl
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
            window.showToast(`Click anywhere on a PDF page to place ${item.type}`);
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
        this.ghostElement.style.display = 'none';
        document.body.classList.remove('placing-signature');
        this.cancelWhiteout();
    }
    
    _initEvents() {
        // Ghost tracking for signature/symbol placement
        window.addEventListener('mousemove', (e) => {
            if (this.isWhiteoutMode && this.whiteoutDragStart) {
                if (this._rafWhiteout) return;
                this._rafWhiteout = requestAnimationFrame(() => {
                    this._rafWhiteout = null;
                    if (!this.whiteoutDragStart) return;
                    const { pageWrap, rect, startX, startY } = this.whiteoutDragStart;
                    const curX = Math.max(0, Math.min(pageWrap.offsetWidth, e.clientX - rect.left));
                    const curY = Math.max(0, Math.min(pageWrap.offsetHeight, e.clientY - rect.top));
                    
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
                this.ghostElement.style.display = 'none';
                return;
            }
            
            const pageWrap = e.target.closest('.page-wrap');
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
            if (e.key === 'Escape') {
                this.cancelPlacing();
                this.cancelWhiteout();
                this.deselectAll();
            }
            if ((e.key === 'Delete' || e.key === 'Backspace') && this.selectedElement) {
                if (document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
                    this._removeItem(this.selectedElement);
                }
            }
        });
        
        window.addEventListener('mousedown', (e) => {
            // Whiteout drag-to-create or click-to-place
            if (this.isWhiteoutMode) {
                const pageWrap = e.target.closest('.page-wrap');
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

            if (!e.target.closest('.ui-wrapper') && !e.target.closest('.signature-action-bar') && !e.target.closest('.repeat-dropdown-menu')) {
                this.deselectAll();
            }
        });

        window.addEventListener('mouseup', (e) => {
            if (this.isWhiteoutMode && this.whiteoutDragStart) {
                const { pageWrap, pageNum, rect, startX, startY } = this.whiteoutDragStart;
                const curX = Math.max(0, Math.min(pageWrap.offsetWidth, e.clientX - rect.left));
                const curY = Math.max(0, Math.min(pageWrap.offsetHeight, e.clientY - rect.top));
                
                let x = Math.min(startX, curX);
                let y = Math.min(startY, curY);
                let w = Math.abs(curX - startX);
                let h = Math.abs(curY - startY);
                
                if (this.whiteoutBoxEl && this.whiteoutBoxEl.parentElement) {
                    this.whiteoutBoxEl.parentElement.removeChild(this.whiteoutBoxEl);
                    this.whiteoutBoxEl = null;
                }
                this.whiteoutDragStart = null;
                
                // If dragged area is tiny (< 12px), treat as click-to-place with preferred dimensions
                if (w < 12 || h < 12) {
                    const pref = this.preferredDimensions['whiteout'] || { width: 160, height: 40 };
                    w = pref.width;
                    h = pref.height;
                    x = Math.max(0, Math.min(pageWrap.offsetWidth - w, startX - (w / 2)));
                    y = Math.max(0, Math.min(pageWrap.offsetHeight - h, startY - (h / 2)));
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
                    type: 'whiteout',
                    repeatId: null,
                    isRepeatSource: false
                });
                
                this.cancelWhiteout();
            }
        });
    }
    
    handlePageClick(pageWrap, e) {
        if (this.isWhiteoutMode) return;
        if (!this.isPlacingMode || !this.activeItem) return;
        
        const rect = pageWrap.getBoundingClientRect();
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
        
        const posX = Math.max(0, Math.min(rect.width - width, clickX - (width / 2)));
        const posY = Math.max(0, Math.min(rect.height - height, clickY - (height / 2)));
        const pageNum = parseInt(pageWrap.getAttribute('data-page-num'), 10) || 1;
        
        let dataUrl = this.activeItem.dataUrl;
        if (this.activeItem.type === 'symbol') {
            dataUrl = this._symbolToDataUrl(this.activeItem.content);
        } else if (this.activeItem.type === 'date') {
            dataUrl = this._textToDataUrl(this.activeItem.content);
        }
        
        this.addItemToPage({
            pageWrap,
            pageNum,
            x: posX,
            y: posY,
            width,
            height,
            rotation: 0,
            dataUrl,
            type: this.activeItem.type,
            repeatId: null,
            isRepeatSource: false
        });
        
        this.cancelPlacing();
    }
    
    addItemToPage(config) {
        const id = 'item_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
        const { pageWrap, pageNum, x, y, width, height, rotation = 0, dataUrl, type, repeatId, isRepeatSource } = config;
        
        const isWhiteout = type === 'whiteout';
        const wrapper = document.createElement('div');
        wrapper.className = 'ui-wrapper active' + (isWhiteout ? ' shape-editable whiteout' : '') + (isRepeatSource ? ' repeat-source' : '') + (repeatId ? ' repeated-clone' : '');
        wrapper.id = id;
        if (repeatId) wrapper.setAttribute('data-repeat-id', repeatId);
        
        wrapper.style.left = `${x}px`;
        wrapper.style.top = `${y}px`;
        wrapper.style.width = `${width}px`;
        wrapper.style.height = `${height}px`;
        wrapper.style.transform = `rotate(${rotation}deg)`;
        
        const contentHtml = isWhiteout
            ? `<div class="image-editable shape-editable whiteout"></div>`
            : `<div class="image-editable"><img src="${dataUrl}" alt="${type}" draggable="false"></div>`;

        wrapper.innerHTML = `
            <div class="signature-action-bar">
                <button type="button" class="action-btn rotate-btn" title="Rotate 90°"><i class="fa-solid fa-rotate-right"></i></button>
                <div class="repeat-group-container">
                    <button type="button" class="action-btn repeat-btn" title="Repeat on pages"><i class="fa-regular fa-clone"></i></button>
                    <div class="repeat-dropdown-menu">
                        <label class="repeat-opt-row">
                            <input type="checkbox" class="repeat-all-check" ${repeatId ? 'checked' : ''}> Repeat on all pages
                        </label>
                        <div class="repeat-sub-options">
                            <label class="repeat-sub-row"><input type="radio" name="rep_target_${id}" value="all" checked> All pages</label>
                            <label class="repeat-sub-row"><input type="radio" name="rep_target_${id}" value="even"> Even pages only</label>
                            <label class="repeat-sub-row"><input type="radio" name="rep_target_${id}" value="odd"> Odd pages only</label>
                            <div class="repeat-range-row">
                                <label><input type="radio" name="rep_target_${id}" value="range"> Range:</label>
                                <input type="text" class="repeat-range-input" placeholder="e.g. 1-3, 5">
                            </div>
                        </div>
                    </div>
                </div>
                <button type="button" class="action-btn duplicate-btn" title="Duplicate"><i class="fa-solid fa-copy"></i></button>
                <button type="button" class="action-btn delete-btn" title="Delete"><i class="fa-solid fa-trash"></i></button>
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
            rotation,
            dataUrl,
            type,
            repeatId: repeatId || null,
            isRepeatSource: !!isRepeatSource,
            element: wrapper,
            pageWrap
        };
        this.placedItems.push(itemObj);
        
        this._makeInteractive(itemObj);
        this.selectItem(wrapper);
        return itemObj;
    }
    
    selectItem(wrapper) {
        this.deselectAll();
        wrapper.classList.add('active');
        this.selectedElement = wrapper;
        const pageContainer = wrapper.closest('.page-container');
        if (pageContainer) pageContainer.classList.add('has-active-item');
    }
    
    deselectAll() {
        const wrappers = document.querySelectorAll('.ui-wrapper');
        wrappers.forEach(w => w.classList.remove('active'));
        this.selectedElement = null;
        document.querySelectorAll('.repeat-group-container.open').forEach(g => g.classList.remove('open'));
        document.querySelectorAll('.page-container.has-active-item, .page-container.has-active-dropdown').forEach(pc => {
            pc.classList.remove('has-active-item', 'has-active-dropdown');
        });
    }
    
    _removeItem(wrapper) {
        const repeatId = wrapper.getAttribute('data-repeat-id');
        
        if (repeatId && confirm('Remove this and all repeated copies on other pages?')) {
            const matches = this.placedItems.filter(i => i.repeatId === repeatId);
            matches.forEach(item => {
                if (item.element.parentElement) {
                    item.element.parentElement.removeChild(item.element);
                }
            });
            this.placedItems = this.placedItems.filter(i => i.repeatId !== repeatId);
        } else {
            const idx = this.placedItems.findIndex(s => s.element === wrapper);
            if (idx !== -1) {
                this.placedItems.splice(idx, 1);
            }
            if (wrapper.parentElement) {
                wrapper.parentElement.removeChild(wrapper);
            }
        }
        this.selectedElement = null;
    }
    
    _makeInteractive(itemObj) {
        const el = itemObj.element;
        const pageWrap = itemObj.pageWrap;
        
        // Delete button
        el.querySelector('.delete-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            this._removeItem(el);
        });
        
        // Rotate button (90-degree step)
        el.querySelector('.rotate-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            itemObj.rotation = (itemObj.rotation + 90) % 360;
            el.style.transform = `rotate(${itemObj.rotation}deg)`;
            this._syncRepeats(itemObj);
        });
        
        // Repeat Menu Toggle
        const repeatBtn = el.querySelector('.repeat-btn');
        const repeatGroup = el.querySelector('.repeat-group-container');
        repeatBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = repeatGroup.classList.toggle('open');
            const pageContainer = pageWrap.closest('.page-container');
            if (pageContainer) {
                pageContainer.classList.toggle('has-active-dropdown', isOpen);
            }
        });
        
        // Repeat on All Pages Checkbox & Scope Radio
        const repeatAllCheck = el.querySelector('.repeat-all-check');
        const radios = el.querySelectorAll(`input[name="rep_target_${itemObj.id}"]`);
        const rangeInput = el.querySelector('.repeat-range-input');
        
        const updateRepeat = () => {
            if (repeatAllCheck.checked) {
                let selectedRadio = 'all';
                radios.forEach(r => { if (r.checked) selectedRadio = r.value; });
                this._applyRepeat(itemObj, selectedRadio, rangeInput.value);
            } else {
                this._clearRepeat(itemObj);
            }
        };
        
        repeatAllCheck.addEventListener('change', updateRepeat);
        radios.forEach(r => r.addEventListener('change', updateRepeat));
        rangeInput.addEventListener('input', () => {
            const rangeRadio = el.querySelector(`input[name="rep_target_${itemObj.id}"][value="range"]`);
            if (rangeRadio) rangeRadio.checked = true;
            updateRepeat();
        });
        
        // Duplicate button
        el.querySelector('.duplicate-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            const newX = Math.min(pageWrap.offsetWidth - itemObj.width, itemObj.x + 20);
            const newY = Math.min(pageWrap.offsetHeight - itemObj.height, itemObj.y + 20);
            this.addItemToPage({
                pageWrap,
                pageNum: itemObj.pageNum,
                x: newX,
                y: newY,
                width: itemObj.width,
                height: itemObj.height,
                rotation: itemObj.rotation,
                dataUrl: itemObj.dataUrl,
                type: itemObj.type
            });
        });
        
        // Selection
        el.addEventListener('mousedown', (e) => {
            if (e.target.closest('.signature-action-bar')) return;
            this.selectItem(el);
        });
        
        // Dragging with boundary clamping and 60fps requestAnimationFrame
        const editable = el.querySelector('.image-editable');
        editable.addEventListener('mousedown', (e) => {
            if (e.target.classList.contains('ui-resizable-handle')) return;
            e.preventDefault();
            
            const startX = e.clientX;
            const startY = e.clientY;
            const startLeft = parseFloat(el.style.left) || 0;
            const startTop = parseFloat(el.style.top) || 0;
            
            const onMouseMove = (moveEvent) => {
                if (this._rafDrag) return;
                this._rafDrag = requestAnimationFrame(() => {
                    this._rafDrag = null;
                    const deltaX = moveEvent.clientX - startX;
                    const deltaY = moveEvent.clientY - startY;
                    
                    const maxX = pageWrap.offsetWidth - el.offsetWidth;
                    const maxY = pageWrap.offsetHeight - el.offsetHeight;
                    
                    const newLeft = Math.max(0, Math.min(maxX, startLeft + deltaX));
                    const newTop = Math.max(0, Math.min(maxY, startTop + deltaY));
                    
                    el.style.left = `${newLeft}px`;
                    el.style.top = `${newTop}px`;
                    
                    itemObj.x = newLeft;
                    itemObj.y = newTop;
                    
                    this._syncRepeats(itemObj);
                });
            };
            
            const onMouseUp = () => {
                if (this._rafDrag) {
                    cancelAnimationFrame(this._rafDrag);
                    this._rafDrag = null;
                }
                window.removeEventListener('mousemove', onMouseMove);
                window.removeEventListener('mouseup', onMouseUp);
            };
            
            window.addEventListener('mousemove', onMouseMove);
            window.addEventListener('mouseup', onMouseUp);
        });
        
        // 8-Point Resizing with proportional lock for signatures/images and free-form for whiteout
        const handles = el.querySelectorAll('.ui-resizable-handle');
        handles.forEach(handle => {
            handle.addEventListener('mousedown', (e) => {
                e.preventDefault();
                e.stopPropagation();
                
                const dir = handle.getAttribute('data-handle');
                const startX = e.clientX;
                const startY = e.clientY;
                const startLeft = parseFloat(el.style.left) || 0;
                const startTop = parseFloat(el.style.top) || 0;
                const startW = parseFloat(el.style.width) || 180;
                const startH = parseFloat(el.style.height) || 70;
                const aspectRatio = startW / startH;
                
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
                        
                        if (dir.includes('e')) newW = Math.max(25, startW + deltaX);
                        if (dir.includes('s')) newH = Math.max(15, startH + deltaY);
                        if (dir.includes('w')) {
                            const cand = startW - deltaX;
                            if (cand >= 25) {
                                newW = cand;
                                newLeft = startLeft + deltaX;
                            }
                        }
                        if (dir.includes('n')) {
                            const cand = startH - deltaY;
                            if (cand >= 15) {
                                newH = cand;
                                newTop = startTop + deltaY;
                            }
                        }
                        
                        // Corner handles preserve aspect ratio only for signatures and images
                        if (dir === 'se' || dir === 'nw' || dir === 'ne' || dir === 'sw') {
                            if (itemObj.type !== 'whiteout') {
                                newH = newW / aspectRatio;
                            }
                        }
                        
                        el.style.width = `${newW}px`;
                        el.style.height = `${newH}px`;
                        el.style.left = `${newLeft}px`;
                        el.style.top = `${newTop}px`;
                        
                        itemObj.x = newLeft;
                        itemObj.y = newTop;
                        itemObj.width = newW;
                        itemObj.height = newH;
                        
                        this._syncRepeats(itemObj);
                    });
                };
                
                const onResizeUp = () => {
                    if (this._rafResize) {
                        cancelAnimationFrame(this._rafResize);
                        this._rafResize = null;
                    }
                    window.removeEventListener('mousemove', onResizeMove);
                    window.removeEventListener('mouseup', onResizeUp);
                    
                    // Persist dimensions across subsequent placements throughout session
                    this._savePreferredDimensions(itemObj.type, itemObj.width, itemObj.height);
                };
                
                window.addEventListener('mousemove', onResizeMove);
                window.addEventListener('mouseup', onResizeUp);
            });
        });
    }
    
    // Apply "Repeat on all pages" across target pages
    _applyRepeat(sourceItem, scope = 'all', customRange = '') {
        const repeatId = sourceItem.repeatId || ('rep_' + Date.now());
        sourceItem.repeatId = repeatId;
        sourceItem.isRepeatSource = true;
        sourceItem.element.setAttribute('data-repeat-id', repeatId);
        sourceItem.element.classList.add('repeat-source');
        
        // Remove existing clones first
        this._clearRepeatClones(repeatId, sourceItem.id);
        
        const totalPages = this.viewer.totalPages || 1;
        const targetPages = [];
        
        for (let p = 1; p <= totalPages; p++) {
            if (p === sourceItem.pageNum) continue;
            
            if (scope === 'all') {
                targetPages.push(p);
            } else if (scope === 'even' && p % 2 === 0) {
                targetPages.push(p);
            } else if (scope === 'odd' && p % 2 !== 0) {
                targetPages.push(p);
            } else if (scope === 'range') {
                if (this._isPageInRange(p, customRange)) {
                    targetPages.push(p);
                }
            }
        }
        
        targetPages.forEach(p => {
            const pageWrap = this.viewer.container.querySelector(`.page-wrap[data-page-num="${p}"]`);
            if (pageWrap) {
                this.addItemToPage({
                    pageWrap,
                    pageNum: p,
                    x: sourceItem.x,
                    y: sourceItem.y,
                    width: sourceItem.width,
                    height: sourceItem.height,
                    rotation: sourceItem.rotation,
                    dataUrl: sourceItem.dataUrl,
                    type: sourceItem.type,
                    repeatId,
                    isRepeatSource: false
                });
            }
        });
        
        if (window.showToast) {
            window.showToast(`Repeated on ${targetPages.length} other page(s)`);
        }
    }
    
    _clearRepeat(sourceItem) {
        if (!sourceItem.repeatId) return;
        this._clearRepeatClones(sourceItem.repeatId, sourceItem.id);
        sourceItem.repeatId = null;
        sourceItem.isRepeatSource = false;
        sourceItem.element.removeAttribute('data-repeat-id');
        sourceItem.element.classList.remove('repeat-source');
        if (window.showToast) showToast('Removed repeats from other pages');
    }
    
    _clearRepeatClones(repeatId, sourceItemId) {
        const clones = this.placedItems.filter(i => i.repeatId === repeatId && i.id !== sourceItemId);
        clones.forEach(clone => {
            if (clone.element.parentElement) {
                clone.element.parentElement.removeChild(clone.element);
            }
        });
        this.placedItems = this.placedItems.filter(i => !(i.repeatId === repeatId && i.id !== sourceItemId));
    }
    
    // Synchronize position, size, rotation to all cloned instances
    _syncRepeats(sourceItem) {
        if (!sourceItem.repeatId) return;
        const clones = this.placedItems.filter(i => i.repeatId === sourceItem.repeatId && i.id !== sourceItem.id);
        clones.forEach(clone => {
            clone.x = sourceItem.x;
            clone.y = sourceItem.y;
            clone.width = sourceItem.width;
            clone.height = sourceItem.height;
            clone.rotation = sourceItem.rotation;
            
            clone.element.style.left = `${sourceItem.x}px`;
            clone.element.style.top = `${sourceItem.y}px`;
            clone.element.style.width = `${sourceItem.width}px`;
            clone.element.style.height = `${sourceItem.height}px`;
            clone.element.style.transform = `rotate(${sourceItem.rotation}deg)`;
        });
    }
    
    _isPageInRange(page, rangeStr) {
        if (!rangeStr) return false;
        const parts = rangeStr.split(',');
        for (const part of parts) {
            const clean = part.trim();
            if (clean.includes('-')) {
                const [start, end] = clean.split('-').map(Number);
                if (page >= start && page <= end) return true;
            } else {
                if (parseInt(clean, 10) === page) return true;
            }
        }
        return false;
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
    
    getItemsForEmbedding() {
        return this.placedItems.map(item => {
            const pageCanvas = item.pageWrap.querySelector('canvas.page');
            const canvasW = pageCanvas.offsetWidth || pageCanvas.width;
            const canvasH = pageCanvas.offsetHeight || pageCanvas.height;
            
            return {
                pageNum: item.pageNum,
                normX: item.x / canvasW,
                normY: item.y / canvasH,
                normWidth: item.width / canvasW,
                normHeight: item.height / canvasH,
                rotation: item.rotation || 0,
                dataUrl: item.dataUrl,
                type: item.type
            };
        });
    }

    getSignaturesForEmbedding() {
        return this.getItemsForEmbedding();
    }
}

window.PDFSigner = PDFSigner;
