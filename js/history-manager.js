/**
 * Centralized Undo / Redo Snapshot History Manager for the DTS PDF Editor.
 * Tracks changes across placed items (signatures, images, dates, symbols, whiteouts),
 * text edits, watermarks, and headers/footers.
 */
class HistoryManager {
    constructor(options = {}) {
        this.maxSnapshots = options.maxSnapshots || 60;
        this.undoStack = [];
        this.redoStack = [];
        this.isRestoring = false;
        this.providers = {
            signer: null,
            textEditor: null,
            watermarkHeader: null
        };
        this.onStateChange = options.onStateChange || (() => {});
    }

    registerProviders(providers) {
        Object.assign(this.providers, providers);
    }

    _captureSnapshot(label = 'Edit') {
        return {
            label,
            timestamp: Date.now(),
            signer: this.providers.signer ? this.providers.signer.exportState() : [],
            textEditor: this.providers.textEditor ? this.providers.textEditor.exportState() : [],
            watermarkHeader: this.providers.watermarkHeader ? this.providers.watermarkHeader.exportState() : null
        };
    }

    _snapshotsEqual(a, b) {
        if (!a || !b) return false;
        try {
            return JSON.stringify(a.signer) === JSON.stringify(b.signer) &&
                   JSON.stringify(a.textEditor) === JSON.stringify(b.textEditor) &&
                   JSON.stringify(a.watermarkHeader) === JSON.stringify(b.watermarkHeader);
        } catch (e) {
            return false;
        }
    }

    reset() {
        this.undoStack = [this._captureSnapshot('Initial document')];
        this.redoStack = [];
        this.updateUI();
    }

    record(label = 'Edit') {
        if (this.isRestoring) return false;
        const snap = this._captureSnapshot(label);
        const top = this.undoStack[this.undoStack.length - 1];
        if (top && this._snapshotsEqual(top, snap)) {
            return false;
        }
        this.undoStack.push(snap);
        if (this.undoStack.length > this.maxSnapshots) {
            this.undoStack.shift();
        }
        this.redoStack = [];
        this.updateUI();
        return true;
    }

    canUndo() {
        return this.undoStack.length > 1;
    }

    canRedo() {
        return this.redoStack.length > 0;
    }

    undo() {
        if (!this.canUndo() || this.isRestoring) return false;
        const current = this.undoStack.pop();
        this.redoStack.push(current);
        const prev = this.undoStack[this.undoStack.length - 1];
        this._restoreSnapshot(prev);
        this.updateUI();
        if (window.showToast) {
            window.showToast(`Undid: ${current.label}`);
        }
        return true;
    }

    redo() {
        if (!this.canRedo() || this.isRestoring) return false;
        const next = this.redoStack.pop();
        this.undoStack.push(next);
        this._restoreSnapshot(next);
        this.updateUI();
        if (window.showToast) {
            window.showToast(`Redid: ${next.label}`);
        }
        return true;
    }

    _restoreSnapshot(snap) {
        if (!snap) return;
        this.isRestoring = true;
        try {
            if (this.providers.signer) {
                this.providers.signer.restoreState(snap.signer || []);
            }
            if (this.providers.textEditor) {
                this.providers.textEditor.restoreState(snap.textEditor || []);
            }
            if (this.providers.watermarkHeader && snap.watermarkHeader) {
                this.providers.watermarkHeader.restoreState(snap.watermarkHeader);
            }
        } finally {
            this.isRestoring = false;
        }
    }

    updateUI() {
        const undoBtn = document.getElementById('undoBtn');
        const redoBtn = document.getElementById('redoBtn');
        if (undoBtn) {
            undoBtn.disabled = !this.canUndo();
            const top = this.undoStack[this.undoStack.length - 1];
            undoBtn.title = this.canUndo() && top ? `Undo: ${top.label} (Ctrl+Z)` : 'Nothing to undo (Ctrl+Z)';
        }
        if (redoBtn) {
            redoBtn.disabled = !this.canRedo();
            const next = this.redoStack[this.redoStack.length - 1];
            redoBtn.title = this.canRedo() && next ? `Redo: ${next.label} (Ctrl+Y)` : 'Nothing to redo (Ctrl+Y)';
        }
        this.onStateChange({ canUndo: this.canUndo(), canRedo: this.canRedo() });
    }
}

window.HistoryManager = HistoryManager;
