import sharp from 'sharp';
import { jpegEndsCleanly } from '../companies/company-logo.policy.js';

/** OD-235: upload limits. The app sends at most 1280 px at quality ~80. */
export const PROOF_MAX_BYTES = 1_572_864; // 1.5 MB
export const PROOF_MIN_SIDE = 200;
export const PROOF_MAX_SIDE = 4096;
export const PROOF_OUTPUT_SIDE = 1600;

export type ProofRejection =
  | 'PROOF_EMPTY'
  | 'PROOF_TOO_LARGE'
  | 'PROOF_TYPE'
  | 'PROOF_INVALID_IMAGE'
  | 'PROOF_DIMENSIONS';

export class ProofRejected extends Error {
  constructor(readonly code: ProofRejection) {
    super(code);
  }
}

export type ProcessedProof = { data: Buffer; width: number; height: number };

/**
 * Validates an uploaded delivery photo (JPEG only, by content type and magic
 * bytes, well formed, nothing appended, sane dimensions) and returns the only
 * bytes that are stored: a re-encoded JPEG without EXIF, GPS, XMP or ICC.
 */
export async function processProofPhoto(bytes: Buffer, contentType: string | undefined): Promise<ProcessedProof> {
  if (bytes.length === 0) throw new ProofRejected('PROOF_EMPTY');
  if (bytes.length > PROOF_MAX_BYTES) throw new ProofRejected('PROOF_TOO_LARGE');
  if ((contentType ?? '').split(';')[0]?.trim().toLowerCase() !== 'image/jpeg') throw new ProofRejected('PROOF_TYPE');
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) throw new ProofRejected('PROOF_TYPE');
  if (!jpegEndsCleanly(bytes)) throw new ProofRejected('PROOF_INVALID_IMAGE');
  try {
    const options = { failOn: 'warning', limitInputPixels: PROOF_MAX_SIDE * PROOF_MAX_SIDE } as const;
    const { width, height } = await sharp(bytes, { ...options, limitInputPixels: false }).metadata();
    if (!width || !height) throw new ProofRejected('PROOF_INVALID_IMAGE');
    const long = Math.max(width, height), short = Math.min(width, height);
    if (short < PROOF_MIN_SIDE || long > PROOF_MAX_SIDE) throw new ProofRejected('PROOF_DIMENSIONS');
    // Without withMetadata(), sharp writes no EXIF, XMP or ICC; rotate() applies the orientation first.
    const { data, info } = await sharp(bytes, options)
      .rotate()
      .resize(PROOF_OUTPUT_SIDE, PROOF_OUTPUT_SIDE, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch (error) {
    if (error instanceof ProofRejected) throw error;
    throw new ProofRejected('PROOF_INVALID_IMAGE');
  }
}
