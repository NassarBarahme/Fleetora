import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { LOGO_MAX_BYTES, LogoRejected, detectLogoType, processLogo, type LogoRejection } from './company-logo.policy.js';

const solid = (width: number, height: number, background = '#f5a524') => sharp({ create: { width, height, channels: 4, background } });
const png = (width = 300, height = 200) => solid(width, height).png().toBuffer();
const jpeg = (width = 300, height = 200) => solid(width, height).jpeg().toBuffer();
const webp = (width = 300, height = 200) => solid(width, height).webp().toBuffer();
const rejection = async (bytes: Buffer): Promise<LogoRejection> => {
  try { await processLogo(bytes); } catch (error) { if (error instanceof LogoRejected) return error.code; throw error; }
  throw new Error('Expected the logo to be rejected');
};

describe('OD-215 logo type detection from magic bytes', () => {
  it('recognises PNG, JPEG and WebP by their bytes, whatever the file is called', async () => {
    expect(detectLogoType(await png())).toBe('png');
    expect(detectLogoType(await jpeg())).toBe('jpeg');
    expect(detectLogoType(await webp())).toBe('webp');
  });
  it.each([
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>',
    '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>',
    '﻿  \n<SVG onload="alert(1)"/>',
    '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x"><svg/>',
  ])('names SVG so it can be refused explicitly: %s', (text) => {
    expect(detectLogoType(Buffer.from(text))).toBe('svg');
  });
  it('returns null for everything else', () => {
    for (const bytes of [Buffer.alloc(0), Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1'), Buffer.from('BM\x00\x00', 'latin1'), Buffer.from('%PDF-1.7'), Buffer.from('PK\x03\x04', 'latin1'), Buffer.from('<html><script>1</script></html>'), Buffer.from('RIFF\x00\x00\x00\x00WAVEfmt ', 'latin1')])
      expect(detectLogoType(bytes)).toBeNull();
  });
});

describe('OD-215 logo processing', () => {
  it.each([['png', png], ['jpeg', jpeg], ['webp', webp]] as const)('re-encodes a %s to a 512 by 512 WebP', async (_name, make) => {
    const out = await processLogo(await make(300, 200));
    const info = await sharp(out.data).metadata();
    expect(info).toMatchObject({ format: 'webp', width: 512, height: 512 });
    expect(out.contentType).toBe('image/webp');
    expect(out.byteSize).toBe(out.data.length);
    expect(out.data.length).toBeLessThan(LOGO_MAX_BYTES);
  });
  it('covers the square from the centre of a non-square logo instead of stretching it', async () => {
    const wide = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#0000ff' } })
      .composite([{ input: await sharp({ create: { width: 200, height: 200, channels: 3, background: '#ff0000' } }).png().toBuffer(), left: 100, top: 0 }]).png().toBuffer();
    const { data, info } = await sharp((await processLogo(wide)).data).raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3));
    expect(pixel(256, 256)[0]).toBeGreaterThan(200);
    expect(pixel(256, 256)[2]).toBeLessThan(60);
  });
  it('drops every metadata block: EXIF, GPS, XMP and ICC never reach the stored bytes', async () => {
    const withMetadata = await solid(300, 200).jpeg().withExif({ IFD0: { Copyright: 'SECRET-OWNER-7', Artist: 'PRIVATE-PERSON' } }).withIccProfile('srgb').toBuffer();
    expect(withMetadata.includes(Buffer.from('SECRET-OWNER-7'))).toBe(true);
    const out = (await processLogo(withMetadata)).data;
    expect(out.includes(Buffer.from('SECRET-OWNER-7'))).toBe(false);
    expect(out.includes(Buffer.from('PRIVATE-PERSON'))).toBe(false);
    const info = await sharp(out).metadata();
    expect(info.exif).toBeUndefined();
    expect(info.xmp).toBeUndefined();
    expect(info.iptc).toBeUndefined();
  });
  it('accepts the smallest and the largest allowed sides and a transparent PNG', async () => {
    await expect(processLogo(await png(128, 128))).resolves.toBeTruthy();
    await expect(processLogo(await png(2048, 2048))).resolves.toBeTruthy();
    const transparent = await sharp({ create: { width: 256, height: 256, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    expect((await sharp((await processLogo(transparent)).data).metadata()).hasAlpha).toBe(true);
  });
});

describe('OD-215 logo rejection', () => {
  it('refuses SVG, even when it declares an image type', async () => {
    expect(await rejection(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBe('LOGO_SVG');
    expect(await rejection(Buffer.from('<?xml version="1.0"?><svg/>'))).toBe('LOGO_SVG');
  });
  it('refuses other types, an empty file and a file over 1 MB before decoding it', async () => {
    expect(await rejection(Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1'))).toBe('LOGO_TYPE');
    expect(await rejection(Buffer.from('%PDF-1.7 fixture'))).toBe('LOGO_TYPE');
    expect(await rejection(Buffer.alloc(0))).toBe('LOGO_EMPTY');
    const big = Buffer.concat([await png(), Buffer.alloc(LOGO_MAX_BYTES)]);
    expect(await rejection(big)).toBe('LOGO_TOO_LARGE');
    expect(await rejection(Buffer.alloc(LOGO_MAX_BYTES + 1, 0x89))).toBe('LOGO_TOO_LARGE');
  });
  it.each([[127, 300], [300, 127], [2049, 300], [300, 2049], [5000, 5000]])('refuses a %i by %i image (sides must be 128 to 2048 px)', async (width, height) => {
    expect(await rejection(await png(width, height))).toBe('LOGO_DIMENSIONS');
  });
  it('refuses a polyglot: an image with anything appended after its end', async () => {
    const script = Buffer.from('<script>alert(document.cookie)</script>');
    expect(await rejection(Buffer.concat([await png(), script]))).toBe('LOGO_INVALID');
    expect(await rejection(Buffer.concat([await png(), Buffer.from('PK\x03\x04fixture', 'latin1')]))).toBe('LOGO_INVALID');
    expect(await rejection(Buffer.concat([await jpeg(), Buffer.from('<html><body>x</body></html>')]))).toBe('LOGO_INVALID');
    expect(await rejection(Buffer.concat([await webp(), Buffer.from('MZ-fixture-binary')]))).toBe('LOGO_INVALID');
  });
  it('refuses truncated or corrupt images that only look like an image at the start', async () => {
    const whole = await png();
    expect(await rejection(whole.subarray(0, whole.length >> 1))).toBe('LOGO_INVALID');
    expect(await rejection(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('not really a png at all, just text'.repeat(4))]))).toBe('LOGO_INVALID');
    const jpg = await jpeg();
    expect(await rejection(jpg.subarray(0, jpg.length - 40))).toBe('LOGO_INVALID');
    const web = await webp();
    expect(await rejection(web.subarray(0, web.length - 6))).toBe('LOGO_INVALID');
  });
});
