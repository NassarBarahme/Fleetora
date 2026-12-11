import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { processProofPhoto, ProofRejected, PROOF_MAX_BYTES } from './proof-photo.policy.js';

const photo = (width = 1280, height = 960, withExif = false) => {
  const image = sharp({ create: { width, height, channels: 3, background: { r: 30, g: 90, b: 160 } } }).jpeg({ quality: 80 });
  return (withExif
    ? image.withMetadata({ exif: { IFD0: { Make: 'FixtureCam', Model: 'Fixture 1' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '32/1 13/1 0/1' } } })
    : image
  ).toBuffer();
};
const code = async (promise: Promise<unknown>) => {
  try { await promise; return 'accepted'; } catch (error) { return error instanceof ProofRejected ? error.code : 'other'; }
};

describe('OD-235 processProofPhoto', () => {
  it('accepts a JPEG, re-encodes it within bounds and drops EXIF and GPS', async () => {
    const original = await photo(1280, 960, true);
    expect((await sharp(original).metadata()).exif).toBeDefined();
    const result = await processProofPhoto(original, 'image/jpeg');
    const metadata = await sharp(result.data).metadata();
    expect(metadata.format).toBe('jpeg');
    expect(metadata.exif).toBeUndefined();
    expect(metadata.icc).toBeUndefined();
    expect(result.data.includes(Buffer.from('FixtureCam'))).toBe(false);
    expect({ width: result.width, height: result.height }).toEqual({ width: 1280, height: 960 });
    expect(result.data.length).toBeLessThanOrEqual(PROOF_MAX_BYTES);
  });

  it('refuses empty, too large, a wrong content type, wrong magic bytes, a corrupted file and bad dimensions', async () => {
    const good = await photo();
    expect(await code(processProofPhoto(Buffer.alloc(0), 'image/jpeg'))).toBe('PROOF_EMPTY');
    expect(await code(processProofPhoto(Buffer.concat([good, Buffer.alloc(PROOF_MAX_BYTES)]), 'image/jpeg'))).toBe('PROOF_TOO_LARGE');
    expect(await code(processProofPhoto(good, 'image/png'))).toBe('PROOF_TYPE');
    expect(await code(processProofPhoto(good, undefined))).toBe('PROOF_TYPE');
    const png = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#fff' } }).png().toBuffer();
    expect(await code(processProofPhoto(png, 'image/jpeg'))).toBe('PROOF_TYPE');
    expect(await code(processProofPhoto(good.subarray(0, good.length / 2), 'image/jpeg'))).toBe('PROOF_INVALID_IMAGE');
    expect(await code(processProofPhoto(Buffer.concat([good, Buffer.from('<?php echo 1; ?>')]), 'image/jpeg'))).toBe('PROOF_INVALID_IMAGE');
    expect(await code(processProofPhoto(await photo(150, 150), 'image/jpeg'))).toBe('PROOF_DIMENSIONS');
    expect(await code(processProofPhoto(await photo(5000, 200), 'image/jpeg'))).toBe('PROOF_DIMENSIONS');
  });

  it('scales a large photo down to at most 1600 px on the long side', async () => {
    const result = await processProofPhoto(await photo(3000, 2000), 'image/jpeg');
    expect(Math.max(result.width, result.height)).toBe(1600);
  });
});
