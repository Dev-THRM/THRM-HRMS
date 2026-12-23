import type { PDFDocument, PDFImage } from 'pdf-lib';

/** Real type from the file's first bytes: uploads are often mislabelled (e.g. a WEBP saved as .jpg). */
function sniffImage(buf: Uint8Array): 'png' | 'jpeg' | 'other' {
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  return 'other';
}

/**
 * Embeds an uploaded image (PNG, JPEG, WEBP, ...) in a PDF. PDFs only hold PNG and JPEG, so other
 * formats are converted to JPEG, as are phone photos stored sideways (PDFs ignore EXIF rotation).
 * Throws when the file is not a readable image.
 */
export async function embedUploadedImage(pdfDoc: PDFDocument, data: Uint8Array): Promise<PDFImage> {
  // Copy first: pdf-lib's JPEG reader ignores byteOffset, and MySQL BLOBs are views into a larger
  // packet buffer, so without this every JPEG fails with "SOI not found in JPEG".
  const bytes = new Uint8Array(data);
  const kind = sniffImage(bytes);
  if (kind === 'png') return pdfDoc.embedPng(bytes);

  try {
    // Loaded on demand so the server still starts (and PNG / JPEG still work) if sharp is unavailable
    const { default: sharp } = await import('sharp');
    if (kind === 'jpeg') {
      const { orientation } = await sharp(bytes).metadata();
      if (!orientation || orientation === 1) return await pdfDoc.embedJpg(bytes);
    }
    const jpeg = await sharp(bytes).rotate().flatten({ background: '#ffffff' }).toColourspace('srgb').jpeg({ quality: 90 }).toBuffer();
    return await pdfDoc.embedJpg(new Uint8Array(jpeg));
  } catch (err) {
    if (kind === 'jpeg') return pdfDoc.embedJpg(bytes);
    throw err;
  }
}
