import { deflateSync } from 'node:zlib';
import { pngCrc } from '../../lib/screenshot-image.mjs';
export function testPng({ blank = false, filter = 0 } = {}) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const content = Buffer.concat([Buffer.from(type), data]), crc = Buffer.alloc(4); crc.writeUInt32BE(pngCrc(content));
    return Buffer.concat([length, content, crc]);
  };
  const width = 32, height = 32, stride = width * 3, raw = Buffer.alloc((stride + 1) * height);
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) row[x] = blank ? 255 : (Math.floor(x / 3) + y) % 2 ? 30 : 240;
    raw[y * (stride + 1)] = filter;
    for (let x = 0; x < stride; x++) {
      const a = x >= 3 ? row[x - 3] : 0, b = previous[x], c = x >= 3 ? previous[x - 3] : 0;
      const p = a + b - c, distances = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      const predictor = filter === 1 ? a : filter === 2 ? b : filter === 3 ? Math.floor((a + b) / 2) : filter === 4 ? [a, b, c][distances.indexOf(Math.min(...distances))] : 0;
      raw[y * (stride + 1) + x + 1] = (row[x] - predictor + 256) & 255;
    }
    previous = row;
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
