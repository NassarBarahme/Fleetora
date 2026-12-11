import sharp from 'sharp';

/** OD-215: the only accepted upload types, decided from the bytes and never from a name or header. */
export type LogoType = 'png' | 'jpeg' | 'webp' | 'svg';
export type LogoRejection =
  | 'LOGO_EMPTY'
  | 'LOGO_TOO_LARGE'
  | 'LOGO_SVG'
  | 'LOGO_TYPE'
  | 'LOGO_INVALID'
  | 'LOGO_DIMENSIONS';

export const LOGO_MAX_BYTES = 1_048_576;
export const LOGO_MIN_SIDE = 128;
export const LOGO_MAX_SIDE = 2048;
export const LOGO_OUTPUT_SIDE = 512;
export const LOGO_CONTENT_TYPE = 'image/webp';

export class LogoRejected extends Error {
  constructor(readonly code: LogoRejection) {
    super(code);
  }
}

export type ProcessedLogo = { data: Buffer; contentType: typeof LOGO_CONTENT_TYPE; byteSize: number };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const startsWith = (bytes: Buffer, prefix: Buffer, at = 0) =>
  bytes.length >= at + prefix.length && bytes.subarray(at, at + prefix.length).equals(prefix);

/** SVG is scriptable, so it is recognised only to be refused with a clear reason. */
function looksLikeSvg(bytes: Buffer): boolean {
  const head = bytes.subarray(0, 4096).toString('utf8').replace(/^﻿/, '').toLowerCase();
  return head.trimStart().startsWith('<') && /<svg[\s/>]/.test(head);
}

export function detectLogoType(bytes: Buffer): LogoType | null {
  if (startsWith(bytes, PNG_SIGNATURE)) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (startsWith(bytes, Buffer.from('RIFF')) && startsWith(bytes, Buffer.from('WEBP'), 8)) return 'webp';
  return looksLikeSvg(bytes) ? 'svg' : null;
}

/** True when the PNG chunks run from the signature to an IEND chunk that ends the file. */
function pngEndsCleanly(bytes: Buffer): boolean {
  let at = PNG_SIGNATURE.length;
  while (at + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    const next = at + 12 + length;
    if (next > bytes.length) return false;
    if (type === 'IEND') return next === bytes.length;
    at = next;
  }
  return false;
}

/** True when the JPEG segments are well formed and the EOI marker is the last two bytes. */
export function jpegEndsCleanly(bytes: Buffer): boolean {
  let at = 2;
  while (at + 2 <= bytes.length) {
    if (bytes[at] !== 0xff) return false;
    const marker = bytes[at + 1];
    if (marker === 0xff) { at += 1; continue; }
    if (marker === 0xd9) return at + 2 === bytes.length;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue; }
    if (at + 4 > bytes.length) return false;
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2) return false;
    at += 2 + length;
    if (marker === 0xda) {
      // Entropy-coded data: skip byte stuffing (FF00) and restart markers (FFD0..FFD7).
      while (at + 1 < bytes.length) {
        if (bytes[at] === 0xff && bytes[at + 1] !== 0x00 && !(bytes[at + 1] >= 0xd0 && bytes[at + 1] <= 0xd7) && bytes[at + 1] !== 0xff) break;
        at += 1;
      }
    }
  }
  return false;
}

/** True when the RIFF size field accounts for every byte of the file. */
function webpEndsCleanly(bytes: Buffer): boolean {
  return bytes.length >= 12 && bytes.readUInt32LE(4) + 8 === bytes.length;
}

const ENDS_CLEANLY: Record<Exclude<LogoType, 'svg'>, (bytes: Buffer) => boolean> = {
  png: pngEndsCleanly,
  jpeg: jpegEndsCleanly,
  webp: webpEndsCleanly,
};

/**
 * OD-215: validates an uploaded logo and returns the only bytes that are ever stored,
 * a 512 by 512 WebP produced by re-encoding. Re-encoding drops every metadata block
 * (EXIF, GPS, XMP, ICC, comments) and anything appended to or hidden in the original.
 */
export async function processLogo(bytes: Buffer): Promise<ProcessedLogo> {
  if (bytes.length === 0) throw new LogoRejected('LOGO_EMPTY');
  if (bytes.length > LOGO_MAX_BYTES) throw new LogoRejected('LOGO_TOO_LARGE');
  const type = detectLogoType(bytes);
  if (type === 'svg') throw new LogoRejected('LOGO_SVG');
  if (type === null) throw new LogoRejected('LOGO_TYPE');
  // A file with anything after the image (a script, an archive, a binary) is refused, not trimmed.
  if (!ENDS_CLEANLY[type](bytes)) throw new LogoRejected('LOGO_INVALID');

  try {
    const options = { failOn: 'warning', limitInputPixels: LOGO_MAX_SIDE * LOGO_MAX_SIDE } as const;
    // The header is read first so an oversized image is refused before any pixel is decoded.
    const { width, height } = await sharp(bytes, { ...options, limitInputPixels: false }).metadata();
    if (!width || !height) throw new LogoRejected('LOGO_INVALID');
    if (width < LOGO_MIN_SIDE || height < LOGO_MIN_SIDE || width > LOGO_MAX_SIDE || height > LOGO_MAX_SIDE)
      throw new LogoRejected('LOGO_DIMENSIONS');
    const data = await sharp(bytes, options)
      .rotate()
      .resize(LOGO_OUTPUT_SIDE, LOGO_OUTPUT_SIDE, { fit: 'cover', position: 'centre' })
      .webp({ quality: 86 })
      .toBuffer();
    return { data, contentType: LOGO_CONTENT_TYPE, byteSize: data.length };
  } catch (error) {
    if (error instanceof LogoRejected) throw error;
    throw new LogoRejected('LOGO_INVALID');
  }
}
