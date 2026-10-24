/**
 * DTS Sign & Signature Application Master Controller
 * Connects Viewer, Signer, Signature Modal, and PDF Embedder.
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

    const uploadView = document.getElementById('uploadView');
    const editorView = document.getElementById('editorView');
    const pdfContainer = document.getElementById('edit-pages');
    const filePicker = document.getElementById('mainPdfFileInput');
    const blankDocBtn = document.getElementById('startBlankDocBtn');
    const savePdfBtn = document.getElementById('save-pdf-btn');
    const signDropdownBtnGroup = document.getElementById('signDropdownBtnGroup');
    const signToolBtn = signDropdownBtnGroup.querySelector('button[data-tool="sign"]');
    
    let originalPdfBytes = null;
    let originalFilename = 'document.pdf';

    // 1. Initialize Viewer
    const viewer = new PDFViewer(pdfContainer, {
        sidebar: document.getElementById('navigationSidePanel'),
        onPageClick: (pageWrap, e) => {
            signer.handlePageClick(pageWrap, e);
        }
    });

    // 2. Initialize Signer
    const signer = new PDFSigner(viewer);

    // 2b. Initialize DTS PDF Text Editor & Scanned Document Text Matcher
    const textEditor = new PDFTextEditor(viewer, signer);

    // 1b. Update Viewer onPageClick to support both Signer and Text Editor
    viewer.onPageClick = (pageWrap, e) => {
        if (textEditor.isActive) {
            textEditor.handlePageClickForNewText(pageWrap, e);
        } else {
            signer.handlePageClick(pageWrap, e);
        }
    };

    // 3. Initialize Signature Manager Modal
    const sigManager = new SignatureManager({
        onSelectSignature: (dataUrl) => {
            textEditor.deactivateTextMode();
            signer.setSignature(dataUrl);
            signDropdownBtnGroup.classList.remove('open');
        }
    });

    window.viewer = viewer;
    window.signer = signer;
    window.sigManager = sigManager;
    window.textEditor = textEditor;

    // Text Tool Buttons
    const toolbarTextBtn = document.getElementById('toolbarTextBtn');
    const toolbarAddTextBtn = document.getElementById('toolbarAddTextBtn');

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
            if (signDropdownBtnGroup) signDropdownBtnGroup.classList.remove('open');
            if (dateDropdownBtnGroup) dateDropdownBtnGroup.classList.remove('open');
            if (symbolDropdownBtnGroup) symbolDropdownBtnGroup.classList.remove('open');
            if (imagesDropdownBtnGroup) imagesDropdownBtnGroup.classList.remove('open');
        });
    }

    if (toolbarAddTextBtn) {
        toolbarAddTextBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            setActiveToolBtn(toolbarAddTextBtn);
            signer.cancelPlacing();
            textEditor.activateAddTextMode();
            if (signDropdownBtnGroup) signDropdownBtnGroup.classList.remove('open');
            if (dateDropdownBtnGroup) dateDropdownBtnGroup.classList.remove('open');
            if (symbolDropdownBtnGroup) symbolDropdownBtnGroup.classList.remove('open');
            if (imagesDropdownBtnGroup) imagesDropdownBtnGroup.classList.remove('open');
        });
    }

    // Sign tool button toggle dropdown
    signToolBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        textEditor.deactivateTextMode();
        setActiveToolBtn(signToolBtn);
        signDropdownBtnGroup.classList.toggle('open');
        if (dateDropdownBtnGroup) dateDropdownBtnGroup.classList.remove('open');
        if (symbolDropdownBtnGroup) symbolDropdownBtnGroup.classList.remove('open');
        if (imagesDropdownBtnGroup) imagesDropdownBtnGroup.classList.remove('open');
    });

    // Date Dropdown Handling (DTS Date Stamping)
    const dateDropdownBtnGroup = document.getElementById('dateDropdownBtnGroup');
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
            dateDropdownBtnGroup.classList.toggle('open');
            signDropdownBtnGroup.classList.remove('open');
            if (symbolDropdownBtnGroup) symbolDropdownBtnGroup.classList.remove('open');
            if (imagesDropdownBtnGroup) imagesDropdownBtnGroup.classList.remove('open');
        });
    }

    // Symbols Dropdown Handling (Checkmark, Cross, Dot)
    const symbolDropdownBtnGroup = document.getElementById('symbolDropdownBtnGroup');
    const symbolToolBtn = symbolDropdownBtnGroup ? symbolDropdownBtnGroup.querySelector('button[data-tool="symbol"]') : null;
    
    if (symbolToolBtn) {
        symbolToolBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            textEditor.deactivateTextMode();
            setActiveToolBtn(symbolToolBtn);
            symbolDropdownBtnGroup.classList.toggle('open');
            signDropdownBtnGroup.classList.remove('open');
            if (dateDropdownBtnGroup) dateDropdownBtnGroup.classList.remove('open');
            if (imagesDropdownBtnGroup) imagesDropdownBtnGroup.classList.remove('open');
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

    // =========================================================================
    // Standalone Images Tool Dropdown & Manager
    // =========================================================================
    const imagesDropdownBtnGroup = document.getElementById('imagesDropdownBtnGroup');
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
            const json = JSON.stringify(savedImages);
            localStorage.setItem('dts_saved_images', json);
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
                if (window.showToast) window.showToast('Image removed');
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
            imagesDropdownBtnGroup.classList.toggle('open');
            signDropdownBtnGroup.classList.remove('open');
            if (dateDropdownBtnGroup) dateDropdownBtnGroup.classList.remove('open');
            if (symbolDropdownBtnGroup) symbolDropdownBtnGroup.classList.remove('open');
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
                    // Deduplicate and unshift to top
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

    // =========================================================================
    // Whiteout Tool Button Handler
    // =========================================================================
    const toolbarWhiteoutBtn = document.getElementById('toolbarWhiteoutBtn');
    if (toolbarWhiteoutBtn) {
        toolbarWhiteoutBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            textEditor.deactivateTextMode();
            setActiveToolBtn(toolbarWhiteoutBtn);
            signDropdownBtnGroup.classList.remove('open');
            if (imagesDropdownBtnGroup) imagesDropdownBtnGroup.classList.remove('open');
            if (dateDropdownBtnGroup) dateDropdownBtnGroup.classList.remove('open');
            if (symbolDropdownBtnGroup) symbolDropdownBtnGroup.classList.remove('open');

            signer.startWhiteoutMode();
        });
    }

    // Close dropdowns on click outside
    document.addEventListener('click', (e) => {
        if (!signDropdownBtnGroup.contains(e.target)) {
            signDropdownBtnGroup.classList.remove('open');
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

    // Handle File Upload
    async function loadPdfData(data, filename = 'document.pdf') {
        if (data instanceof Uint8Array) {
            originalPdfBytes = data;
        } else {
            originalPdfBytes = new Uint8Array(data);
        }
        originalFilename = filename;
        
        uploadView.style.display = 'none';
        editorView.style.display = 'block';
        
        showToast('Rendering PDF pages...');
        await viewer.loadPdf(originalPdfBytes);
        await textEditor.extractTextFromAllPages();
        showToast('PDF loaded. Use "Text" to edit/add text, or "Sign" to place signatures.');
    }

    if (filePicker) {
        filePicker.addEventListener('change', async (e) => {
            if (e.target.files && e.target.files[0]) {
                const file = e.target.files[0];
                const buffer = await file.arrayBuffer();
                await loadPdfData(new Uint8Array(buffer), file.name);
            }
        });
    }

    // Drag and drop onto upload screen
    const dropArea = document.getElementById('uploadDropArea');
    if (dropArea) {
        dropArea.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropArea.classList.add('drag-over');
        });
        dropArea.addEventListener('dragleave', () => {
            dropArea.classList.remove('drag-over');
        });
        dropArea.addEventListener('drop', async (e) => {
            e.preventDefault();
            dropArea.classList.remove('drag-over');
            if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                const file = e.dataTransfer.files[0];
                const buffer = await file.arrayBuffer();
                await loadPdfData(new Uint8Array(buffer), file.name);
            }
        });
        dropArea.addEventListener('click', () => {
            filePicker.click();
        });
    }

    // Start with blank/sample document
    if (blankDocBtn) {
        blankDocBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            showToast('Generating sample e-sign authorization document...');
            const sampleBytes = await PDFViewer.createSampleDocument();
            await loadPdfData(sampleBytes, 'sample-authorization.pdf');
        });
    }

    // Upload another document button
    const uploadAnotherBtn = document.getElementById('uploadAnotherDocBtn');
    if (uploadAnotherBtn) {
        uploadAnotherBtn.addEventListener('click', () => {
            if (confirm('Load another document? Unsaved changes will be reset.')) {
                editorView.style.display = 'none';
                uploadView.style.display = 'block';
                pdfContainer.innerHTML = '';
                signer.placedItems = [];
                textEditor.textItems = [];
                textEditor.pageTextData.clear();
                textEditor.scannedPages.clear();
                textEditor.deactivateTextMode();
            }
        });
    }

    // Apply Changes / Save Signed PDF Button
    if (savePdfBtn) {
        savePdfBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            
            const signatures = signer.getSignaturesForEmbedding();
            const textItems = await textEditor.getTextItemsForEmbedding();
            const allItems = [...signatures, ...textItems];

            if (allItems.length === 0) {
                alert('Please add or edit text, or place a signature, image, or whiteout on the document before saving.');
                return;
            }
            
            savePdfBtn.disabled = true;
            savePdfBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Applying changes & embedding...`;
            showToast('Digitally embedding modifications into PDF structure...');
            
            try {
                const signedBytes = await PDFEmbedder.embedSignaturesAndSave(originalPdfBytes, allItems);
                
                const outName = originalFilename.replace(/\.pdf$/i, '') + '-modified.pdf';
                PDFEmbedder.downloadPdf(signedBytes, outName);
                
                showToast(`Success! Downloaded "${outName}".`);
            } catch (err) {
                console.error('Failed to embed modifications:', err);
                alert('Error embedding modifications: ' + err.message);
            } finally {
                savePdfBtn.disabled = false;
                savePdfBtn.innerHTML = `Apply changes <i class="fa-solid fa-chevron-right"></i>`;
            }
        });
    }

    // Zoom buttons in top header
    const zoomInHeader = document.getElementById('zoomInHeaderBtn');
    const zoomOutHeader = document.getElementById('zoomOutHeaderBtn');
    if (zoomInHeader) zoomInHeader.addEventListener('click', () => viewer.zoom(0.15));
    if (zoomOutHeader) zoomOutHeader.addEventListener('click', () => viewer.zoom(-0.15));
});
