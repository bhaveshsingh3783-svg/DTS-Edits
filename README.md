# DTS PDF Sign & Signature

A pixel-perfect, feature-complete, modern **DTS Fill & Sign PDF** application with professional document editing, vector whiteout, standalone image insertion, and multi-page signature workflows.

**🌐 Live Production Deployment**: [https://dts-pdf-edits.vercel.app](https://dts-pdf-edits.vercel.app)

---

## 🚀 Features

### 1. Signature & Initials Manager (4 Creation Methods)
- **Compact & Clean Signature Picker**:
  - Toolbar **Sign** dropdown displays saved signatures and initials in a short, ergonomic list with quick selection and direct delete (`×`) buttons.
  - Unlimited signatures & initials saved persistently.
- **Type Signature**:
  - Live preview typing with **12 Cursive Google Fonts** (`Stalemate`, `Over the Rainbow`, `Caveat`, `Cedarville Cursive`, `Dancing Script`, `Give You Glory`, `Kristi`, `Mr De Haviland`, `Norican`, `Reenie Beanie`, `Satisfy`, `Zeyada`).
  - **7 Curated Ink Colors**: Royal Blue (`#4d6de6`), Navy (`#2b4ea1`), Indigo (`#3524fe`), Pure Blue (`#0000FF`), Dark Gray (`#555555`), Charcoal (`#333333`), and Black (`#000000`).
  - Auto-trimmed bounding box rendering on transparent canvas.
- **Draw Signature**:
  - Smooth Bezier curve interpolation with velocity-sensitive stroke width modeling.
  - Multi-touch, trackpad, and stylus support (`touch-action: none`).
  - Clear and Color switching.
- **Upload Image Signature (Automatic Paper Background Removal)**:
  - Supports PNG, JPG, WEBP, GIF, BMP.
  - **Luminance thresholding**: automatically turns light/white paper backgrounds transparent while preserving and enhancing dark ink strokes.
  - Tightly crops whitespace bounding box.
- **Camera Signature Capture**:
  - WebRTC live viewfinder (`getUserMedia`).
  - Snapshot photo capture of handwritten signatures on paper.
  - Automatic thresholding to isolate ink from paper texture.
- **Persistent Signature Storage (`localStorage`)**:
  - "Save signature" checkbox persists signatures across sessions under DTS brand storage.

### 2. Whiteout & Redaction Tool
- **Drag-to-create or click-to-place**: Select Whiteout tool from the toolbar and draw a clean whiteout box over any text, signature, or graphic.
- **8-Point Free Resizing**: Freely adjust dimensions without aspect-ratio constraints.
- **Vector PDF Embedding**: Renders true opaque white vector rectangles directly into the final PDF output.

### 3. Standalone Image Insertion Tool
- **Dedicated Image Manager**: Add external graphics, logos, photos, and stamps anywhere on the PDF.
- **Toolbar Dropdown**: Easy upload, library of saved images, and one-click selection.
- **Proportional Resizing & 90° Rotation**: Rotate or resize embedded images with fluid 60fps GPU acceleration.
- **Repeat Support**: Propagate logos or letterheads across all, even, or odd pages with one click.

### 4. Interactive Placement, Repeat & Editing Engine
- **Ghost cursor preview**: Semi-transparent signature/symbol box follows the cursor over PDF pages before placing.
- **Preferred Dimension Persistence**: DTS remembers the dimensions you resized your last signature or image to, applying it to your next placement.
- **Repeat on All Pages Engine**:
  - Mini action bar contains repeat dropdown with dedicated z-index stacking above all canvas elements.
  - **Repeat Options**:
    - **All pages**: Replicates the item across every page of the PDF.
    - **Even pages**: Replicates exclusively onto pages 2, 4, 6...
    - **Odd pages**: Replicates exclusively onto pages 1, 3, 5...
    - **Custom Range**: Replicates onto specific page ranges (e.g. `1-2`, `2,3`).
  - **Synchronized State**: Dragging, resizing, or rotating the source item automatically synchronizes all cloned instances across the document.
- **8-point resizable handles**: nw, ne, sw, se, n, s, e, w.
- **Drag-and-drop repositioning**: Smooth placement with PDF canvas boundary clamping.
- **Rotation**: 90° clockwise step rotation button.
- **Floating mini-action bar**: Duplicate, Rotate, Repeat, and Delete placed items.

### 5. Date & Symbol Stamping
- **Date Stamp Tool**: Toolbar date button with format dropdown (`Feb 3, 2025`, `02/03/2025`, `2025-02-03`, `3 Feb 2025`, `03/02/2025`).
- **Symbols Tool**: Quick-stamping of Checkmarks (`✓`), Crosses (`✗`), and Black Dots (`●`).

### 6. Client-Side PDF Embedding & Export (`PDF-Lib`)
- Zero-latency client-side processing (no proprietary backend needed).
- Precise mathematical coordinate translation from top-left web DOM pixels to bottom-left PDF points (1/72 inch).
- Multi-page PDF support with zoom and thumbnail sidebar.
- Instant download of digitally signed PDF.

---

## 🛠️ Project Structure

```
dts-pdf-editor/
├── index.html              # DTS UI, toolbar, image/sign dropdowns, modal, and PDF canvas
├── css/
│   └── style.css           # DTS design system, compact sign entries, repeat dropdown z-index
├── js/
│   ├── signature-pad.js    # Smooth Bezier curve drawing engine with velocity stroke width
│   ├── signature-modal.js  # 4-tab signature & initials creation, paper bg removal, DTS localStorage
│   ├── pdf-viewer.js       # High-DPI PDF.js multi-page renderer & 3-page sample doc generator
│   ├── pdf-signer.js       # Interactive placement, 8-point resizing, repeat-on-all-pages, whiteout
│   ├── pdf-embedder.js     # PDF-Lib coordinate projection, XObject embedding, whiteout vectors, export
│   └── app.js              # Application lifecycle, image manager, ribbon tools master controller
└── README.md
```

---

## 🖥️ Running the Application

Open `index.html` directly in your browser, or serve it locally:

```bash
# Using Node:
npx serve .

# Or using Python:
python -m http.server 8080
```

Then visit `http://localhost:8080` in your web browser. Click **"or start with a sample authorization document"** to test with an instant pre-built PDF, or upload any PDF from your computer!
