// Ghi file ZIP không nén (ảnh JPEG nén thêm cũng không nhỏ đi), từng ảnh một để không giữ cả album trong bộ nhớ.
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(u8) {
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export class ZipWriter {
  /** @param {(bytes: Uint8Array) => Promise<void>} write hàm ghi nối tiếp vào file đích */
  constructor(write) {
    this.write = write;
    this.offset = 0;
    this.entries = [];
  }

  async add(name, u8, date = new Date()) {
    if (this.offset + u8.length > 0xfff00000) throw new Error('Album vượt quá 4 GB, không gói được thành một file zip.');
    const nameBytes = new TextEncoder().encode(name), crc = crc32(u8);
    const time = ((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xffff;
    const day = ((Math.max(0, date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); // tên file dạng UTF-8
    h.setUint16(10, time, true); h.setUint16(12, day, true); h.setUint32(14, crc, true);
    h.setUint32(18, u8.length, true); h.setUint32(22, u8.length, true); h.setUint16(26, nameBytes.length, true);
    this.entries.push({ nameBytes, crc, size: u8.length, offset: this.offset, time, day });
    await this.write(new Uint8Array(h.buffer));
    await this.write(nameBytes);
    await this.write(u8);
    this.offset += 30 + nameBytes.length + u8.length;
  }

  async finish() {
    const start = this.offset;
    let size = 0;
    for (const e of this.entries) {
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
      c.setUint16(12, e.time, true); c.setUint16(14, e.day, true); c.setUint32(16, e.crc, true);
      c.setUint32(20, e.size, true); c.setUint32(24, e.size, true); c.setUint16(28, e.nameBytes.length, true);
      c.setUint32(42, e.offset, true);
      await this.write(new Uint8Array(c.buffer));
      await this.write(e.nameBytes);
      size += 46 + e.nameBytes.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, this.entries.length, true); end.setUint16(10, this.entries.length, true);
    end.setUint32(12, size, true); end.setUint32(16, start, true);
    await this.write(new Uint8Array(end.buffer));
  }
}
