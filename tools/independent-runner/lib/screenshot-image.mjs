import { inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export function pngCrc(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
const fail = code => { throw Error(code); };
const paeth = (a, b, c) => {
  const p = a + b - c, x = Math.abs(p - a), y = Math.abs(p - b), z = Math.abs(p - c);
  return x <= y && x <= z ? a : y <= z ? b : c;
};
/** Decode the supported browser PNG format; never rewrite, crop or infer visual claims. */
export function inspectOriginalPng(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length) fail('screenshot_empty');
  if (bytes.length > 64 * 1024 * 1024 || !bytes.subarray(0, 8).equals(SIGNATURE)) fail('screenshot_corrupt');
  let offset = 8, header, ended = false, sawIdat = false, idatEnded = false;
  const compressed = [];
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) fail('screenshot_truncated');
    const length = bytes.readUInt32BE(offset), end = offset + length + 12;
    if (end > bytes.length) fail('screenshot_truncated');
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const body = bytes.subarray(offset + 8, end - 4);
    if (!/^[A-Za-z]{4}$/.test(type) || pngCrc(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) fail('screenshot_corrupt');
    if (!header && type !== 'IHDR') fail('screenshot_corrupt');
    if (type === 'IHDR') {
      if (header || length !== 13) fail('screenshot_corrupt');
      header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9] };
      if (!header.width || !header.height || header.width * header.height > 30000000) fail('screenshot_dimensions_invalid');
      if (header.depth !== 8 || ![2, 6].includes(header.color) || body[10] || body[11] || body[12]) fail('screenshot_format_unsupported');
    } else if (type === 'IDAT') {
      if (idatEnded) fail('screenshot_corrupt');
      sawIdat = true; compressed.push(body);
    } else if (type === 'IEND') {
      if (length || !sawIdat || end !== bytes.length) fail('screenshot_corrupt');
      ended = true; break;
    } else {
      if (sawIdat) idatEnded = true;
      if (type[0] === type[0].toUpperCase() && type !== 'PLTE') fail('screenshot_format_unsupported');
    }
    offset = end;
  }
  if (!ended || !header) fail('screenshot_truncated');
  const channels = header.color === 6 ? 4 : 3, stride = header.width * channels;
  const expected = (stride + 1) * header.height;
  let raw;
  try { raw = inflateSync(Buffer.concat(compressed), { maxOutputLength: expected }); } catch { fail('screenshot_corrupt'); }
  if (raw.length !== expected) fail('screenshot_incomplete_pixels');
  let previous = Buffer.alloc(stride), min = 255, max = 0, first, different = 0;
  for (let y = 0; y < header.height; y++) {
    const filter = raw[y * (stride + 1)];
    if (filter > 4) fail('screenshot_corrupt');
    const row = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels] : 0, b = previous[x], c = x >= channels ? previous[x - channels] : 0;
      row[x] = (row[x] + (filter === 1 ? a : filter === 2 ? b : filter === 3 ? Math.floor((a + b) / 2) : filter === 4 ? paeth(a, b, c) : 0)) & 255;
    }
    for (let x = 0; x < stride; x += channels) {
      const alpha = channels === 4 ? row[x + 3] / 255 : 1;
      const luminance = (0.2126 * row[x] + 0.7152 * row[x + 1] + 0.0722 * row[x + 2]) * alpha + 255 * (1 - alpha);
      first ??= luminance;
      min = Math.min(min, luminance); max = Math.max(max, luminance);
      if (Math.abs(luminance - first) >= 8) different++;
    }
    previous = row;
  }
  const differentPixelFraction = different / (header.width * header.height);
  if (max - min < 8 || differentPixelFraction < 0.0005) fail('screenshot_blank');
  return { decoded: true, width: header.width, height: header.height, colorType: header.color, contrast: max - min, differentPixelFraction, blank: false };
}
