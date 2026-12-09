/**
 * Client-side ZIP archive builder utility.
 * Uses JSZip when available, with a zero-dependency IEEE CRC32 + ZIP Store fallback
 * so multi-image downloads work reliably offline or under restricted networks.
 */
class ZipBuilder {
    static _crcTable = null;

    static _getCrcTable() {
        if (ZipBuilder._crcTable) return ZipBuilder._crcTable;
        const table = new Uint32Array(256);
        for (let i = 0; i < 256; i++) {
            let c = i;
            for (let k = 0; k < 8; k++) {
                c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            }
            table[i] = c >>> 0;
        }
        ZipBuilder._crcTable = table;
        return table;
    }

    static crc32(bytes) {
        const table = ZipBuilder._getCrcTable();
        let crc = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) {
            crc = table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        }
        return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    static dataUrlToUint8Array(dataUrl) {
        const commaIdx = dataUrl.indexOf(',');
        const base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
        const binary = atob(base64);
        const len = binary.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    }

    static async createZipBlob(entries) {
        if (!entries || entries.length === 0) {
            throw new Error('No files provided for ZIP export.');
        }

        if (window.JSZip) {
            const zip = new window.JSZip();
            for (const entry of entries) {
                const bytes = entry.data instanceof Uint8Array
                    ? entry.data
                    : ZipBuilder.dataUrlToUint8Array(entry.dataUrl);
                zip.file(entry.name, bytes);
            }
            return await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
        }

        return ZipBuilder._buildStoreZipBlob(entries);
    }

    static _buildStoreZipBlob(entries) {
        const encoder = new TextEncoder();
        const localParts = [];
        const centralParts = [];
        let offset = 0;

        const now = new Date();
        const dosTime = ((now.getHours() & 0x1F) << 11) | ((now.getMinutes() & 0x3F) << 5) | ((now.getSeconds() >> 1) & 0x1F);
        const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7F) << 9) | (((now.getMonth() + 1) & 0x0F) << 5) | (now.getDate() & 0x1F);

        for (const entry of entries) {
            const nameBytes = encoder.encode(entry.name);
            const data = entry.data instanceof Uint8Array
                ? entry.data
                : ZipBuilder.dataUrlToUint8Array(entry.dataUrl);
            const crc = ZipBuilder.crc32(data);
            const size = data.length;

            // Local File Header (30 bytes + filename)
            const localHeader = new ArrayBuffer(30 + nameBytes.length);
            const lv = new DataView(localHeader);
            lv.setUint32(0, 0x04034B50, true);
            lv.setUint16(4, 20, true);
            lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
            lv.setUint16(8, 0, true); // Store
            lv.setUint16(10, dosTime, true);
            lv.setUint16(12, dosDate, true);
            lv.setUint32(14, crc, true);
            lv.setUint32(18, size, true);
            lv.setUint32(22, size, true);
            lv.setUint16(26, nameBytes.length, true);
            lv.setUint16(28, 0, true);
            new Uint8Array(localHeader, 30).set(nameBytes);

            localParts.push(new Uint8Array(localHeader), data);

            // Central Directory File Header (46 bytes + filename)
            const centralHeader = new ArrayBuffer(46 + nameBytes.length);
            const cv = new DataView(centralHeader);
            cv.setUint32(0, 0x02014B50, true);
            cv.setUint16(4, 20, true);
            cv.setUint16(6, 20, true);
            cv.setUint16(8, 0x0800, true);
            cv.setUint16(10, 0, true);
            cv.setUint16(12, dosTime, true);
            cv.setUint16(14, dosDate, true);
            cv.setUint32(16, crc, true);
            cv.setUint32(20, size, true);
            cv.setUint32(24, size, true);
            cv.setUint16(28, nameBytes.length, true);
            cv.setUint16(30, 0, true);
            cv.setUint16(32, 0, true);
            cv.setUint16(34, 0, true);
            cv.setUint16(36, 0, true);
            cv.setUint32(38, 0, true);
            cv.setUint32(42, offset, true);
            new Uint8Array(centralHeader, 46).set(nameBytes);

            centralParts.push(new Uint8Array(centralHeader));
            offset += 30 + nameBytes.length + size;
        }

        const centralSize = centralParts.reduce((acc, part) => acc + part.length, 0);

        // End of Central Directory Record (22 bytes)
        const eocd = new ArrayBuffer(22);
        const ev = new DataView(eocd);
        ev.setUint32(0, 0x06054B50, true);
        ev.setUint16(4, 0, true);
        ev.setUint16(6, 0, true);
        ev.setUint16(8, entries.length, true);
        ev.setUint16(10, entries.length, true);
        ev.setUint32(12, centralSize, true);
        ev.setUint32(16, offset, true);
        ev.setUint16(20, 0, true);

        return new Blob([...localParts, ...centralParts, new Uint8Array(eocd)], { type: 'application/zip' });
    }
}

window.ZipBuilder = ZipBuilder;
