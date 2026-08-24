// The invoice banner is the picture a business puts at the top of what it hands a customer:
// invoices, payment slips and printed reports. One banner belongs to the whole workspace, is
// set on the profile screen and rides along in the app settings.
//
// It is kept as a JPEG data URL. JPEG is the one format the app's hand-rolled PDF writers can
// embed without shipping a decoder — DCTDecode takes the file's own bytes — and a data URL
// travels through the settings API, print windows and share sheets without needing anywhere to
// host it. Whatever the user picks is re-encoded to JPEG on the way in, so a PNG logo and a
// photographed shop board both end up in the same shape.

/** Longest edge kept after re-encoding: sharp enough for print, small enough for one settings row. */
const MAX_EDGE = 1400;
const JPEG_QUALITY = 0.82;

/** A data URL past this is refused: the settings request would bounce and every PDF would bloat. */
export const MAX_BANNER_CHARS = 1_400_000;

/**
 * The supplied POS letterhead. A workspace-uploaded banner always takes precedence, but this
 * keeps the standard receipt branded before a super admin has saved a replacement.
 */
export const DEFAULT_POS_RECEIPT_BANNER = '/invoice-banner.png';

/** Only the shape this module writes is ever handed on to a document. */
export const isInvoiceBanner = (value: unknown): value is string =>
    typeof value === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(value);

/** Chooses the saved workspace banner, falling back to the bundled POS receipt letterhead. */
export const receiptBannerSource = (banner: unknown) =>
    typeof banner === 'string' && banner.trim() ? banner : DEFAULT_POS_RECEIPT_BANNER;

/**
 * PDF writers can embed JPEG bytes directly, while the bundled receipt letterhead is a PNG.
 * Convert that local fallback just for PDF output; it is never written back to settings.
 */
export const receiptPdfBanner = async (banner: unknown): Promise<string> => {
    const source = receiptBannerSource(banner);
    if (isInvoiceBanner(source)) return source;

    return new Promise((resolve) => {
        const image = new Image();
        image.onload = () => {
            const scale = Math.min(1, MAX_EDGE / Math.max(image.naturalWidth, image.naturalHeight, 1));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
            const context = canvas.getContext('2d');
            if (!context) {
                resolve('');
                return;
            }

            context.fillStyle = '#ffffff';
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
            resolve(isInvoiceBanner(dataUrl) && dataUrl.length <= MAX_BANNER_CHARS ? dataUrl : '');
        };
        image.onerror = () => resolve('');
        image.src = source;
    });
};

/**
 * Reads a picked file and normalises it to a JPEG data URL. Rejects with a message meant for
 * the user rather than a console.
 */
export const readInvoiceBanner = (file: File) => new Promise<string>((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
        reject(new Error('Pick an image file for the banner.'));
        return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('That image could not be read.'));
    reader.onload = () => {
        const image = new Image();
        image.onerror = () => reject(new Error('That image could not be read.'));
        image.onload = () => {
            const scale = Math.min(1, MAX_EDGE / Math.max(image.width, image.height, 1));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(image.width * scale));
            canvas.height = Math.max(1, Math.round(image.height * scale));
            const context = canvas.getContext('2d');
            if (!context) {
                reject(new Error('That image could not be prepared for printing.'));
                return;
            }

            // JPEG has no transparency, so the clear corners of a PNG logo would come out black.
            // Painting the paper's own white underneath first keeps them white.
            context.fillStyle = '#ffffff';
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(image, 0, 0, canvas.width, canvas.height);

            const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
            if (!isInvoiceBanner(dataUrl)) {
                reject(new Error('That image could not be prepared for printing.'));
                return;
            }
            if (dataUrl.length > MAX_BANNER_CHARS) {
                reject(new Error('That image is too heavy — try a smaller one.'));
                return;
            }
            resolve(dataUrl);
        };
        image.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
});

/**
 * The banner as an `<img>` for the print templates, or an empty string when the workspace has
 * none. The data URL is checked rather than escaped: nothing but base64 JPEG reaches the markup.
 */
export const bannerImageHtml = (banner: unknown, style = 'max-height:74px;max-width:260px;display:block') =>
    (isInvoiceBanner(banner) ? `<img src="${banner}" alt="" style="${style}" />` : '');

// ── PDF embedding ──────────────────────────────────────────────────────────────────────

export interface PdfBanner {
    /** The JPEG file itself, one character per byte. */
    jpeg: string;
    width: number;
    height: number;
    colorSpace: 'DeviceGray' | 'DeviceRGB' | 'DeviceCMYK';
}

/** Reads the frame header for the pixel size and channel count. Null if this is not a JPEG. */
const readJpegFrame = (jpeg: string) => {
    let offset = 2;
    while (offset + 9 < jpeg.length) {
        if (jpeg.charCodeAt(offset) !== 0xff) {
            offset += 1;
            continue;
        }
        const marker = jpeg.charCodeAt(offset + 1);
        // Standalone markers carry no length word to skip over.
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
            offset += 2;
            continue;
        }
        const length = (jpeg.charCodeAt(offset + 2) << 8) | jpeg.charCodeAt(offset + 3);
        // Every SOFn but the huffman, arithmetic and DNL markers opens a frame.
        const isFrame = marker >= 0xc0 && marker <= 0xcf
            && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isFrame) {
            return {
                height: (jpeg.charCodeAt(offset + 5) << 8) | jpeg.charCodeAt(offset + 6),
                width: (jpeg.charCodeAt(offset + 7) << 8) | jpeg.charCodeAt(offset + 8),
                components: jpeg.charCodeAt(offset + 9),
            };
        }
        if (length <= 0) return null;
        offset += 2 + length;
    }
    return null;
};

/** The banner ready to be written into a PDF, or null when there is nothing usable to draw. */
export const pdfBanner = (banner: unknown): PdfBanner | null => {
    if (!isInvoiceBanner(banner)) return null;

    let jpeg = '';
    try {
        jpeg = atob(banner.slice(banner.indexOf(',') + 1));
    } catch {
        return null;
    }

    const frame = readJpegFrame(jpeg);
    if (!frame || !frame.width || !frame.height) return null;

    return {
        jpeg,
        width: frame.width,
        height: frame.height,
        colorSpace: frame.components === 1 ? 'DeviceGray' : frame.components === 4 ? 'DeviceCMYK' : 'DeviceRGB',
    };
};

/** The largest the banner may be drawn inside the space a document header can spare. */
export const pdfBannerBox = (banner: PdfBanner, maxWidth: number, maxHeight: number) => {
    const scale = Math.min(maxWidth / banner.width, maxHeight / banner.height, 1);
    return {
        width: Math.round(banner.width * scale),
        height: Math.round(banner.height * scale),
    };
};

/** The image XObject. Its stream is the JPEG untouched, which is why PDFs must go out as bytes. */
export const pdfBannerObject = (banner: PdfBanner) =>
    `<< /Type /XObject /Subtype /Image /Width ${banner.width} /Height ${banner.height}`
    + ` /ColorSpace /${banner.colorSpace} /BitsPerComponent 8 /Filter /DCTDecode`
    + ` /Length ${banner.jpeg.length} >>\nstream\n${banner.jpeg}\nendstream`;

/** Content-stream command that paints the banner into the given box. */
export const pdfDrawBanner = (name: string, x: number, y: number, width: number, height: number) =>
    `q ${width} 0 0 ${height} ${x} ${y} cm /${name} Do Q`;

/**
 * Turns the assembled PDF into a file. The source is treated as one character per byte, so the
 * JPEG inside a banner survives — handing the string straight to `Blob` would re-encode it as
 * UTF-8 and every byte above 127 would double, leaving a file no reader can open.
 */
export const pdfBlob = (pdf: string) => {
    const bytes = new Uint8Array(pdf.length);
    for (let index = 0; index < pdf.length; index += 1) {
        bytes[index] = pdf.charCodeAt(index) & 0xff;
    }
    return new Blob([bytes], { type: 'application/pdf' });
};
