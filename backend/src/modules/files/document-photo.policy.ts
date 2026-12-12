import sharp from 'sharp';
import { jpegEndsCleanly } from '../companies/company-logo.policy.js';

/** OD-241: limits per kind of document photo. */
export type DocumentPhotoLimits = { maxBytes: number; minSide: number; maxSide: number; outputSide: number; quality: number };

export const LICENSE_PHOTO_LIMITS: DocumentPhotoLimits = { maxBytes: 2 * 1024 * 1024, minSide: 200, maxSide: 6000, outputSide: 1600, quality: 85 };
/** OD-245: incident photos, 1.5 MB each. */
export const INCIDENT_PHOTO_LIMITS: DocumentPhotoLimits = { maxBytes: 1_572_864, minSide: 200, maxSide: 6000, outputSide: 1600, quality: 82 };
export const PROFILE_PHOTO_LIMITS: DocumentPhotoLimits = { maxBytes: 300 * 1024, minSide: 64, maxSide: 2048, outputSide: 512, quality: 85 };

export type DocumentRejection = 'FILE_EMPTY' | 'FILE_TOO_LARGE' | 'FILE_TYPE' | 'FILE_INVALID_IMAGE' | 'FILE_DIMENSIONS';

export class DocumentRejected extends Error {
  constructor(readonly code: DocumentRejection) {
    super(code);
  }
}

export type ProcessedDocument = { data: Buffer; width: number; height: number };

/**
 * JPEG only (content type and magic bytes), well formed with nothing appended,
 * sane dimensions; re-encoded server-side without EXIF, GPS, XMP or ICC.
 */
export async function processDocumentPhoto(bytes: Buffer, contentType: string | undefined, limits: DocumentPhotoLimits): Promise<ProcessedDocument> {
  if (bytes.length === 0) throw new DocumentRejected('FILE_EMPTY');
  if (bytes.length > limits.maxBytes) throw new DocumentRejected('FILE_TOO_LARGE');
  if ((contentType ?? '').split(';')[0]?.trim().toLowerCase() !== 'image/jpeg') throw new DocumentRejected('FILE_TYPE');
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) throw new DocumentRejected('FILE_TYPE');
  if (!jpegEndsCleanly(bytes)) throw new DocumentRejected('FILE_INVALID_IMAGE');
  try {
    const options = { failOn: 'warning', limitInputPixels: limits.maxSide * limits.maxSide } as const;
    const { width, height } = await sharp(bytes, { ...options, limitInputPixels: false }).metadata();
    if (!width || !height) throw new DocumentRejected('FILE_INVALID_IMAGE');
    if (Math.min(width, height) < limits.minSide || Math.max(width, height) > limits.maxSide) throw new DocumentRejected('FILE_DIMENSIONS');
    const { data, info } = await sharp(bytes, options)
      .rotate()
      .resize(limits.outputSide, limits.outputSide, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: limits.quality })
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch (error) {
    if (error instanceof DocumentRejected) throw error;
    throw new DocumentRejected('FILE_INVALID_IMAGE');
  }
}
