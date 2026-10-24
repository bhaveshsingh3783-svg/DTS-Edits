/**
 * DTS Signature & Initials Creation Modal & Storage Controller
 * Supports: Both Full Signatures and Initials
 * Modes: Type (12 Cursive Google Fonts), Draw (Smooth Bezier), Upload (Paper Background Removal), Camera (WebRTC)
 */
class SignatureManager {
    constructor(options = {}) {
        this.onSelectSignature = options.onSelectSignature || (() => {});
        this.activeColor = '#000000';
        this.currentMode = 'signature'; // 'signature' or 'initials'
        this.savedSignatures = this._loadSaved('dts_saved_signatures');
        this.savedInitials = this._loadSaved('dts_saved_initials');
        this.webcamStream = null;
        
        this.signatureFonts = [
            { name: 'Stalemate', label: 'Stalemate' },
            { name: "'Over the Rainbow'", label: 'Over the Rainbow' },
            { name: "'Caveat'", label: 'Caveat' },
            { name: "'Cedarville Cursive'", label: 'Cedarville Cursive' },
            { name: "'Dancing Script'", label: 'Dancing Script' },
            { name: "'Give You Glory'", label: 'Give You Glory' },
            { name: "'Kristi'", label: 'Kristi' },
            { name: "'Mr De Haviland'", label: 'Mr De Haviland' },
            { name: "'Norican'", label: 'Norican' },
            { name: "'Reenie Beanie'", label: 'Reenie Beanie' },
            { name: "'Satisfy'", label: 'Satisfy' },
            { name: "'Zeyada'", label: 'Zeyada' }
        ];
        
        this._initElements();
        this._initEvents();
        this._renderDropdown();
    }
    
    _loadSaved(key) {
        try {
            const data = localStorage.getItem(key);
            if (data) return JSON.parse(data);
        } catch (e) {
            console.error('Failed to load from localStorage:', e);
        }
        return [];
    }
    
    _persistSaved(key, items) {
        try {
            localStorage.setItem(key, JSON.stringify(items));
        } catch (e) {
            console.error('Failed to save to localStorage:', e);
        }
    }
    
    _initElements() {
        this.modal = document.getElementById('createSignatureModal');
        this.modalTitle = document.getElementById('signatureModalTitle');
        this.nameInput = document.getElementById('signatureName');
        this.previewWrap = document.getElementById('signaturePreviewWrap');
        this.padCanvas = document.getElementById('signaturePadCanvas');
        this.clearPadBtn = document.getElementById('signaturePadClearBtn');
        this.saveCheck = document.getElementById('saveSignatureCheck');
        this.saveDrawnBtn = document.getElementById('saveDrawnSignatureBtn');
        
        this.fileInput = document.getElementById('signatureFileInput');
        this.uploadDropZone = document.getElementById('signatureUploadDropZone');
        this.uploadPreviewContainer = document.getElementById('uploadPreviewContainer');
        this.saveUploadedBtn = document.getElementById('saveUploadedSignatureBtn');
        this.changeUploadedImageBtn = document.getElementById('changeUploadedImageBtn');
        this.thresholdSlider = document.getElementById('uploadThresholdSlider');
        this.thresholdValueSpan = document.getElementById('uploadThresholdValue');
        
        this.versionCards = document.querySelectorAll('.signature-image-version-card');
        this.uploadedVersions = { original: null, transparentA: null, transparentB: null };
        this.selectedUploadVersion = 'transparentB';
        this.cachedRawImage = null;
        
        this.videoElem = document.getElementById('signatureCameraVideo');
        this.captureBtn = document.getElementById('signatureCameraCaptureBtn');
        this.cameraPreviewCanvas = document.getElementById('signatureCameraCanvas');
        this.saveCameraBtn = document.getElementById('saveCameraSignatureBtn');
        
        this.dropdownMenu = document.querySelector('.sign-opts .scrollable-entries');
        this.addSignatureBtn = document.getElementById('add-signature-link');
        this.addInitialsBtn = document.getElementById('add-initials-link');
        
        // Init drawing pad
        if (this.padCanvas) {
            this.pad = new SmoothSignaturePad(this.padCanvas, {
                strokeColor: this.activeColor,
                minWidth: 1.8,
                maxWidth: 4.0
            });
        }
    }
    
    _initEvents() {
        if (this.addSignatureBtn) {
            this.addSignatureBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.openModal('signature');
            });
        }
        
        if (this.addInitialsBtn) {
            this.addInitialsBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.openModal('initials');
            });
        }
        
        const closeBtns = this.modal.querySelectorAll('[data-dismiss="modal"]');
        closeBtns.forEach(btn => {
            btn.addEventListener('click', () => this.closeModal());
        });
        
        // Tab switching
        const tabs = this.modal.querySelectorAll('#signatureNavTabs a');
        tabs.forEach(tab => {
            tab.addEventListener('click', (e) => {
                e.preventDefault();
                tabs.forEach(t => t.parentElement.classList.remove('active'));
                tab.parentElement.classList.add('active');
                
                const target = tab.getAttribute('data-target');
                const panes = this.modal.querySelectorAll('#signatureTabContent .tab-pane');
                panes.forEach(p => p.classList.remove('active'));
                const activePane = this.modal.querySelector(target);
                if (activePane) activePane.classList.add('active');
                
                if (target === '#signature-camera') {
                    this._startCamera();
                } else {
                    this._stopCamera();
                }
            });
        });
        
        // Color pickers in all tabs
        const colorSwatches = this.modal.querySelectorAll('.signatureColorPicker i.fa-circle');
        colorSwatches.forEach(swatch => {
            swatch.addEventListener('click', () => {
                const parent = swatch.closest('.signatureColorPicker');
                parent.querySelectorAll('i.fa-circle').forEach(s => s.classList.remove('active'));
                swatch.classList.add('active');
                
                this.activeColor = swatch.style.color || '#000000';
                if (this.pad) this.pad.setStrokeColor(this.activeColor);
                this._updateTypePreviews();
            });
        });
        
        // Type tab input changes
        if (this.nameInput) {
            this.nameInput.addEventListener('input', () => this._updateTypePreviews());
        }
        
        // Clear draw pad
        if (this.clearPadBtn) {
            this.clearPadBtn.addEventListener('click', (e) => {
                e.preventDefault();
                if (this.pad) this.pad.clear();
            });
        }
        
        // Save drawn signature
        if (this.saveDrawnBtn) {
            this.saveDrawnBtn.addEventListener('click', () => {
                if (!this.pad || this.pad.isEmpty()) {
                    alert('Please sign on the pad first.');
                    return;
                }
                const dataUrl = this.pad.toTrimmedDataURL();
                if (dataUrl) this._finalizeSignature(dataUrl);
            });
        }
        
        // Upload image input
        if (this.fileInput) {
            this.fileInput.addEventListener('change', (e) => {
                if (e.target.files && e.target.files[0]) {
                    this._processUploadedFile(e.target.files[0]);
                }
            });
        }
        
        // Upload drag-and-drop
        if (this.uploadDropZone) {
            this.uploadDropZone.addEventListener('dragover', (e) => {
                e.preventDefault();
                this.uploadDropZone.classList.add('drag-over');
            });
            this.uploadDropZone.addEventListener('dragleave', () => {
                this.uploadDropZone.classList.remove('drag-over');
            });
            this.uploadDropZone.addEventListener('drop', (e) => {
                e.preventDefault();
                this.uploadDropZone.classList.remove('drag-over');
                if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                    this._processUploadedFile(e.dataTransfer.files[0]);
                }
            });
            this.uploadDropZone.addEventListener('click', () => {
                this.fileInput.click();
            });
        }
        
        // Version card selection
        if (this.versionCards) {
            this.versionCards.forEach(card => {
                card.addEventListener('click', () => {
                    const version = card.getAttribute('data-version');
                    this._selectUploadVersion(version);
                });
            });
        }

        // Change uploaded image button
        if (this.changeUploadedImageBtn) {
            this.changeUploadedImageBtn.addEventListener('click', () => {
                this.uploadPreviewContainer.style.display = 'none';
                this.uploadDropZone.style.display = 'block';
                this.fileInput.value = '';
                this.fileInput.click();
            });
        }

        // Threshold sensitivity slider
        if (this.thresholdSlider) {
            this.thresholdSlider.addEventListener('input', (e) => {
                const val = parseInt(e.target.value, 10);
                if (this.thresholdValueSpan) this.thresholdValueSpan.textContent = val;
                this._regenerateTransparentB(val);
            });
        }

        // Save uploaded signature
        if (this.saveUploadedBtn) {
            this.saveUploadedBtn.addEventListener('click', () => {
                const activeDataUrl = this.uploadedVersions[this.selectedUploadVersion];
                if (!activeDataUrl) {
                    alert('Please upload an image first.');
                    return;
                }
                this._finalizeSignature(activeDataUrl);
            });
        }
        
        // Camera capture
        if (this.captureBtn) {
            this.captureBtn.addEventListener('click', () => this._captureCameraFrame());
        }
        
        // Save camera signature
        if (this.saveCameraBtn) {
            this.saveCameraBtn.addEventListener('click', () => {
                if (!this._cameraDataUrl) {
                    alert('Please capture a signature photo first.');
                    return;
                }
                this._finalizeSignature(this._cameraDataUrl);
            });
        }
    }
    
    openModal(mode = 'signature') {
        this.currentMode = mode;
        if (this.modalTitle) {
            this.modalTitle.textContent = mode === 'initials' ? 'Create Initials' : 'Create Signature';
        }
        
        if (this.nameInput) {
            this.nameInput.value = mode === 'initials' ? 'AA' : 'Alex Appleseed';
        }
        
        this.modal.style.display = 'flex';
        this._updateTypePreviews();
        if (this.pad) this.pad.clear();
    }
    
    closeModal() {
        this.modal.style.display = 'none';
        this._stopCamera();
    }
    
    _updateTypePreviews() {
        if (!this.previewWrap) return;
        const text = (this.nameInput && this.nameInput.value.trim()) || (this.currentMode === 'initials' ? 'AA' : 'Alex Appleseed');
        this.previewWrap.innerHTML = '';
        
        this.signatureFonts.forEach((font, idx) => {
            const preview = document.createElement('div');
            preview.className = 'signaturePreview' + (idx === 0 ? ' first' : '');
            preview.style.fontFamily = font.name;
            preview.style.color = this.activeColor;
            preview.textContent = text;
            
            preview.addEventListener('click', () => {
                const dataUrl = this._renderTextToDataUrl(text, font.name, this.activeColor);
                this._finalizeSignature(dataUrl);
            });
            
            this.previewWrap.appendChild(preview);
        });
    }
    
    _renderTextToDataUrl(text, fontFamily, color) {
        const canvas = document.createElement('canvas');
        canvas.width = 1200;
        canvas.height = 360;
        const ctx = canvas.getContext('2d');
        
        ctx.fillStyle = color;
        ctx.font = `90px ${fontFamily}`;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        
        ctx.fillText(text, canvas.width / 2, canvas.height / 2);
        return SmoothSignaturePad.trimCanvas(canvas);
    }
    
    _selectUploadVersion(version) {
        this.selectedUploadVersion = version;
        if (this.versionCards) {
            this.versionCards.forEach(card => {
                if (card.getAttribute('data-version') === version) {
                    card.classList.add('active');
                } else {
                    card.classList.remove('active');
                }
            });
        }
    }

    /**
     * DTS Image Signature Processor: Generates Original, Transparent A, and Transparent B versions
     */
    _processUploadedFile(file) {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                this.cachedRawImage = img;
                if (this.uploadDropZone) this.uploadDropZone.style.display = 'none';
                if (this.uploadPreviewContainer) this.uploadPreviewContainer.style.display = 'block';

                const initialThreshold = this.thresholdSlider ? parseInt(this.thresholdSlider.value, 10) : 185;
                this._generateAllVersions(img, initialThreshold);
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    }

    _generateAllVersions(img, threshold = 185) {
        const maxDim = 1200;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
            if (w > h) {
                h = Math.round((h * maxDim) / w);
                w = maxDim;
            } else {
                w = Math.round((w * maxDim) / h);
                h = maxDim;
            }
        }

        // 1. Version 1: Original (scaled & trimmed of whitespace)
        const origCanvas = document.createElement('canvas');
        origCanvas.width = w;
        origCanvas.height = h;
        const origCtx = origCanvas.getContext('2d');
        origCtx.drawImage(img, 0, 0, w, h);
        const origDataUrl = origCanvas.toDataURL('image/png');
        this.uploadedVersions.original = origDataUrl;
        const origImgEl = document.querySelector('#signatureImageOriginal .version-preview-img');
        if (origImgEl) origImgEl.src = origDataUrl;

        // 2. Version 2: Transparent A (Pure White / Light Paper Knockout)
        const transACanvas = document.createElement('canvas');
        transACanvas.width = w;
        transACanvas.height = h;
        const transACtx = transACanvas.getContext('2d');
        transACtx.drawImage(img, 0, 0, w, h);
        const imgDataA = transACtx.getImageData(0, 0, w, h);
        const dataA = imgDataA.data;

        for (let i = 0; i < dataA.length; i += 4) {
            const r = dataA[i];
            const g = dataA[i + 1];
            const b = dataA[i + 2];
            // Pure white or bright paper knockout
            if (r > 215 && g > 215 && b > 215) {
                dataA[i + 3] = 0;
            }
        }
        transACtx.putImageData(imgDataA, 0, 0);
        const trimmedDataA = SmoothSignaturePad.trimCanvas(transACanvas) || transACanvas.toDataURL('image/png');
        this.uploadedVersions.transparentA = trimmedDataA;
        const transAImgEl = document.querySelector('#signatureImageOptimized0 .version-preview-img');
        if (transAImgEl) transAImgEl.src = trimmedDataA;

        // 3. Version 3: Transparent B (BT.601 Adaptive Luminance Knockout + Ink Boost)
        this._regenerateTransparentB(threshold, w, h);

        // Select Transparent B by default
        this._selectUploadVersion('transparentB');
    }

    _regenerateTransparentB(threshold = 185, customW, customH) {
        if (!this.cachedRawImage) return;
        const img = this.cachedRawImage;

        const maxDim = 1200;
        let w = customW || img.width;
        let h = customH || img.height;
        if (!customW) {
            if (w > maxDim || h > maxDim) {
                if (w > h) {
                    h = Math.round((h * maxDim) / w);
                    w = maxDim;
                } else {
                    w = Math.round((w * maxDim) / h);
                    h = maxDim;
                }
            }
        }

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);

        const imgData = ctx.getImageData(0, 0, w, h);
        const data = imgData.data;

        for (let i = 0; i < data.length; i += 4) {
            // ITU-R BT.601 luminance
            const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            if (lum > threshold) {
                data[i + 3] = 0; // Transparent
            } else if (lum > threshold - 45) {
                // Feather edge
                const alpha = (threshold - lum) / 45;
                data[i + 3] = Math.round(data[i + 3] * alpha);
            } else {
                // Boost ink contrast
                data[i] = Math.max(0, data[i] - 25);
                data[i + 1] = Math.max(0, data[i + 1] - 25);
                data[i + 2] = Math.max(0, data[i + 2] - 25);
            }
        }
        ctx.putImageData(imgData, 0, 0);

        const trimmedDataB = SmoothSignaturePad.trimCanvas(canvas) || canvas.toDataURL('image/png');
        this.uploadedVersions.transparentB = trimmedDataB;
        const transBImgEl = document.querySelector('#signatureImageOptimized1 .version-preview-img');
        if (transBImgEl) transBImgEl.src = trimmedDataB;
    }
    
    async _startCamera() {
        try {
            this.webcamStream = await navigator.mediaDevices.getUserMedia({
                video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }
            });
            this.videoElem.srcObject = this.webcamStream;
            this.videoElem.play();
            document.getElementById('cameraStatusNotice').textContent = "Hold your signed paper in front of the camera:";
        } catch (err) {
            console.error('Camera access error:', err);
            document.getElementById('cameraStatusNotice').textContent = "Camera access denied or unavailable: " + err.message;
        }
    }
    
    _stopCamera() {
        if (this.webcamStream) {
            this.webcamStream.getTracks().forEach(track => track.stop());
            this.webcamStream = null;
        }
    }
    
    _captureCameraFrame() {
        if (!this.webcamStream) return;
        const canvas = this.cameraPreviewCanvas;
        canvas.width = this.videoElem.videoWidth || 640;
        canvas.height = this.videoElem.videoHeight || 480;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(this.videoElem, 0, 0, canvas.width, canvas.height);
        
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = imgData.data;
        for (let i = 0; i < data.length; i += 4) {
            const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            if (lum > 160) {
                data[i + 3] = 0;
            } else {
                data[i] = 20;
                data[i + 1] = 20;
                data[i + 2] = 20;
                data[i + 3] = 255;
            }
        }
        ctx.putImageData(imgData, 0, 0);
        
        this._cameraDataUrl = SmoothSignaturePad.trimCanvas(canvas);
        document.getElementById('cameraPreviewWrap').style.display = 'block';
    }
    
    _finalizeSignature(dataUrl) {
        const isInitials = this.currentMode === 'initials';
        const targetArray = isInitials ? this.savedInitials : this.savedSignatures;
        const storageKey = isInitials ? 'dts_saved_initials' : 'dts_saved_signatures';
        
        if (this.saveCheck && this.saveCheck.checked) {
            // Remove existing instance if identical to bring to top
            const existingIdx = targetArray.indexOf(dataUrl);
            if (existingIdx !== -1) {
                targetArray.splice(existingIdx, 1);
            }
            // Save unlimited signatures to localStorage
            targetArray.unshift(dataUrl);
            this._persistSaved(storageKey, targetArray);
            this._renderDropdown();
        }
        
        this.closeModal();
        this.onSelectSignature(dataUrl, isInitials ? 'initials' : 'signature');
    }
    
    _renderDropdown() {
        if (!this.dropdownMenu) return;
        this.dropdownMenu.innerHTML = '';
        
        // Section: Signatures
        const sigHeader = document.createElement('li');
        sigHeader.className = 'dropdown-section-title';
        sigHeader.textContent = 'Signatures';
        this.dropdownMenu.appendChild(sigHeader);
        
        if (this.savedSignatures.length === 0) {
            const empty = document.createElement('li');
            empty.className = 'sign-entry empty';
            empty.innerHTML = `<span class="empty-text">No signatures yet</span>`;
            this.dropdownMenu.appendChild(empty);
        } else {
            this.savedSignatures.forEach((dataUrl, idx) => {
                const li = document.createElement('li');
                li.className = 'sign-entry';
                li.innerHTML = `
                    <a href="javascript://"><img src="${dataUrl}" alt="Sig ${idx + 1}"></a>
                    <span class="sign-entry-delete" title="Delete">×</span>
                `;
                li.querySelector('a').addEventListener('click', (e) => {
                    e.preventDefault();
                    this.onSelectSignature(dataUrl, 'signature');
                });
                li.querySelector('.sign-entry-delete').addEventListener('click', (e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    this.savedSignatures.splice(idx, 1);
                    this._persistSaved('dts_saved_signatures', this.savedSignatures);
                    this._renderDropdown();
                    if (window.showToast) window.showToast('Signature removed');
                });
                this.dropdownMenu.appendChild(li);
            });
        }
        
        // Section: Initials
        const initHeader = document.createElement('li');
        initHeader.className = 'dropdown-section-title';
        initHeader.textContent = 'Initials';
        this.dropdownMenu.appendChild(initHeader);
        
        if (this.savedInitials.length === 0) {
            const empty = document.createElement('li');
            empty.className = 'sign-entry empty';
            empty.innerHTML = `<span class="empty-text">No initials yet</span>`;
            this.dropdownMenu.appendChild(empty);
        } else {
            this.savedInitials.forEach((dataUrl, idx) => {
                const li = document.createElement('li');
                li.className = 'sign-entry initials-chip';
                li.innerHTML = `
                    <a href="javascript://"><img src="${dataUrl}" alt="Initials ${idx + 1}"></a>
                    <span class="sign-entry-delete" title="Delete">×</span>
                `;
                li.querySelector('a').addEventListener('click', (e) => {
                    e.preventDefault();
                    this.onSelectSignature(dataUrl, 'initials');
                });
                li.querySelector('.sign-entry-delete').addEventListener('click', (e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    this.savedInitials.splice(idx, 1);
                    this._persistSaved('dts_saved_initials', this.savedInitials);
                    this._renderDropdown();
                    if (window.showToast) window.showToast('Initials removed');
                });
                this.dropdownMenu.appendChild(li);
            });
        }
    }
}

window.SignatureManager = SignatureManager;
