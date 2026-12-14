/**
 * Decodes an ASCII85 (Base85) encoded byte buffer or string.
 * Adobe ASCII85 format delimiters: optional <~ and ~>
 */
export function decodeAscii85(input: Uint8Array | string): Uint8Array {
  let str = typeof input === 'string' ? input : new TextDecoder('latin1').decode(input);
  // Strip delimiters and whitespace
  str = str.replace(/^<~/, '').replace(/~>$/, '').replace(/\s+/g, '');

  const bytes: number[] = [];
  let i = 0;
  while (i < str.length) {
    if (str[i] === 'z') {
      bytes.push(0, 0, 0, 0);
      i++;
      continue;
    }

    const chunk: number[] = [];
    while (chunk.length < 5 && i < str.length) {
      const c = str.charCodeAt(i++);
      if (c >= 33 && c <= 117) {
        chunk.push(c - 33);
      }
    }

    if (chunk.length === 0) break;

    const pad = 5 - chunk.length;
    while (chunk.length < 5) {
      chunk.push(84); // 'u' - 33
    }

    let val = chunk[0] * 52200625 + chunk[1] * 614125 + chunk[2] * 7225 + chunk[3] * 85 + chunk[4];
    const b0 = (val >>> 24) & 0xff;
    const b1 = (val >>> 16) & 0xff;
    const b2 = (val >>> 8) & 0xff;
    const b3 = val & 0xff;

    const out = [b0, b1, b2, b3];
    for (let j = 0; j < 4 - pad; j++) {
      bytes.push(out[j]);
    }
  }

  return new Uint8Array(bytes);
}

/**
 * Encodes a byte array into Adobe ASCII85 string.
 */
export function encodeAscii85(bytes: Uint8Array): string {
  let res = '<~';
  let i = 0;
  while (i < bytes.length) {
    const chunkLen = Math.min(4, bytes.length - i);
    let val = 0;
    for (let j = 0; j < 4; j++) {
      val = (val << 8) | (j < chunkLen ? bytes[i + j] : 0);
    }

    if (val === 0 && chunkLen === 4) {
      res += 'z';
      i += 4;
      continue;
    }

    const c4 = val % 85; val = Math.floor(val / 85);
    const c3 = val % 85; val = Math.floor(val / 85);
    const c2 = val % 85; val = Math.floor(val / 85);
    const c1 = val % 85; val = Math.floor(val / 85);
    const c0 = val % 85;

    const chars = [c0, c1, c2, c3, c4].map(c => String.fromCharCode(c + 33));
    for (let k = 0; k < chunkLen + 1; k++) {
      res += chars[k];
    }
    i += chunkLen;
  }
  res += '~>';
  return res;
}
