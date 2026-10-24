/* Smooth Bezier Curve Signature Pad Engine (Zero external dependencies) */
class SmoothSignaturePad {
    constructor(canvas, options = {}) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.strokeColor = options.strokeColor || '#000000';
        this.minWidth = options.minWidth || 1.5;
        this.maxWidth = options.maxWidth || 3.5;
        this.velocityFilterWeight = options.velocityFilterWeight || 0.7;
        
        this._points = [];
        this._lastVelocity = 0;
        this._lastWidth = (this.minWidth + this.maxWidth) / 2;
        this._isEmpty = true;
        this._isDrawing = false;
        
        this._handleMouseDown = this._handleMouseDown.bind(this);
        this._handleMouseMove = this._handleMouseMove.bind(this);
        this._handleMouseUp = this._handleMouseUp.bind(this);
        this._handleTouchStart = this._handleTouchStart.bind(this);
        this._handleTouchMove = this._handleTouchMove.bind(this);
        this._handleTouchEnd = this._handleTouchEnd.bind(this);
        
        this._initEvents();
    }
    
    _initEvents() {
        this.canvas.style.touchAction = 'none';
        this.canvas.addEventListener('mousedown', this._handleMouseDown);
        window.addEventListener('mousemove', this._handleMouseMove);
        window.addEventListener('mouseup', this._handleMouseUp);
        
        this.canvas.addEventListener('touchstart', this._handleTouchStart, { passive: false });
        window.addEventListener('touchmove', this._handleTouchMove, { passive: false });
        window.addEventListener('touchend', this._handleTouchEnd, { passive: false });
    }
    
    setStrokeColor(color) {
        this.strokeColor = color;
    }
    
    clear() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this._points = [];
        this._lastVelocity = 0;
        this._lastWidth = (this.minWidth + this.maxWidth) / 2;
        this._isEmpty = true;
    }
    
    isEmpty() {
        return this._isEmpty;
    }
    
    _getCanvasCoords(e) {
        const rect = this.canvas.getBoundingClientRect();
        const scaleX = this.canvas.width / rect.width;
        const scaleY = this.canvas.height / rect.height;
        const clientX = e.clientX !== undefined ? e.clientX : (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
        const clientY = e.clientY !== undefined ? e.clientY : (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
        
        return {
            x: (clientX - rect.left) * scaleX,
            y: (clientY - rect.top) * scaleY,
            time: Date.now()
        };
    }
    
    _handleMouseDown(e) {
        if (e.button !== 0) return;
        this._isDrawing = true;
        this._points = [];
        const point = this._getCanvasCoords(e);
        this._addPoint(point);
    }
    
    _handleMouseMove(e) {
        if (!this._isDrawing) return;
        const point = this._getCanvasCoords(e);
        this._addPoint(point);
    }
    
    _handleMouseUp(e) {
        if (!this._isDrawing) return;
        this._isDrawing = false;
        this._points = [];
    }
    
    _handleTouchStart(e) {
        e.preventDefault();
        this._isDrawing = true;
        this._points = [];
        const point = this._getCanvasCoords(e);
        this._addPoint(point);
    }
    
    _handleTouchMove(e) {
        if (!this._isDrawing) return;
        e.preventDefault();
        const point = this._getCanvasCoords(e);
        this._addPoint(point);
    }
    
    _handleTouchEnd(e) {
        if (!this._isDrawing) return;
        this._isDrawing = false;
        this._points = [];
    }
    
    _addPoint(point) {
        this._points.push(point);
        if (this._points.length > 2) {
            if (this._points.length === 3) {
                this._points.unshift(this._points[0]);
            }
            
            const p0 = this._points[0];
            const p1 = this._points[1];
            const p2 = this._points[2];
            const p3 = this._points[3];
            
            const curve = this._calculateCurve(p0, p1, p2, p3);
            this._drawCurve(curve);
            this._points.shift();
            this._isEmpty = false;
        } else if (this._points.length === 1) {
            // Draw a single dot
            this.ctx.fillStyle = this.strokeColor;
            this.ctx.beginPath();
            this.ctx.arc(point.x, point.y, this.minWidth, 0, Math.PI * 2);
            this.ctx.fill();
            this._isEmpty = false;
        }
    }
    
    _calculateCurve(p0, p1, p2, p3) {
        const c1x = (p0.x + p1.x) / 2;
        const c1y = (p0.y + p1.y) / 2;
        const c2x = (p1.x + p2.x) / 2;
        const c2y = (p1.y + p2.y) / 2;
        const c3x = (p2.x + p3.x) / 2;
        const c3y = (p2.y + p3.y) / 2;
        
        const len1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        const len2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const len3 = Math.hypot(p3.x - p2.x, p3.y - p2.y);
        
        const k1 = len1 / (len1 + len2);
        const k2 = len2 / (len2 + len3);
        
        const m1x = c1x + (c2x - c1x) * k1;
        const m1y = c1y + (c2y - c1y) * k1;
        const m2x = c2x + (c3x - c2x) * k2;
        const m2y = c2y + (c3y - c2y) * k2;
        
        const ctrl1x = m1x + (c2x - m1x) - (m1x - p1.x);
        const ctrl1y = m1y + (c2y - m1y) - (m1y - p1.y);
        const ctrl2x = m2x + (c2x - m2x) - (m2x - p2.x);
        const ctrl2y = m2y + (c2y - m2y) - (m2y - p2.y);
        
        const velocity = (len2 / ((p2.time - p1.time) || 16));
        const filteredVelocity = this.velocityFilterWeight * velocity + (1 - this.velocityFilterWeight) * this._lastVelocity;
        
        // Calculate dynamic stroke width from velocity
        const width = Math.max(this.maxWidth / (filteredVelocity * 0.8 + 1), this.minWidth);
        const curve = {
            startPoint: p1,
            control1: { x: ctrl1x, y: ctrl1y },
            control2: { x: ctrl2x, y: ctrl2y },
            endPoint: p2,
            startWidth: this._lastWidth,
            endWidth: width
        };
        
        this._lastVelocity = filteredVelocity;
        this._lastWidth = width;
        return curve;
    }
    
    _drawCurve(curve) {
        const ctx = this.ctx;
        ctx.fillStyle = this.strokeColor;
        ctx.strokeStyle = this.strokeColor;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        
        const steps = 16;
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const t2 = t * t;
            const t3 = t2 * t;
            const u = 1 - t;
            const u2 = u * u;
            const u3 = u2 * u;
            
            const x = u3 * curve.startPoint.x + 3 * u2 * t * curve.control1.x + 3 * u * t2 * curve.control2.x + t3 * curve.endPoint.x;
            const y = u3 * curve.startPoint.y + 3 * u2 * t * curve.control1.y + 3 * u * t2 * curve.control2.y + t3 * curve.endPoint.y;
            const width = curve.startWidth + t * (curve.endWidth - curve.startWidth);
            
            ctx.beginPath();
            ctx.arc(x, y, width / 2, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    
    // Trim transparent borders and export as high-resolution PNG
    toTrimmedDataURL() {
        if (this._isEmpty) return null;
        return SmoothSignaturePad.trimCanvas(this.canvas);
    }
    
    static trimCanvas(canvas) {
        const ctx = canvas.getContext('2d');
        const width = canvas.width;
        const height = canvas.height;
        const imgData = ctx.getImageData(0, 0, width, height);
        const data = imgData.data;
        
        let minX = width, minY = height, maxX = 0, maxY = 0;
        let found = false;
        
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const alpha = data[(y * width + x) * 4 + 3];
                if (alpha > 10) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                    found = true;
                }
            }
        }
        
        if (!found) return null;
        
        // Add 10px padding
        const padding = 10;
        minX = Math.max(0, minX - padding);
        minY = Math.max(0, minY - padding);
        maxX = Math.min(width - 1, maxX + padding);
        maxY = Math.min(height - 1, maxY + padding);
        
        const trimWidth = maxX - minX + 1;
        const trimHeight = maxY - minY + 1;
        
        const trimmedCanvas = document.createElement('canvas');
        trimmedCanvas.width = trimWidth;
        trimmedCanvas.height = trimHeight;
        const tCtx = trimmedCanvas.getContext('2d');
        tCtx.drawImage(canvas, minX, minY, trimWidth, trimHeight, 0, 0, trimWidth, trimHeight);
        
        return trimmedCanvas.toDataURL('image/png');
    }
}

window.SmoothSignaturePad = SmoothSignaturePad;
