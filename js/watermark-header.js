/**
 * Header / Letterhead Template Manager (Sign-Style, Sinks Into/Behind PDF Text)
 * Manages saved Header/Letterhead/Watermark-in-middle image uploads, white-paper
 * transparency cleanup, IndexedDB + localStorage persistence, and layer blending.
 */
class WatermarkHeaderManager {
    constructor(viewer, textEditor, options = {}) {
        this.viewer = viewer;
        this.textEditor = textEditor;
        this.signer = options.signer || null;
        this.historyManager = options.historyManager || null;
        this.onStateChange = options.onStateChange || (() => {});
        this.onTemplatesChange = options.onTemplatesChange || (() => {});

        this.isOpen = false;
        this.tplDraft = {
            name: 'Header',
            originalDataUrl: null,
            transparentDataUrl: null,
            bgMode: 'transparent', // 'transparent' | 'original'
            aspectRatio: 0.71,
            opacity: 1.0,
            layerMode: 'scanned-low-opacity' // Default Multiply so full watermark shows through white table cells while keeping text sharp on top
        };
        this.savedTemplates = this._loadLocalSavedTemplates();
        this._dbPromise = null;
    }

    setHistoryManager(hm) {
        this.historyManager = hm;
    }

    setSigner(signer) {
        this.signer = signer;
    }

    open() {}
    close() {}
    toggle() {}

    _openDb() {
        if (this._dbPromise) return this._dbPromise;
        if (!('indexedDB' in window)) {
            this._dbPromise = Promise.resolve(null);
            return this._dbPromise;
        }
        this._dbPromise = new Promise((resolve) => {
            try {
                const req = indexedDB.open('dts_pdf_studio_db', 1);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains('saved_headers')) {
                        db.createObjectStore('saved_headers', { keyPath: 'id' });
                    }
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
            } catch (e) {
                resolve(null);
            }
        });
        return this._dbPromise;
    }

    async initPersistence() {
        const db = await this._openDb();
        if (!db) return this.savedTemplates;

        try {
            const dbItems = await new Promise((resolve) => {
                const tx = db.transaction('saved_headers', 'readonly');
                const store = tx.objectStore('saved_headers');
                const req = store.getAll();
                req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
                req.onerror = () => resolve([]);
            });

            if (dbItems.length > 0) {
                // Sort newest first
                dbItems.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
                const seen = new Set(dbItems.map(t => t.dataUrl));
                for (const localItem of this.savedTemplates) {
                    if (localItem.dataUrl && !seen.has(localItem.dataUrl)) {
                        dbItems.push(localItem);
                    }
                }
                this.savedTemplates = dbItems.slice(0, 12);
                this.onTemplatesChange(this.savedTemplates);
            } else if (this.savedTemplates.length > 0) {
                // Migrate legacy localStorage entries into IndexedDB
                await this._persistSavedTemplates();
            }
        } catch (e) {
            console.warn('IndexedDB header load failed, using fallback:', e);
        }
        return this.savedTemplates;
    }

    _loadLocalSavedTemplates() {
        try {
            const raw = localStorage.getItem('dts_saved_templates') || sessionStorage.getItem('dts_saved_templates');
            const arr = raw ? JSON.parse(raw) : [];
            return Array.isArray(arr) ? arr : [];
        } catch (e) {
            return [];
        }
    }

    async _persistSavedTemplates() {
        const trimmed = this.savedTemplates.slice(0, 12);
        this.savedTemplates = trimmed;

        // 1. Primary durable IndexedDB persistence (handles high-res multi-MB letterheads reliably)
        const db = await this._openDb();
        if (db) {
            try {
                await new Promise((resolve, reject) => {
                    const tx = db.transaction('saved_headers', 'readwrite');
                    const store = tx.objectStore('saved_headers');
                    store.clear();
                    trimmed.forEach((item, idx) => {
                        store.put(Object.assign({}, item, { savedAt: item.savedAt || (Date.now() - idx) }));
                    });
                    tx.oncomplete = () => resolve(true);
                    tx.onerror = () => reject(tx.error);
                });
            } catch (e) {
                console.warn('Failed to persist headers in IndexedDB:', e);
            }
        }

        // 2. Best-effort mirror to localStorage when within quota (silent safety)
        try {
            const light = trimmed.map(t => ({
                id: t.id,
                name: t.name,
                dataUrl: t.dataUrl,
                aspectRatio: t.aspectRatio,
                savedAt: t.savedAt
            }));
            localStorage.setItem('dts_saved_templates', JSON.stringify(light));
            sessionStorage.setItem('dts_saved_templates', JSON.stringify(light));
        } catch (e) {
            // Large multi-MB headers exceed 5MB localStorage quota; IndexedDB holds them safely
        }

        this.onTemplatesChange(this.savedTemplates);
        return true;
    }

    hasSavedTemplate(dataUrl) {
        if (!dataUrl) return false;
        return this.savedTemplates.some(t => t.dataUrl === dataUrl || t.originalDataUrl === dataUrl);
    }

    async saveTemplateForFuture(spec) {
        if (!spec || !spec.dataUrl) return false;
        const cleanDataUrl = spec.dataUrl;
        const entry = {
            id: spec.id || ('tpl_' + Date.now()),
            name: spec.name || this.tplDraft.name || 'Saved Header',
            dataUrl: cleanDataUrl,
            originalDataUrl: spec.originalDataUrl || this.tplDraft.originalDataUrl || cleanDataUrl,
            aspectRatio: spec.aspectRatio || this.tplDraft.aspectRatio || 0.71,
            savedAt: Date.now()
        };
        this.savedTemplates = this.savedTemplates.filter(
            t => t.dataUrl !== cleanDataUrl && t.originalDataUrl !== cleanDataUrl
        );
        this.savedTemplates.unshift(entry);
        return await this._persistSavedTemplates();
    }

    async removeSavedTemplate(id) {
        this.savedTemplates = this.savedTemplates.filter(t => t.id !== id);
        return await this._persistSavedTemplates();
    }

    getActiveTemplateDataUrl() {
        if (this.tplDraft.bgMode === 'transparent' && this.tplDraft.transparentDataUrl) {
            return this.tplDraft.transparentDataUrl;
        }
        return this.tplDraft.originalDataUrl || this.tplDraft.transparentDataUrl;
    }

    selectSavedTemplate(tplOrUrl, aspectRatio = 0.71) {
        if (tplOrUrl && typeof tplOrUrl === 'object') {
            this.tplDraft.name = tplOrUrl.name || 'Saved Header';
            this.tplDraft.transparentDataUrl = tplOrUrl.dataUrl || null;
            this.tplDraft.originalDataUrl = tplOrUrl.originalDataUrl || tplOrUrl.dataUrl || null;
            this.tplDraft.aspectRatio = tplOrUrl.aspectRatio || aspectRatio;
        } else {
            this.tplDraft.originalDataUrl = tplOrUrl;
            this.tplDraft.transparentDataUrl = tplOrUrl;
            this.tplDraft.aspectRatio = aspectRatio;
        }
        this.onTemplatesChange(this.savedTemplates);
    }

    setBackgroundMode(bgMode) {
        this.tplDraft.bgMode = bgMode === 'original' ? 'original' : 'transparent';
        const url = this.getActiveTemplateDataUrl();
        if (this.signer && url) {
            if (this.signer.lastTemplate) {
                this.signer.lastTemplate.dataUrl = url;
            }
            const sel = this.signer.getSelectedItem();
            if (sel && sel.type === 'template') {
                this.signer.updateTemplateAppearance(sel, { dataUrl: url }, true);
            }
        }
    }

    setLayerMode(layerMode) {
        this.tplDraft.layerMode = layerMode === 'behind' ? 'behind' : 'scanned-low-opacity';
        if (this.signer) {
            const sel = this.signer.getSelectedItem();
            if (sel && sel.type === 'template') {
                this.signer.updateTemplateAppearance(sel, { layerMode: this.tplDraft.layerMode }, true);
            }
        }
    }

    setOpacity(opacity, recordHistory = false) {
        this.tplDraft.opacity = Math.max(0.05, Math.min(1, opacity));
        if (this.signer) {
            const sel = this.signer.getSelectedItem();
            if (sel && sel.type === 'template') {
                this.signer.updateTemplateAppearance(sel, { opacity: this.tplDraft.opacity }, recordHistory);
            }
        }
    }

    _createWhiteKnockoutPng(imgEl) {
        const w = imgEl.naturalWidth || imgEl.width || 1;
        const h = imgEl.naturalHeight || imgEl.height || 1;
        const maxDim = 1800;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));

        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(imgEl, 0, 0, cw, ch);

        const imgData = ctx.getImageData(0, 0, cw, ch);
        const data = imgData.data;
        // Remove pure/near-white paper background while preserving subtle center watermarks
        for (let i = 0; i < data.length; i += 4) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            const a = data[i + 3];
            if (a === 0) continue;
            const minC = Math.min(r, g, b);
            const maxC = Math.max(r, g, b);
            if (minC >= 244 && (maxC - minC) <= 14) {
                data[i + 3] = 0;
            } else if (minC >= 232 && (maxC - minC) <= 16) {
                const factor = (244 - minC) / 12;
                data[i + 3] = Math.round(a * Math.max(0, Math.min(1, factor)));
            }
        }
        ctx.putImageData(imgData, 0, 0);
        return canvas.toDataURL('image/png');
    }

    loadTemplateImageFile(file, optionsOrCallback = null) {
        if (!file || !file.type.startsWith('image/')) {
            alert('Please upload a PNG, JPG, JPEG, or WebP header image.');
            return;
        }
        let saveForFuture = true;
        let onReady = null;
        if (typeof optionsOrCallback === 'function') {
            onReady = optionsOrCallback;
        } else if (optionsOrCallback && typeof optionsOrCallback === 'object') {
            saveForFuture = optionsOrCallback.saveForFuture !== false;
            onReady = optionsOrCallback.onReady || null;
        }

        const reader = new FileReader();
        reader.onload = (e) => {
            const origUrl = e.target.result;
            const img = new Image();
            img.onload = async () => {
                const ar = (img.naturalWidth && img.naturalHeight) ? (img.naturalWidth / img.naturalHeight) : 0.71;
                const cleanUrl = this._createWhiteKnockoutPng(img);

                this.tplDraft.name = file.name || 'Header Template';
                this.tplDraft.originalDataUrl = origUrl;
                this.tplDraft.transparentDataUrl = cleanUrl;
                this.tplDraft.aspectRatio = ar;

                const activeUrl = this.getActiveTemplateDataUrl();
                if (saveForFuture) {
                    await this.saveTemplateForFuture({
                        name: this.tplDraft.name,
                        dataUrl: cleanUrl,
                        originalDataUrl: origUrl,
                        aspectRatio: ar
                    });
                }

                if (typeof onReady === 'function') {
                    onReady(activeUrl, ar, saveForFuture);
                } else if (window.showToast) {
                    window.showToast(saveForFuture ? 'Header saved! Click any page to place.' : 'Header ready! Click any page to place.');
                }
            };
            img.src = origUrl;
        };
        reader.readAsDataURL(file);
    }

    renderAllPages() {
        if (this.signer && this.signer.syncAllBehindVisuals) {
            this.signer.syncAllBehindVisuals();
        }
    }

    hasModifications() {
        return false;
    }

    getForEmbedding() {
        return { watermarks: [], headersFooters: [] };
    }

    exportState() {
        return { templates: true };
    }

    restoreState() {
        this.renderAllPages();
    }

    resetAll() {
        this.renderAllPages();
    }
}

window.WatermarkHeaderManager = WatermarkHeaderManager;
