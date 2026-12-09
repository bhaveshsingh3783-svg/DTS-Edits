/**
 * DTS PDF Studio Application Master Controller
 * Integrates Viewer, Independent Multi-Page Signer, Signature Modal, Text Editor,
 * Watermark & Header Studio, Undo/Redo History, PDF-to-Images, Images-to-PDF,
 * and the Post-Save Workflow Hub.
 */
document.addEventListener('DOMContentLoaded', async () => {
    // Toast notification utility
    window.showToast = function(msg, duration = 3500) {
        let toast = document.getElementById('appToast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'appToast';
            toast.className = 'app-toast';
            document.body.appendChild(toast);
        }
        toast.textContent = msg;
        toast.classList.add('visible');
        clearTimeout(window._toastTimer);
        window._toastTimer = setTimeout(() => {
            toast.classList.remove('visible');
        }, duration);
    };

    // Views & Navigation Elements
    const uploadView = document.getElementById('uploadView');
    const editorView = document.getElementById('editorView');
    const saveSuccessView = document.getElementById('saveSuccessView');
    const pdfToImageView = document.getElementById('pdfToImageView');
    const imageToPdfView = document.getElementById('imageToPdfView');

    const navEditorBtn = document.getElementById('navEditorBtn');
    const navPdfToImgBtn = document.getElementById('navPdfToImgBtn');
    const navImgToPdfBtn = document.getElementById('navImgToPdfBtn');

    const pdfContainer = document.getElementById('edit-pages');
    const filePicker = document.getElementById('mainPdfFileInput');
    const blankDocBtn = document.getElementById('startBlankDocBtn');
    const savePdfBtn = document.getElementById('save-pdf-btn');
    const signDropdownBtnGroup = document.getElementById('signDropdownBtnGroup');
    const signToolBtn = signDropdownBtnGroup.querySelector('button[data-tool="sign"]');

    let originalPdfBytes = null;
    let originalFilename = 'document.pdf';
    let lastSavedPdfBytes = null;
    let lastSavedFilename = 'document-modified.pdf';
    let activeLoadToken = 0;

    // =========================================================================
    // 1. Core History, Viewer, Signer, Text Editor & Watermark/Header Studio
    // =========================================================================
    const historyManager = new HistoryManager();

    const viewer = new PDFViewer(pdfContainer, {
        sidebar: document.getElementById('navigationSidePanel'),
        onPageClick: () => {},
        onZoom: (scale) => {
            const zoomLabel = document.getElementById('zoomPercentLabel');
            if (zoomLabel) zoomLabel.textContent = `${Math.round(scale * 100)}%`;
            signer.relayoutAllItems();
            watermarkHeader.renderAllPages();
            if (textEditor) textEditor.relayoutAllItems();
        },
        onPageChange: (curPage, totalPages) => {
            const input = document.getElementById('currentPageInput');
            const totalEl = document.getElementById('totalPagesLabel');
            if (input) {
                input.max = String(totalPages || 1);
                input.value = String(curPage || 1);
            }
            if (totalEl) totalEl.textContent = String(totalPages || 1);
        }
    });

    const signer = new PDFSigner(viewer, {
        historyManager,
        onSelectionChange: (item) => updateSignatureContextBar(item),
        onItemsChange: () => updateSignatureContextBar(signer.getSelectedItem()),
        onOpenApplyPagesModal: (sourceItem) => openApplyPagesModal(sourceItem)
    });

    const textEditor = new PDFTextEditor(viewer, signer);
    textEditor.setHistoryManager(historyManager);

    const watermarkHeader = new WatermarkHeaderManager(viewer, textEditor, {
        signer,
        historyManager
    });

    historyManager.registerProviders({
        signer,
        textEditor,
        watermarkHeader
    });

    watermarkHeader.initPersistence().then(() => {
        renderSavedTemplatesDropdown(watermarkHeader.savedTemplates);
    });

    viewer.onPageClick = (pageWrap, e) => {
        if (textEditor.isActive) {
            textEditor.handlePageClickForNewText(pageWrap, e);
        } else {
            signer.handlePageClick(pageWrap, e);
        }
    };

    const sigManager = new SignatureManager({
        onSelectSignature: (dataUrl, type = 'signature') => {
            textEditor.deactivateTextMode();
            signer.setSignature(dataUrl, type);
            signDropdownBtnGroup.classList.remove('open');
            updateSignatureContextBar(signer.getSelectedItem());
        }
    });

    // =========================================================================
    // 2. Lightbox Modal (Shared by PDF-to-Images & Images-to-PDF)
    // =========================================================================
    let lightboxItems = [];
    let lightboxIndex = 0;

    function openLightbox(items, startIndex = 0) {
        if (!items || items.length === 0) return;
        lightboxItems = items;
        lightboxIndex = Math.max(0, Math.min(items.length - 1, startIndex));
        renderLightboxFrame();
        document.getElementById('mediaLightboxModal').style.display = 'flex';
    }

    function closeLightbox() {
        document.getElementById('mediaLightboxModal').style.display = 'none';
    }

    function renderLightboxFrame() {
        const cur = lightboxItems[lightboxIndex];
        if (!cur) return;
        document.getElementById('lightboxImage').src = cur.src;
        document.getElementById('lightboxTitle').textContent = cur.title || `Image ${lightboxIndex + 1}`;
        document.getElementById('lightboxMeta').textContent = cur.meta ? `(${cur.meta})` : '';
        document.getElementById('lightboxPrevBtn').style.display = lightboxItems.length > 1 ? 'flex' : 'none';
        document.getElementById('lightboxNextBtn').style.display = lightboxItems.length > 1 ? 'flex' : 'none';
    }

    document.getElementById('lightboxCloseBtn').addEventListener('click', closeLightbox);
    document.getElementById('mediaLightboxModal').addEventListener('click', (e) => {
        if (e.target.id === 'mediaLightboxModal') closeLightbox();
    });
    document.getElementById('lightboxPrevBtn').addEventListener('click', () => {
        lightboxIndex = (lightboxIndex - 1 + lightboxItems.length) % lightboxItems.length;
        renderLightboxFrame();
    });
    document.getElementById('lightboxNextBtn').addEventListener('click', () => {
        lightboxIndex = (lightboxIndex + 1) % lightboxItems.length;
        renderLightboxFrame();
    });

    // =========================================================================
    // 3. Converters Initialization & Workflow Integration
    // =========================================================================
    const pdfToImage = new PDFToImageConverter({
        onOpenLightbox: openLightbox,
        onBackToEditor: () => {
            if (originalPdfBytes) {
                switchView('editor');
            } else {
                switchView('upload');
            }
        },
        onGoToImageToPdf: async (convertedItems, sourceFilename) => {
            await imageToPdf.loadFromConvertedImages(convertedItems, sourceFilename);
            await switchView('image-to-pdf');
        }
    });

    const imageToPdf = new ImageToPdfConverter({
        onOpenLightbox: openLightbox,
        onOpenInEditor: async (pdfBytes, filename) => {
            await loadPdfData(pdfBytes, filename);
        }
    });

    window.viewer = viewer;
    window.signer = signer;
    window.sigManager = sigManager;
    window.textEditor = textEditor;
    window.watermarkHeader = watermarkHeader;
    window.historyManager = historyManager;
    window.pdfToImage = pdfToImage;
    window.imageToPdf = imageToPdf;

    // =========================================================================
    // 4. Unified View Switcher
    // =========================================================================
    function setActiveNavTab(navName) {
        document.querySelectorAll('.header-nav-tab').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-nav') === navName);
        });
    }

    function hideAllMainViews() {
        uploadView.style.display = 'none';
        editorView.style.display = 'none';
        saveSuccessView.style.display = 'none';
        pdfToImageView.style.display = 'none';
        imageToPdfView.style.display = 'none';
    }

    async function buildCurrentEditedPdfBytes() {
        if (!originalPdfBytes) return null;
        const signatures = signer.getItemsForEmbedding();
        const behindTemplates = signer.getBehindTemplatesForEmbedding();
        const textItems = await textEditor.getTextItemsForEmbedding();
        const { watermarks, headersFooters } = watermarkHeader.getForEmbedding();
        const allWatermarks = [...watermarks, ...behindTemplates];
        const hasEdits = signatures.length > 0 || textItems.length > 0 || allWatermarks.length > 0 || headersFooters.length > 0;
        if (!hasEdits) {
            return { bytes: new Uint8Array(originalPdfBytes), edited: false };
        }
        const bytes = await PDFEmbedder.embedAllAndSave(originalPdfBytes, {
            items: [...signatures, ...textItems],
            watermarks: allWatermarks,
            headersFooters
        });
        return { bytes, edited: true };
    }

    async function switchView(viewName, options = {}) {
        hideAllMainViews();
        if (textEditor) textEditor.deselectAll();

        if (viewName === 'upload') {
            uploadView.style.display = 'block';
            setActiveNavTab('editor');
        } else if (viewName === 'editor') {
            if (!originalPdfBytes) {
                uploadView.style.display = 'block';
                setActiveNavTab('editor');
                return;
            }
            editorView.style.display = 'block';
            setActiveNavTab('editor');
            signer.relayoutAllItems();
            watermarkHeader.renderAllPages();
            textEditor.relayoutAllItems();
        } else if (viewName === 'save-success') {
            saveSuccessView.style.display = 'block';
            setActiveNavTab('editor');
        } else if (viewName === 'pdf-to-image') {
            pdfToImageView.style.display = 'block';
            setActiveNavTab('pdf-to-image');

            const backBtn = document.getElementById('p2iBackToEditorBtn');
            if (backBtn) backBtn.style.display = originalPdfBytes ? 'inline-flex' : 'none';

            if (options.useSaved && lastSavedPdfBytes) {
                await pdfToImage.loadFromBytes(lastSavedPdfBytes, lastSavedFilename, 'Saved Edited PDF');
            } else if (!options.skipAutoLoad && originalPdfBytes) {
                showToast('Preparing current PDF (preserving all edits) for image conversion...');
                const built = await buildCurrentEditedPdfBytes();
                if (built) {
                    const label = built.edited ? 'Current Edited PDF (All Edits Included)' : 'Current Open PDF';
                    const name = built.edited
                        ? originalFilename.replace(/\.pdf$/i, '') + '-edited.pdf'
                        : originalFilename;
                    await pdfToImage.loadFromBytes(built.bytes, name, label);
                }
            }
        } else if (viewName === 'image-to-pdf') {
            imageToPdfView.style.display = 'block';
            setActiveNavTab('image-to-pdf');
        }
    }

    if (navEditorBtn) navEditorBtn.addEventListener('click', () => switchView('editor'));
    if (navPdfToImgBtn) navPdfToImgBtn.addEventListener('click', () => switchView('pdf-to-image'));
    if (navImgToPdfBtn) navImgToPdfBtn.addEventListener('click', () => switchView('image-to-pdf'));

    const landingPdfToImgBtn = document.getElementById('landingPdfToImgBtn');
    const landingImgToPdfBtn = document.getElementById('landingImgToPdfBtn');
    if (landingPdfToImgBtn) landingPdfToImgBtn.addEventListener('click', () => switchView('pdf-to-image'));
    if (landingImgToPdfBtn) landingImgToPdfBtn.addEventListener('click', () => switchView('image-to-pdf'));

    const brandHomeLink = document.getElementById('brandHomeLink');
    if (brandHomeLink) {
        brandHomeLink.addEventListener('click', () => {
            if (originalPdfBytes) {
                switchView('editor');
            } else {
                switchView('upload');
            }
        });
    }

    // =========================================================================
    // 5. Toolbar Tools & Dropdown Management
    // =========================================================================
    const toolbarTextBtn = document.getElementById('toolbarTextBtn');
    const toolbarAddTextBtn = document.getElementById('toolbarAddTextBtn');
    const templateDropdownBtnGroup = document.getElementById('templateDropdownBtnGroup');
    const dateDropdownBtnGroup = document.getElementById('dateDropdownBtnGroup');
    const symbolDropdownBtnGroup = document.getElementById('symbolDropdownBtnGroup');
    const imagesDropdownBtnGroup = document.getElementById('imagesDropdownBtnGroup');

    function closeAllToolbarDropdowns() {
        if (signDropdownBtnGroup) signDropdownBtnGroup.classList.remove('open');
        if (templateDropdownBtnGroup) templateDropdownBtnGroup.classList.remove('open');
        if (dateDropdownBtnGroup) dateDropdownBtnGroup.classList.remove('open');
        if (symbolDropdownBtnGroup) symbolDropdownBtnGroup.classList.remove('open');
        if (imagesDropdownBtnGroup) imagesDropdownBtnGroup.classList.remove('open');
    }

    function setActiveToolBtn(activeBtn) {
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        if (activeBtn) activeBtn.classList.add('active');
    }

    if (toolbarTextBtn) {
        toolbarTextBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            setActiveToolBtn(toolbarTextBtn);
            signer.cancelPlacing();
            textEditor.activateTextMode();
            closeAllToolbarDropdowns();
        });
    }

    if (toolbarAddTextBtn) {
        toolbarAddTextBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            setActiveToolBtn(toolbarAddTextBtn);
            signer.cancelPlacing();
            textEditor.activateAddTextMode();
            closeAllToolbarDropdowns();
        });
    }

    signToolBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        textEditor.deactivateTextMode();
        setActiveToolBtn(signToolBtn);
        const wasOpen = signDropdownBtnGroup.classList.contains('open');
        closeAllToolbarDropdowns();
        if (!wasOpen) signDropdownBtnGroup.classList.add('open');
    });

    // Date Dropdown
    const dateToolBtn = dateDropdownBtnGroup ? dateDropdownBtnGroup.querySelector('button[data-tool="date"]') : null;
    const dateFormatList = document.getElementById('dateFormatList');

    if (dateFormatList) {
        const today = new Date();
        const formats = [
            today.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }),
            today.toLocaleDateString('en-US', { year: 'numeric', month: '2-digit', day: '2-digit' }),
            today.toISOString().split('T')[0],
            today.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
            today.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
        ];

        formats.forEach(fmt => {
            const li = document.createElement('li');
            li.className = 'date-format-item';
            li.textContent = fmt;
            li.addEventListener('click', (e) => {
                e.stopPropagation();
                signer.setItem({ type: 'date', content: fmt });
                dateDropdownBtnGroup.classList.remove('open');
            });
            dateFormatList.appendChild(li);
        });
    }

    if (dateToolBtn) {
        dateToolBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            textEditor.deactivateTextMode();
            setActiveToolBtn(dateToolBtn);
            const wasOpen = dateDropdownBtnGroup.classList.contains('open');
            closeAllToolbarDropdowns();
            if (!wasOpen) dateDropdownBtnGroup.classList.add('open');
        });
    }

    // Symbols Dropdown
    const symbolToolBtn = symbolDropdownBtnGroup ? symbolDropdownBtnGroup.querySelector('button[data-tool="symbol"]') : null;
    if (symbolToolBtn) {
        symbolToolBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            textEditor.deactivateTextMode();
            setActiveToolBtn(symbolToolBtn);
            const wasOpen = symbolDropdownBtnGroup.classList.contains('open');
            closeAllToolbarDropdowns();
            if (!wasOpen) symbolDropdownBtnGroup.classList.add('open');
        });
    }

    document.querySelectorAll('.symbol-choice-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const symbol = btn.getAttribute('data-symbol');
            signer.setItem({ type: 'symbol', content: symbol });
            if (symbolDropdownBtnGroup) symbolDropdownBtnGroup.classList.remove('open');
        });
    });

    // Images Dropdown
    const toolbarImageBtn = document.getElementById('toolbarImageBtn');
    const toolbarImageInput = document.getElementById('toolbarImageInput');
    const savedImagesList = document.getElementById('savedImagesList');
    const newImageUploadBtn = document.getElementById('newImageUploadBtn');

    let savedImages = [];
    try {
        const raw = localStorage.getItem('dts_saved_images');
        if (raw) savedImages = JSON.parse(raw);
    } catch (e) {
        console.error('Failed to parse saved images:', e);
    }

    function _persistImages() {
        try {
            localStorage.setItem('dts_saved_images', JSON.stringify(savedImages));
        } catch (err) {
            console.error('Failed to save images to localStorage:', err);
        }
    }

    function renderSavedImages() {
        if (!savedImagesList) return;
        savedImagesList.innerHTML = '';

        if (savedImages.length === 0) {
            const emptyLi = document.createElement('li');
            emptyLi.className = 'image-entry empty';
            emptyLi.innerHTML = `<span class="empty-text" style="padding: 8px 16px; color: #9ca3af; font-size: 13px;">No saved images yet</span>`;
            savedImagesList.appendChild(emptyLi);
            return;
        }

        savedImages.forEach((imgData, idx) => {
            const li = document.createElement('li');
            li.className = 'image-entry';
            li.innerHTML = `
                <div class="image-entry-preview">
                    <img src="${imgData}" alt="Image ${idx + 1}">
                </div>
                <span class="image-entry-delete" title="Delete">×</span>
            `;
            li.querySelector('.image-entry-preview').addEventListener('click', (e) => {
                e.preventDefault();
                signer.setItem({ type: 'image', dataUrl: imgData });
                if (imagesDropdownBtnGroup) imagesDropdownBtnGroup.classList.remove('open');
            });
            li.querySelector('.image-entry-delete').addEventListener('click', (e) => {
                e.stopPropagation();
                e.preventDefault();
                savedImages.splice(idx, 1);
                _persistImages();
                renderSavedImages();
                showToast('Image removed');
            });
            savedImagesList.appendChild(li);
        });
    }

    renderSavedImages();
    window.renderSavedImages = renderSavedImages;
    window.getSavedImages = () => savedImages;
    window.addSavedImage = (dataUrl) => {
        savedImages.unshift(dataUrl);
        _persistImages();
        renderSavedImages();
    };

    if (toolbarImageBtn && imagesDropdownBtnGroup) {
        toolbarImageBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            textEditor.deactivateTextMode();
            setActiveToolBtn(toolbarImageBtn);
            const wasOpen = imagesDropdownBtnGroup.classList.contains('open');
            closeAllToolbarDropdowns();
            if (!wasOpen) imagesDropdownBtnGroup.classList.add('open');
        });
    }

    if (newImageUploadBtn && toolbarImageInput) {
        newImageUploadBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            toolbarImageInput.click();
        });
    }

    if (toolbarImageInput) {
        toolbarImageInput.addEventListener('change', (e) => {
            if (e.target.files && e.target.files[0]) {
                const file = e.target.files[0];
                const reader = new FileReader();
                reader.onload = (readEvt) => {
                    const dataUrl = readEvt.target.result;
                    const existIdx = savedImages.indexOf(dataUrl);
                    if (existIdx !== -1) savedImages.splice(existIdx, 1);
                    savedImages.unshift(dataUrl);
                    _persistImages();
                    renderSavedImages();
                    signer.setItem({ type: 'image', dataUrl });
                    if (imagesDropdownBtnGroup) imagesDropdownBtnGroup.classList.remove('open');
                };
                reader.readAsDataURL(file);
                toolbarImageInput.value = '';
            }
        });
    }

    // Whiteout Tool
    const toolbarWhiteoutBtn = document.getElementById('toolbarWhiteoutBtn');
    if (toolbarWhiteoutBtn) {
        toolbarWhiteoutBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            textEditor.deactivateTextMode();
            setActiveToolBtn(toolbarWhiteoutBtn);
            closeAllToolbarDropdowns();
            signer.startWhiteoutMode();
        });
    }

    // Combined Header / Letterhead Dropdown (Exact Mirror of Sign; Sinks In Text)
    const toolbarTemplateBtn = document.getElementById('toolbarTemplateBtn');
    const savedTemplatesList = document.getElementById('savedTemplatesList');
    const ddUploadTemplateBtn = document.getElementById('ddUploadTemplateBtn');
    const ddTplQuickFileInput = document.getElementById('ddTplQuickFileInput');
    const saveHeaderFutureCheck = document.getElementById('saveHeaderFutureCheck');
    const ddTplOpacitySlider = document.getElementById('ddTplOpacitySlider');
    const ddTplOpacityVal = document.getElementById('ddTplOpacityVal');
    const ddTplFitFullBtn = document.getElementById('ddTplFitFullBtn');

    function syncHeaderBgPills(bgMode) {
        document.querySelectorAll('.dd-tpl-bg-btn').forEach(b => {
            b.classList.toggle('active', b.getAttribute('data-tpl-bg') === bgMode);
        });
    }

    function renderSavedTemplatesDropdown(savedList) {
        if (!savedTemplatesList) return;
        const list = savedList || watermarkHeader.savedTemplates || [];
        savedTemplatesList.innerHTML = '';

        if (list.length === 0) {
            const emptyLi = document.createElement('li');
            emptyLi.className = 'image-entry empty';
            emptyLi.innerHTML = `<span class="empty-text" style="padding: 8px 16px; color: #9ca3af; font-size: 13px;">No saved headers yet</span>`;
            savedTemplatesList.appendChild(emptyLi);
            return;
        }

        list.forEach((tpl, idx) => {
            const li = document.createElement('li');
            li.className = 'image-entry';
            const displayName = tpl.name || `Header ${idx + 1}`;
            li.innerHTML = `
                <div class="image-entry-preview" title="Click on page to place & adjust freely">
                    <span class="tpl-thumb-box"><img src="${tpl.dataUrl}" alt="Header ${idx + 1}"></span>
                    <span class="tpl-dd-meta">
                        <span class="tpl-dd-name">${displayName}</span>
                        <span class="tpl-dd-sub">Saved • Click to place</span>
                    </span>
                </div>
                <span class="image-entry-delete" title="Delete">&times;</span>
            `;
            li.querySelector('.image-entry-preview').addEventListener('click', (e) => {
                e.preventDefault();
                textEditor.deactivateTextMode();
                watermarkHeader.selectSavedTemplate(tpl, tpl.aspectRatio || 0.71);
                const activeUrl = watermarkHeader.getActiveTemplateDataUrl() || tpl.dataUrl;
                signer.setBehindTemplate(activeUrl, {
                    opacity: watermarkHeader.tplDraft.opacity,
                    layerMode: watermarkHeader.tplDraft.layerMode
                });
                closeAllToolbarDropdowns();
            });
            li.querySelector('.image-entry-delete').addEventListener('click', async (e) => {
                e.stopPropagation();
                e.preventDefault();
                await watermarkHeader.removeSavedTemplate(tpl.id);
                if (window.showToast) window.showToast('Header removed from saved list');
            });
            savedTemplatesList.appendChild(li);
        });
    }

    watermarkHeader.onTemplatesChange = renderSavedTemplatesDropdown;
    renderSavedTemplatesDropdown(watermarkHeader.savedTemplates);

    if (toolbarTemplateBtn && templateDropdownBtnGroup) {
        toolbarTemplateBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            textEditor.deactivateTextMode();
            setActiveToolBtn(toolbarTemplateBtn);
            const wasOpen = templateDropdownBtnGroup.classList.contains('open');
            closeAllToolbarDropdowns();
            if (!wasOpen) {
                renderSavedTemplatesDropdown(watermarkHeader.savedTemplates);
                templateDropdownBtnGroup.classList.add('open');
            }
        });
    }

    if (ddUploadTemplateBtn && ddTplQuickFileInput) {
        ddUploadTemplateBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            ddTplQuickFileInput.click();
        });
        ddTplQuickFileInput.addEventListener('change', (e) => {
            if (e.target.files && e.target.files[0]) {
                const f = e.target.files[0];
                const saveForFuture = saveHeaderFutureCheck ? saveHeaderFutureCheck.checked : true;
                watermarkHeader.loadTemplateImageFile(f, {
                    saveForFuture,
                    onReady: (activeUrl) => {
                        textEditor.deactivateTextMode();
                        syncHeaderBgPills(watermarkHeader.tplDraft.bgMode);
                        signer.setBehindTemplate(activeUrl, {
                            opacity: watermarkHeader.tplDraft.opacity,
                            layerMode: watermarkHeader.tplDraft.layerMode
                        });
                        closeAllToolbarDropdowns();
                        updateSignatureContextBar(signer.getSelectedItem());
                        if (window.showToast) {
                            window.showToast(saveForFuture
                                ? 'Header saved & ready! Click any PDF page to place, then drag or nudge Up/Down.'
                                : 'Header ready! Click any PDF page to place, then drag or nudge Up/Down.');
                        }
                    }
                });
                ddTplQuickFileInput.value = '';
            }
        });
    }

    document.querySelectorAll('.dd-tpl-bg-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            document.querySelectorAll('.dd-tpl-bg-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            watermarkHeader.setBackgroundMode(btn.getAttribute('data-tpl-bg'));
        });
    });

    document.querySelectorAll('.dd-tpl-layer-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            document.querySelectorAll('.dd-tpl-layer-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            watermarkHeader.setLayerMode(btn.getAttribute('data-layer'));
        });
    });

    if (ddTplOpacitySlider) {
        ddTplOpacitySlider.addEventListener('input', (e) => {
            e.stopPropagation();
            const pct = parseInt(e.target.value, 10) || 100;
            if (ddTplOpacityVal) ddTplOpacityVal.textContent = `${pct}%`;
            watermarkHeader.setOpacity(pct / 100, false);
        });
        ddTplOpacitySlider.addEventListener('change', (e) => {
            const pct = parseInt(e.target.value, 10) || 100;
            watermarkHeader.setOpacity(pct / 100, true);
        });
    }

    if (ddTplFitFullBtn) {
        ddTplFitFullBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const src = getActiveTemplateSource();
            if (!src) {
                if (ddTplQuickFileInput) ddTplQuickFileInput.click();
                return;
            }
            textEditor.deactivateTextMode();
            const cur = viewer.currentPage || 1;
            await signer.applySignatureToPages(src, [cur], { presetPosition: 'full-page', includeSourcePage: true });
            closeAllToolbarDropdowns();
        });
    }

    // Close dropdowns on outside click
    document.addEventListener('click', (e) => {
        if (signDropdownBtnGroup && !signDropdownBtnGroup.contains(e.target)) {
            signDropdownBtnGroup.classList.remove('open');
        }
        if (templateDropdownBtnGroup && !templateDropdownBtnGroup.contains(e.target)) {
            templateDropdownBtnGroup.classList.remove('open');
        }
        if (imagesDropdownBtnGroup && !imagesDropdownBtnGroup.contains(e.target)) {
            imagesDropdownBtnGroup.classList.remove('open');
        }
        if (dateDropdownBtnGroup && !dateDropdownBtnGroup.contains(e.target)) {
            dateDropdownBtnGroup.classList.remove('open');
        }
        if (symbolDropdownBtnGroup && !symbolDropdownBtnGroup.contains(e.target)) {
            symbolDropdownBtnGroup.classList.remove('open');
        }
    });

    // =========================================================================
    // 6. Signature & Behind-Text Template Multi-Page Controls, Modal & Undo/Redo
    // =========================================================================
    function getActiveSignatureSource() {
        const sel = signer.getSelectedItem();
        if (sel && (sel.type === 'signature' || sel.type === 'initials')) {
            return sel;
        }
        if (signer.lastSignature && signer.lastSignature.dataUrl) {
            return signer.lastSignature;
        }
        if (sigManager.savedSignatures.length > 0) {
            return { type: 'signature', dataUrl: sigManager.savedSignatures[0] };
        }
        return null;
    }

    function getActiveTemplateSource() {
        const sel = signer.getSelectedItem();
        if (sel && sel.type === 'template') return sel;
        if (signer.lastTemplate && signer.lastTemplate.dataUrl) return signer.lastTemplate;
        const activeUrl = watermarkHeader.getActiveTemplateDataUrl();
        if (activeUrl) {
            return {
                type: 'template',
                dataUrl: activeUrl,
                opacity: watermarkHeader.tplDraft.opacity,
                layerMode: watermarkHeader.tplDraft.layerMode,
                aspectRatio: watermarkHeader.tplDraft.aspectRatio
            };
        }
        if (watermarkHeader.savedTemplates.length > 0) {
            const first = watermarkHeader.savedTemplates[0];
            return {
                type: 'template',
                dataUrl: first.dataUrl,
                opacity: watermarkHeader.tplDraft.opacity,
                layerMode: watermarkHeader.tplDraft.layerMode,
                aspectRatio: first.aspectRatio || 0.71
            };
        }
        return null;
    }

    function getActiveContextTargetType() {
        const sel = signer.getSelectedItem();
        if (sel && sel.type === 'template') return 'template';
        if (sel && (sel.type === 'signature' || sel.type === 'initials')) return 'signature';
        const hasAnySigs = signer.placedItems.some(i => i.type === 'signature' || i.type === 'initials');
        if (hasAnySigs) return 'signature';
        const hasAnyTpls = signer.placedItems.some(i => i.type === 'template');
        if (hasAnyTpls) return 'template';
        return 'signature';
    }

    function updateSignatureContextBar(selectedItem) {
        const bar = document.getElementById('signaturePageActionsBar');
        const label = document.getElementById('sigContextLabel');
        const icon = document.getElementById('sigContextIcon');
        const hint = document.getElementById('sigContextHint');
        const tplControls = document.getElementById('tplContextControls');
        if (!bar) return;

        const isTemplateSelected = !!(selectedItem && selectedItem.type === 'template');
        const isSigSelected = !!(selectedItem && (selectedItem.type === 'signature' || selectedItem.type === 'initials'));
        const hasAnySigs = signer.placedItems.some(i => i.type === 'signature' || i.type === 'initials');
        const hasAnyTpls = signer.placedItems.some(i => i.type === 'template');

        if (tplControls) {
            tplControls.style.display = isTemplateSelected ? 'flex' : 'none';
            if (isTemplateSelected) {
                const opPct = Math.round((typeof selectedItem.opacity === 'number' ? selectedItem.opacity : 1) * 100);
                const sl = document.getElementById('ctxTplOpacitySlider');
                const valEl = document.getElementById('ctxTplOpacityVal');
                const layerSel = document.getElementById('ctxTplLayerSelect');
                const saveTplBtn = document.getElementById('ctxTplSaveBtn');
                if (sl) sl.value = String(opPct);
                if (valEl) valEl.textContent = `${opPct}%`;
                if (layerSel) layerSel.value = selectedItem.layerMode || 'scanned-low-opacity';
                if (saveTplBtn) {
                    const isSaved = watermarkHeader.hasSavedTemplate(selectedItem.dataUrl);
                    saveTplBtn.classList.toggle('saved', isSaved);
                    saveTplBtn.innerHTML = isSaved
                        ? '<i class="fa-solid fa-bookmark"></i> Saved'
                        : '<i class="fa-regular fa-bookmark"></i> Save Header';
                }
            }
        }

        if (isTemplateSelected) {
            bar.style.display = 'flex';
            if (icon) icon.className = 'fa-regular fa-file-image';
            if (label) {
                const modeTxt = selectedItem.layerMode === 'scanned-low-opacity' ? 'Multiply' : 'Behind Text';
                label.textContent = `Header (${modeTxt}) • Page ${selectedItem.pageNum}`;
            }
            if (hint) hint.style.display = 'none';
        } else if (isSigSelected) {
            bar.style.display = 'flex';
            if (icon) icon.className = 'fa-solid fa-signature';
            if (label) label.textContent = `${selectedItem.type === 'initials' ? 'Initials' : 'Signature'} on Page ${selectedItem.pageNum}`;
            if (hint) hint.style.display = '';
        } else if (hasAnySigs) {
            bar.style.display = 'flex';
            if (icon) icon.className = 'fa-solid fa-signature';
            const totalSigs = signer.placedItems.filter(i => i.type === 'signature' || i.type === 'initials').length;
            if (label) label.textContent = `${totalSigs} Signature(s) on Document • Page ${viewer.currentPage}`;
            if (hint) hint.style.display = '';
        } else if (hasAnyTpls) {
            bar.style.display = 'flex';
            if (icon) icon.className = 'fa-regular fa-file-image';
            const totalTpls = signer.placedItems.filter(i => i.type === 'template').length;
            if (label) label.textContent = `${totalTpls} Behind-Text Header(s) • Page ${viewer.currentPage}`;
            if (hint) hint.style.display = '';
        } else {
            bar.style.display = 'none';
        }
    }

    // Live template appearance controls inside contextual bar
    const ctxTplOpacitySlider = document.getElementById('ctxTplOpacitySlider');
    const ctxTplOpacityVal = document.getElementById('ctxTplOpacityVal');
    if (ctxTplOpacitySlider) {
        ctxTplOpacitySlider.addEventListener('input', (e) => {
            const pct = parseInt(e.target.value, 10) || 100;
            if (ctxTplOpacityVal) ctxTplOpacityVal.textContent = `${pct}%`;
            const sel = signer.getSelectedItem();
            if (sel && sel.type === 'template') {
                signer.updateTemplateAppearance(sel, { opacity: pct / 100 }, false);
            }
        });
        ctxTplOpacitySlider.addEventListener('change', (e) => {
            const sel = signer.getSelectedItem();
            if (sel && sel.type === 'template') {
                signer.updateTemplateAppearance(sel, { opacity: (parseInt(e.target.value, 10) || 100) / 100 }, true);
            }
        });
    }
    const ctxTplLayerSelect = document.getElementById('ctxTplLayerSelect');
    if (ctxTplLayerSelect) {
        ctxTplLayerSelect.addEventListener('change', (e) => {
            const sel = signer.getSelectedItem();
            if (sel && sel.type === 'template') {
                watermarkHeader.tplDraft.layerMode = e.target.value === 'behind' ? 'behind' : 'scanned-low-opacity';
                document.querySelectorAll('.dd-tpl-layer-btn').forEach(b => {
                    b.classList.toggle('active', b.getAttribute('data-layer') === watermarkHeader.tplDraft.layerMode);
                });
                signer.updateTemplateAppearance(sel, { layerMode: e.target.value }, true);
                updateSignatureContextBar(sel);
            }
        });
    }
    const ctxTplMoveUpBtn = document.getElementById('ctxTplMoveUpBtn');
    if (ctxTplMoveUpBtn) {
        ctxTplMoveUpBtn.addEventListener('click', () => {
            const sel = signer.getSelectedItem();
            if (sel && sel.type === 'template') {
                signer.nudgeItem(sel, 0, -10);
            }
        });
    }
    const ctxTplMoveDownBtn = document.getElementById('ctxTplMoveDownBtn');
    if (ctxTplMoveDownBtn) {
        ctxTplMoveDownBtn.addEventListener('click', () => {
            const sel = signer.getSelectedItem();
            if (sel && sel.type === 'template') {
                signer.nudgeItem(sel, 0, 10);
            }
        });
    }
    const ctxTplFitFullBtn = document.getElementById('ctxTplFitFullBtn');
    if (ctxTplFitFullBtn) {
        ctxTplFitFullBtn.addEventListener('click', () => {
            const sel = signer.getSelectedItem();
            if (sel && sel.type === 'template') {
                signer.fitItemToFullPage(sel);
            }
        });
    }
    const ctxTplSaveBtn = document.getElementById('ctxTplSaveBtn');
    if (ctxTplSaveBtn) {
        ctxTplSaveBtn.addEventListener('click', async () => {
            const sel = signer.getSelectedItem();
            if (sel && sel.type === 'template' && sel.dataUrl) {
                const ar = sel.width && sel.height ? sel.width / Math.max(1, sel.height) : 0.71;
                await watermarkHeader.saveTemplateForFuture({
                    name: watermarkHeader.tplDraft.name || `Header (Page ${sel.pageNum})`,
                    dataUrl: sel.dataUrl,
                    originalDataUrl: watermarkHeader.tplDraft.originalDataUrl || sel.dataUrl,
                    aspectRatio: ar
                });
                updateSignatureContextBar(sel);
                if (window.showToast) {
                    window.showToast('Header saved locally for future use!');
                }
            }
        });
    }

    function applyMultiPageSource(sourceFn, fallbackOpenFn, pages, includeSourcePage = true) {
        const src = sourceFn();
        if (!src) {
            fallbackOpenFn();
            return;
        }
        signer.applySignatureToPages(src, pages, { includeSourcePage });
        closeAllToolbarDropdowns();
    }

    function openTemplateUploadPrompt() {
        closeAllToolbarDropdowns();
        if (ddTplQuickFileInput) {
            ddTplQuickFileInput.click();
        }
        showToast('Upload your Header / Letterhead image first.');
    }

    function handleApplyCurrentPage(forcedKind = null) {
        const kind = forcedKind || getActiveContextTargetType();
        const curPage = viewer.currentPage || 1;
        if (kind === 'template') {
            applyMultiPageSource(getActiveTemplateSource, openTemplateUploadPrompt, [curPage], true);
        } else {
            applyMultiPageSource(getActiveSignatureSource, () => sigManager.openModal('signature'), [curPage], true);
        }
    }

    function handleApplyAllPages(forcedKind = null) {
        const kind = forcedKind || getActiveContextTargetType();
        const pages = [];
        for (let p = 1; p <= (viewer.totalPages || 1); p++) pages.push(p);
        if (kind === 'template') {
            const src = getActiveTemplateSource();
            applyMultiPageSource(() => src, openTemplateUploadPrompt, pages, !(src && src.id));
        } else {
            const src = getActiveSignatureSource();
            applyMultiPageSource(() => src, () => sigManager.openModal('signature'), pages, !(src && src.id));
        }
    }

    function handleRemoveCurrentPage(forcedKind = null) {
        const kind = forcedKind || getActiveContextTargetType();
        if (kind === 'template') {
            signer.removeTemplatesFromPage(viewer.currentPage || 1);
        } else {
            signer.removeSignaturesFromPage(viewer.currentPage || 1);
        }
        closeAllToolbarDropdowns();
    }

    function handleRemoveAllPages(forcedKind = null) {
        const kind = forcedKind || getActiveContextTargetType();
        if (kind === 'template') {
            signer.removeAllTemplates();
        } else {
            signer.removeAllSignatures();
        }
        closeAllToolbarDropdowns();
    }

    // Bind Sign dropdown, Template dropdown & Contextual Bar buttons
    document.getElementById('ddSigApplyCurrentBtn').addEventListener('click', () => handleApplyCurrentPage('signature'));
    document.getElementById('ddSigApplyAllBtn').addEventListener('click', () => handleApplyAllPages('signature'));
    document.getElementById('ddSigApplySelectedBtn').addEventListener('click', () => {
        closeAllToolbarDropdowns();
        openApplyPagesModal(getActiveSignatureSource());
    });
    document.getElementById('ddSigRemoveCurrentBtn').addEventListener('click', () => handleRemoveCurrentPage('signature'));
    document.getElementById('ddSigRemoveAllBtn').addEventListener('click', () => handleRemoveAllPages('signature'));

    document.getElementById('ddTplApplyCurrentBtn').addEventListener('click', () => handleApplyCurrentPage('template'));
    document.getElementById('ddTplApplyAllBtn').addEventListener('click', () => handleApplyAllPages('template'));
    document.getElementById('ddTplApplySelectedBtn').addEventListener('click', () => {
        closeAllToolbarDropdowns();
        const src = getActiveTemplateSource();
        if (!src) {
            openTemplateUploadPrompt();
        } else {
            openApplyPagesModal(src);
        }
    });
    document.getElementById('ddTplRemoveCurrentBtn').addEventListener('click', () => handleRemoveCurrentPage('template'));
    document.getElementById('ddTplRemoveAllBtn').addEventListener('click', () => handleRemoveAllPages('template'));

    document.getElementById('ctxApplyCurrentBtn').addEventListener('click', () => handleApplyCurrentPage());
    document.getElementById('ctxApplyAllBtn').addEventListener('click', () => handleApplyAllPages());
    document.getElementById('ctxApplySelectedBtn').addEventListener('click', () => {
        const kind = getActiveContextTargetType();
        openApplyPagesModal(kind === 'template' ? getActiveTemplateSource() : getActiveSignatureSource());
    });
    document.getElementById('ctxRemoveCurrentBtn').addEventListener('click', () => handleRemoveCurrentPage());
    document.getElementById('ctxRemoveAllBtn').addEventListener('click', () => handleRemoveAllPages());

    // Apply to Selected Pages Modal
    let pendingModalSource = null;
    const applyModal = document.getElementById('applySignaturePagesModal');
    const applyGrid = document.getElementById('applyPagesCheckboxGrid');
    const applyRangeInput = document.getElementById('applyPagesRangeInput');
    const applyPosWrap = document.getElementById('applyPagesPositionWrap');

    function openApplyPagesModal(sourceSpec) {
        if (!sourceSpec) {
            sigManager.openModal('signature');
            return;
        }
        pendingModalSource = sourceSpec;
        const total = viewer.totalPages || 1;
        const isPlaced = !!(sourceSpec.id && typeof sourceSpec.normX === 'number');
        const isTemplate = sourceSpec.type === 'template';
        const isNonSig = isPlaced && sourceSpec.type !== 'signature' && sourceSpec.type !== 'initials' && !isTemplate;

        document.getElementById('applyPagesModalTitle').textContent = isTemplate
            ? 'Apply Behind-Text Header to Selected Pages'
            : (isNonSig
                ? `Copy ${sourceSpec.type} to Selected Pages`
                : 'Apply Signature to Selected Pages');

        if (applyPosWrap) {
            applyPosWrap.style.display = isPlaced ? 'none' : 'block';
        }

        applyGrid.innerHTML = '';
        for (let p = 1; p <= total; p++) {
            const checked = !isPlaced ? p === (viewer.currentPage || 1) : p !== sourceSpec.pageNum;
            const label = document.createElement('label');
            label.className = 'apply-page-chip' + (checked ? ' checked' : '');
            label.innerHTML = `<input type="checkbox" value="${p}" ${checked ? 'checked' : ''}> Page ${p}`;
            const cb = label.querySelector('input');
            cb.addEventListener('change', () => {
                label.classList.toggle('checked', cb.checked);
                syncModalRangeFromCheckboxes();
            });
            applyGrid.appendChild(label);
        }
        syncModalRangeFromCheckboxes();
        applyModal.style.display = 'flex';
    }

    function syncModalRangeFromCheckboxes() {
        const checked = Array.from(applyGrid.querySelectorAll('input:checked')).map(c => parseInt(c.value, 10)).sort((a, b) => a - b);
        applyRangeInput.value = checked.join(', ');
    }

    function applyModalSelectPattern(pattern) {
        applyGrid.querySelectorAll('input[type="checkbox"]').forEach(cb => {
            const p = parseInt(cb.value, 10);
            let on = false;
            if (pattern === 'all') on = true;
            else if (pattern === 'odd') on = p % 2 !== 0;
            else if (pattern === 'even') on = p % 2 === 0;
            cb.checked = on;
            cb.closest('.apply-page-chip').classList.toggle('checked', on);
        });
        syncModalRangeFromCheckboxes();
    }

    document.getElementById('apQuickAllBtn').addEventListener('click', () => applyModalSelectPattern('all'));
    document.getElementById('apQuickOddBtn').addEventListener('click', () => applyModalSelectPattern('odd'));
    document.getElementById('apQuickEvenBtn').addEventListener('click', () => applyModalSelectPattern('even'));
    document.getElementById('apQuickNoneBtn').addEventListener('click', () => applyModalSelectPattern('none'));

    applyRangeInput.addEventListener('input', () => {
        const total = viewer.totalPages || 1;
        const selected = new Set();
        applyRangeInput.value.split(',').forEach(part => {
            const clean = part.trim();
            if (!clean) return;
            if (clean.includes('-')) {
                const [a, b] = clean.split('-').map(Number);
                if (!isNaN(a) && !isNaN(b)) {
                    for (let p = Math.max(1, Math.min(a, b)); p <= Math.min(total, Math.max(a, b)); p++) selected.add(p);
                }
            } else {
                const p = parseInt(clean, 10);
                if (!isNaN(p) && p >= 1 && p <= total) selected.add(p);
            }
        });
        applyGrid.querySelectorAll('input[type="checkbox"]').forEach(cb => {
            const on = selected.has(parseInt(cb.value, 10));
            cb.checked = on;
            cb.closest('.apply-page-chip').classList.toggle('checked', on);
        });
    });

    const closeApplyModal = () => { applyModal.style.display = 'none'; };
    document.getElementById('applyPagesCloseBtn').addEventListener('click', closeApplyModal);
    document.getElementById('applyPagesCancelBtn').addEventListener('click', closeApplyModal);
    document.getElementById('applyPagesConfirmBtn').addEventListener('click', async () => {
        const pages = Array.from(applyGrid.querySelectorAll('input:checked')).map(c => parseInt(c.value, 10));
        if (pages.length === 0) {
            alert('Please select at least one page.');
            return;
        }
        const presetPos = document.getElementById('applyPagesPresetPos').value || 'bottom-right';
        closeApplyModal();
        if (pendingModalSource && pendingModalSource.id &&
            pendingModalSource.type !== 'signature' &&
            pendingModalSource.type !== 'initials' &&
            pendingModalSource.type !== 'template') {
            await signer.copyNonSignatureItemToPages(pendingModalSource, pages);
        } else {
            await signer.applySignatureToPages(pendingModalSource, pages, {
                presetPosition: (pendingModalSource && pendingModalSource.type === 'template' && presetPos === 'bottom-right')
                    ? 'full-page'
                    : presetPos,
                includeSourcePage: true
            });
        }
    });

    // Undo / Redo Buttons & Keyboard Shortcuts
    const undoBtn = document.getElementById('undoBtn');
    const redoBtn = document.getElementById('redoBtn');
    if (undoBtn) undoBtn.addEventListener('click', () => historyManager.undo());
    if (redoBtn) redoBtn.addEventListener('click', () => historyManager.redo());

    window.addEventListener('keydown', (e) => {
        const active = document.activeElement;
        const isTyping = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable);
        if (isTyping) return;

        if ((e.ctrlKey || e.metaKey) && !e.altKey) {
            const k = e.key.toLowerCase();
            if (k === 'z' && !e.shiftKey) {
                if (historyManager.canUndo()) {
                    e.preventDefault();
                    historyManager.undo();
                }
            } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
                if (historyManager.canRedo()) {
                    e.preventDefault();
                    historyManager.redo();
                }
            }
        }
    });

    // Page Navigation & Mobile Thumbnail Drawer
    const prevPageBtn = document.getElementById('prevPageBtn');
    const nextPageBtn = document.getElementById('nextPageBtn');
    const curPageInput = document.getElementById('currentPageInput');
    const toggleThumbSidebarBtn = document.getElementById('toggleThumbSidebarBtn');
    const navSidePanel = document.getElementById('navigationSidePanel');

    if (prevPageBtn) {
        prevPageBtn.addEventListener('click', () => {
            if (viewer.currentPage > 1) viewer.goToPage(viewer.currentPage - 1);
        });
    }
    if (nextPageBtn) {
        nextPageBtn.addEventListener('click', () => {
            if (viewer.currentPage < viewer.totalPages) viewer.goToPage(viewer.currentPage + 1);
        });
    }
    if (curPageInput) {
        curPageInput.addEventListener('change', () => {
            const p = parseInt(curPageInput.value, 10);
            if (!isNaN(p)) viewer.goToPage(p);
        });
    }
    if (toggleThumbSidebarBtn && navSidePanel) {
        toggleThumbSidebarBtn.addEventListener('click', () => {
            navSidePanel.classList.toggle('mobile-open');
        });
    }

    // Zoom buttons in top header
    const zoomInHeader = document.getElementById('zoomInHeaderBtn');
    const zoomOutHeader = document.getElementById('zoomOutHeaderBtn');
    if (zoomInHeader) zoomInHeader.addEventListener('click', () => viewer.zoom(0.15));
    if (zoomOutHeader) zoomOutHeader.addEventListener('click', () => viewer.zoom(-0.15));

    // =========================================================================
    // 7. Loading PDF Documents & Sample Document
    // =========================================================================
    async function loadPdfData(data, filename = 'document.pdf') {
        const loadToken = ++activeLoadToken;
        originalPdfBytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
        originalFilename = filename;
        lastSavedPdfBytes = null;

        // Reset editor overlays for new document
        signer.restoreState([]);
        textEditor.textItems = [];
        textEditor.pageTextData.clear();
        textEditor.scannedPages.clear();
        textEditor.deactivateTextMode();
        watermarkHeader.resetAll();

        hideAllMainViews();
        editorView.style.display = 'block';
        setActiveNavTab('editor');

        showToast('Rendering PDF pages...');
        const loaded = await viewer.loadPdf(originalPdfBytes);
        if (!loaded || loadToken !== activeLoadToken) return;

        await textEditor.extractTextFromAllPages();
        if (loadToken !== activeLoadToken) return;

        historyManager.reset();
        updateSignatureContextBar(null);
        watermarkHeader.renderAllPages();
        setActiveToolBtn(signToolBtn);

        const zoomLabel = document.getElementById('zoomPercentLabel');
        if (zoomLabel) zoomLabel.textContent = `${Math.round(viewer.scale * 100)}%`;

        showToast(`Loaded "${filename}" (${viewer.totalPages} page${viewer.totalPages === 1 ? '' : 's'}).`);
    }

    if (filePicker) {
        filePicker.addEventListener('change', async (e) => {
            if (e.target.files && e.target.files[0]) {
                const file = e.target.files[0];
                const buffer = await file.arrayBuffer();
                await loadPdfData(new Uint8Array(buffer), file.name);
                filePicker.value = '';
            }
        });
    }

    const dropArea = document.getElementById('uploadDropArea');
    if (dropArea) {
        dropArea.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropArea.classList.add('drag-over');
        });
        dropArea.addEventListener('dragleave', () => dropArea.classList.remove('drag-over'));
        dropArea.addEventListener('drop', async (e) => {
            e.preventDefault();
            dropArea.classList.remove('drag-over');
            if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                const file = e.dataTransfer.files[0];
                const buffer = await file.arrayBuffer();
                await loadPdfData(new Uint8Array(buffer), file.name);
            }
        });
        dropArea.addEventListener('click', () => filePicker.click());
    }

    if (blankDocBtn) {
        blankDocBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            showToast('Generating sample e-sign authorization document...');
            const sampleBytes = await PDFViewer.createSampleDocument();
            await loadPdfData(sampleBytes, 'sample-authorization.pdf');
        });
    }

    function resetToNewDocumentScreen() {
        originalPdfBytes = null;
        originalFilename = 'document.pdf';
        lastSavedPdfBytes = null;
        pdfContainer.innerHTML = '';
        signer.restoreState([]);
        textEditor.textItems = [];
        textEditor.pageTextData.clear();
        textEditor.scannedPages.clear();
        textEditor.deactivateTextMode();
        watermarkHeader.resetAll();
        watermarkHeader.close();
        historyManager.reset();
        updateSignatureContextBar(null);
        switchView('upload');
    }

    const uploadAnotherBtn = document.getElementById('uploadAnotherDocBtn');
    if (uploadAnotherBtn) {
        uploadAnotherBtn.addEventListener('click', () => {
            if (originalPdfBytes) {
                if (confirm('Open a new document? Unsaved changes on the current PDF will be reset.')) {
                    resetToNewDocumentScreen();
                }
            } else {
                switchView('upload');
                filePicker.click();
            }
        });
    }

    // =========================================================================
    // 8. Save PDF & Post-Save Success Screen Workflow Hub
    // =========================================================================
    if (savePdfBtn) {
        savePdfBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            if (!originalPdfBytes) {
                alert('Please open or upload a PDF document first.');
                return;
            }

            const signatures = signer.getItemsForEmbedding();
            const behindTemplates = signer.getBehindTemplatesForEmbedding();
            const textItems = await textEditor.getTextItemsForEmbedding();
            const { watermarks, headersFooters } = watermarkHeader.getForEmbedding();

            const allItems = [...signatures, ...textItems];
            const allWatermarks = [...watermarks, ...behindTemplates];
            if (allItems.length === 0 && allWatermarks.length === 0 && headersFooters.length === 0) {
                alert('Please add a signature, template, text edit, watermark, header/footer, image, or whiteout before saving.');
                return;
            }

            savePdfBtn.disabled = true;
            savePdfBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Generating PDF...`;
            showToast('Embedding signatures, watermarks, headers & edits into PDF...');

            try {
                const signedBytes = await PDFEmbedder.embedAllAndSave(originalPdfBytes, {
                    items: allItems,
                    watermarks: allWatermarks,
                    headersFooters
                });

                const outName = originalFilename.replace(/\.pdf$/i, '') + '-edited.pdf';
                lastSavedPdfBytes = signedBytes;
                lastSavedFilename = outName;

                // Trigger file save download immediately
                PDFEmbedder.downloadPdf(signedBytes, outName);

                // Populate & show the Save Success Screen
                const sigCount = signer.placedItems.filter(i => i.type === 'signature' || i.type === 'initials').length;
                const tplCount = behindTemplates.length;
                const wmCount = watermarks.length;
                const hfCount = headersFooters.length;
                const otherCount = signer.placedItems.filter(i => i.type !== 'signature' && i.type !== 'initials' && i.type !== 'template').length + textItems.length;

                document.getElementById('saveSuccessSubtitle').textContent =
                    `"${outName}" (${(signedBytes.byteLength / 1024).toFixed(1)} KB, ${viewer.totalPages} page${viewer.totalPages === 1 ? '' : 's'}) has been generated and downloaded.`;

                const statsEl = document.getElementById('saveSuccessStats');
                statsEl.innerHTML = '';
                const pills = [];
                if (sigCount > 0) pills.push(`${sigCount} Signature${sigCount === 1 ? '' : 's'}`);
                if (tplCount > 0) pills.push(`${tplCount} Behind-Text Header${tplCount === 1 ? '' : 's'}`);
                if (wmCount > 0) pills.push(`${wmCount} Watermark Page${wmCount === 1 ? '' : 's'}`);
                if (hfCount > 0) pills.push(`${hfCount} Header/Footer${hfCount === 1 ? '' : 's'}`);
                if (otherCount > 0) pills.push(`${otherCount} Text/Other Edit${otherCount === 1 ? '' : 's'}`);
                pills.forEach(txt => {
                    const span = document.createElement('span');
                    span.className = 'success-stat-pill';
                    span.textContent = txt;
                    statsEl.appendChild(span);
                });

                await switchView('save-success');
                showToast(`Success! Saved "${outName}".`);
            } catch (err) {
                console.error('Failed to embed modifications:', err);
                alert('Error generating PDF: ' + err.message);
            } finally {
                savePdfBtn.disabled = false;
                savePdfBtn.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Save PDF <i class="fa-solid fa-chevron-right"></i>`;
            }
        });
    }

    // Success Screen 5 Action Handlers
    document.getElementById('successDownloadPdfBtn').addEventListener('click', () => {
        if (lastSavedPdfBytes) {
            PDFEmbedder.downloadPdf(lastSavedPdfBytes, lastSavedFilename);
            showToast(`Downloading "${lastSavedFilename}"`);
        }
    });

    document.getElementById('successContinueEditingBtn').addEventListener('click', () => {
        switchView('editor');
    });

    document.getElementById('successPdfToImagesBtn').addEventListener('click', async () => {
        await switchView('pdf-to-image', { useSaved: true });
    });

    document.getElementById('successImagesToPdfBtn').addEventListener('click', () => {
        switchView('image-to-pdf');
    });

    document.getElementById('successNewDocBtn').addEventListener('click', () => {
        resetToNewDocumentScreen();
    });
});
