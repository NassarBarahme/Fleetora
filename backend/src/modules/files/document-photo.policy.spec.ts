import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { DocumentRejected, LICENSE_PHOTO_LIMITS, PROFILE_PHOTO_LIMITS, processDocumentPhoto } from './document-photo.policy.js';

const jpeg = (w: number, h: number, exif = false) => {
  const image = sharp({ create: { width: w, height: h, channels: 3, background: { r: 20, g: 90, b: 160 } } }).jpeg({ quality: 80 });
  return (exif ? image.withMetadata({ exif: { IFD0: { Make: 'FixtureCam' } } }) : image).toBuffer();
};
const code = async (promise: Promise<unknown>) => {
  try { await promise; return 'OK'; } catch (error) { return error instanceof DocumentRejected ? error.code : 'OTHER'; }
};

describe('OD-241 document photos', () => {
  it('re-encodes a JPEG without metadata and bounds the size', async () => {
    const out = await processDocumentPhoto(await jpeg(2400, 1600, true), 'image/jpeg', LICENSE_PHOTO_LIMITS);
    expect(Math.max(out.width, out.height)).toBe(1600);
    expect((await sharp(out.data).metadata()).exif).toBeUndefined();
    expect(out.data.includes(Buffer.from('FixtureCam'))).toBe(false);
  });
  it('profile photos are at most 512 px', async () => {
    const out = await processDocumentPhoto(await jpeg(900, 900), 'image/jpeg', PROFILE_PHOTO_LIMITS);
    expect(out.width).toBe(512);
  });
  it('rejects wrong type, wrong magic, appended bytes, empty, oversize and tiny images', async () => {
    const good = await jpeg(400, 400);
    const png = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#fff' } }).png().toBuffer();
    expect(await code(processDocumentPhoto(good, 'image/png', LICENSE_PHOTO_LIMITS))).toBe('FILE_TYPE');
    expect(await code(processDocumentPhoto(png, 'image/jpeg', LICENSE_PHOTO_LIMITS))).toBe('FILE_TYPE');
    expect(await code(processDocumentPhoto(Buffer.concat([good, Buffer.from('<script>')]), 'image/jpeg', LICENSE_PHOTO_LIMITS))).toBe('FILE_INVALID_IMAGE');
    expect(await code(processDocumentPhoto(Buffer.alloc(0), 'image/jpeg', LICENSE_PHOTO_LIMITS))).toBe('FILE_EMPTY');
    expect(await code(processDocumentPhoto(Buffer.alloc(PROFILE_PHOTO_LIMITS.maxBytes + 1, 0xff), 'image/jpeg', PROFILE_PHOTO_LIMITS))).toBe('FILE_TOO_LARGE');
    expect(await code(processDocumentPhoto(await jpeg(100, 100), 'image/jpeg', LICENSE_PHOTO_LIMITS))).toBe('FILE_DIMENSIONS');
  });
});
