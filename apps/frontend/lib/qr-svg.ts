/**
 * Pure TypeScript ISO/IEC 18004 QR Code Generator (Byte Mode, Error Correction Level L, Versions 1-12).
 * Renders an inline SVG 100% locally in the browser so TOTP secrets NEVER leave the client device.
 */

const ALIGN_POSITIONS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
  11: [6, 30, 54],
  12: [6, 32, 58],
};

// [ecCodewordsPerBlock, numBlocks] for Error Correction Level L (ISO/IEC 18004 Table 9)
const EC_L_SPECS: Record<number, [number, number]> = {
  1: [7, 1],
  2: [10, 1],
  3: [15, 1],
  4: [20, 1],
  5: [26, 1],
  6: [18, 2],
  7: [20, 2],
  8: [24, 2],
  9: [30, 2],
  10: [18, 4],
  11: [20, 4],
  12: [24, 4],
};

function getNumRawDataModules(version: number): number {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (version >= 7) {
      result -= 36;
    }
  }
  return result;
}

function getDataCodewordCapacity(version: number): number {
  const [ecPerBlock, numBlocks] = EC_L_SPECS[version];
  return Math.floor(getNumRawDataModules(version) / 8) - ecPerBlock * numBlocks;
}

function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsComputeDivisor(degree: number): Uint8Array {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < degree; j += 1) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < degree) {
        result[j] ^= result[j + 1];
      }
    }
    root = gfMultiply(root, 2);
  }
  return result;
}

function rsComputeRemainder(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const result = new Uint8Array(divisor.length);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let j = 0; j < divisor.length; j += 1) {
      result[j] ^= gfMultiply(divisor[j], factor);
    }
  }
  return result;
}

function buildCodewords(bytes: Uint8Array, version: number): Uint8Array {
  const dataCapacity = getDataCodewordCapacity(version);
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator (0100)
  pushBits(0b0100, 4);
  // Character count indicator (8 bits for v1-9, 16 bits for v10-26)
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i], 8);
  }

  const maxDataBits = dataCapacity * 8;
  // Terminator (up to 4 zero bits)
  pushBits(0, Math.min(4, maxDataBits - bits.length));
  // Pad to byte boundary
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }
  // Alternate pad bytes 0xEC, 0x11
  let padByte = 0xec;
  while (bits.length < maxDataBits) {
    pushBits(padByte, 8);
    padByte = padByte === 0xec ? 0x11 : 0xec;
  }

  const dataBytes = new Uint8Array(dataCapacity);
  for (let i = 0; i < dataCapacity; i += 1) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) {
      b = (b << 1) | bits[i * 8 + j];
    }
    dataBytes[i] = b;
  }

  // Split into RS blocks & interleave
  const totalCodewords = Math.floor(getNumRawDataModules(version) / 8);
  const [ecPerBlock, numBlocks] = EC_L_SPECS[version];
  const numShortBlocks = numBlocks - (totalCodewords % numBlocks);
  const shortBlockTotalLen = Math.floor(totalCodewords / numBlocks);
  const shortDataLen = shortBlockTotalLen - ecPerBlock;
  const rsDiv = rsComputeDivisor(ecPerBlock);

  const blocks: Array<{ data: Uint8Array; ec: Uint8Array }> = [];
  let offset = 0;
  for (let b = 0; b < numBlocks; b += 1) {
    const dataLen = shortDataLen + (b < numShortBlocks ? 0 : 1);
    const blockData = dataBytes.slice(offset, offset + dataLen);
    offset += dataLen;
    blocks.push({
      data: blockData,
      ec: rsComputeRemainder(blockData, rsDiv),
    });
  }

  const out = new Uint8Array(totalCodewords);
  let outIdx = 0;
  const maxDataLen = shortDataLen + (numShortBlocks < numBlocks ? 1 : 0);
  for (let i = 0; i < maxDataLen; i += 1) {
    for (let b = 0; b < numBlocks; b += 1) {
      if (i < blocks[b].data.length) {
        out[outIdx++] = blocks[b].data[i];
      }
    }
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (let b = 0; b < numBlocks; b += 1) {
      out[outIdx++] = blocks[b].ec[i];
    }
  }

  return out;
}

function drawFunctionPatterns(
  version: number,
  size: number,
  modules: boolean[][],
  isFunction: boolean[][],
): void {
  const setFunc = (x: number, y: number, dark: boolean) => {
    modules[y][x] = dark;
    isFunction[y][x] = true;
  };

  // Timing patterns
  for (let i = 0; i < size; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // 3 Finder patterns + separators
  const drawFinder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFunc(x, y, dist !== 2 && dist !== 4);
        }
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);

  // Alignment patterns
  const align = ALIGN_POSITIONS[version] || [];
  for (let i = 0; i < align.length; i += 1) {
    for (let j = 0; j < align.length; j += 1) {
      const isCorner =
        (i === 0 && j === 0) ||
        (i === 0 && j === align.length - 1) ||
        (i === align.length - 1 && j === 0);
      if (isCorner) continue;
      const cx = align[i];
      const cy = align[j];
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFunc(cx + dx, cy + dy, dist !== 1);
        }
      }
    }
  }

  // Reserve format bits (written cleanly per mask later)
  drawFormatBits(0, size, modules, isFunction);

  // Version info bits (Version >= 7)
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const bit = ((bits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }
}

function drawFormatBits(
  mask: number,
  size: number,
  modules: boolean[][],
  isFunction: boolean[][],
): void {
  const setFunc = (x: number, y: number, dark: boolean) => {
    modules[y][x] = dark;
    isFunction[y][x] = true;
  };

  // Format indicator for EC Level L is 0b01
  const data = (0b01 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i += 1) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  // First copy around top-left finder
  for (let i = 0; i <= 5; i += 1) setFunc(8, i, ((bits >>> i) & 1) !== 0);
  setFunc(8, 7, ((bits >>> 6) & 1) !== 0);
  setFunc(8, 8, ((bits >>> 7) & 1) !== 0);
  setFunc(7, 8, ((bits >>> 8) & 1) !== 0);
  for (let i = 9; i < 15; i += 1) setFunc(14 - i, 8, ((bits >>> i) & 1) !== 0);

  // Second copy around top-right & bottom-left finders + fixed dark module
  for (let i = 0; i < 8; i += 1) setFunc(size - 1 - i, 8, ((bits >>> i) & 1) !== 0);
  for (let i = 8; i < 15; i += 1) setFunc(8, size - 15 + i, ((bits >>> i) & 1) !== 0);
  setFunc(8, size - 8, true);
}

function applyMask(
  mask: number,
  size: number,
  modules: boolean[][],
  isFunction: boolean[][],
): void {
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (isFunction[y][x]) continue;
      let invert = false;
      switch (mask) {
        case 0:
          invert = (x + y) % 2 === 0;
          break;
        case 1:
          invert = y % 2 === 0;
          break;
        case 2:
          invert = x % 3 === 0;
          break;
        case 3:
          invert = (x + y) % 3 === 0;
          break;
        case 4:
          invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
          break;
        case 5:
          invert = ((x * y) % 2) + ((x * y) % 3) === 0;
          break;
        case 6:
          invert = (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
          break;
        case 7:
          invert = (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
          break;
      }
      if (invert) {
        modules[y][x] = !modules[y][x];
      }
    }
  }
}

function getPenaltyScore(size: number, modules: boolean[][]): number {
  let penalty = 0;

  // Rule 1: Adjacent runs of 5+ same-color modules (horizontal & vertical)
  for (let y = 0; y < size; y += 1) {
    let runColor = modules[y][0];
    let runLen = 1;
    for (let x = 1; x < size; x += 1) {
      if (modules[y][x] === runColor) {
        runLen += 1;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = modules[y][x];
        runLen = 1;
      }
    }
  }
  for (let x = 0; x < size; x += 1) {
    let runColor = modules[0][x];
    let runLen = 1;
    for (let y = 1; y < size; y += 1) {
      if (modules[y][x] === runColor) {
        runLen += 1;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = modules[y][x];
        runLen = 1;
      }
    }
  }

  // Rule 2: 2x2 blocks of same color
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const c = modules[y][x];
      if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 4: Dark/light balance
  let darkCount = 0;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (modules[y][x]) darkCount += 1;
    }
  }
  const total = size * size;
  const k = Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1;
  penalty += Math.max(0, k) * 10;

  return penalty;
}

export function encodeQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  let version = 0;
  for (let v = 1; v <= 12; v += 1) {
    const headerBytes = v <= 9 ? 2 : 3;
    const capBytes = getDataCodewordCapacity(v) - headerBytes;
    if (bytes.length <= capBytes) {
      version = v;
      break;
    }
  }
  if (version === 0) {
    throw new Error('QR payload exceeds supported Version 12 byte capacity');
  }

  const size = 17 + 4 * version;
  const modules: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const isFunction: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  drawFunctionPatterns(version, size, modules, isFunction);

  const codewords = buildCodewords(bytes, version);
  let bitIdx = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      const y = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        if (!isFunction[y][x] && bitIdx < codewords.length * 8) {
          modules[y][x] = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) !== 0;
          bitIdx += 1;
        }
      }
    }
    upward = !upward;
  }

  // Pick optimal mask pattern (0..7)
  let bestMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;
  for (let m = 0; m < 8; m += 1) {
    applyMask(m, size, modules, isFunction);
    drawFormatBits(m, size, modules, isFunction);
    const score = getPenaltyScore(size, modules);
    if (score < bestPenalty) {
      bestPenalty = score;
      bestMask = m;
    }
    // Undo mask for next trial
    applyMask(m, size, modules, isFunction);
  }

  applyMask(bestMask, size, modules, isFunction);
  drawFormatBits(bestMask, size, modules, isFunction);

  return modules;
}

export function generateQrSvgData(text: string, quietZone = 4): { viewBoxSize: number; path: string } {
  const matrix = encodeQrMatrix(text);
  const size = matrix.length;
  const parts: string[] = [];

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (matrix[y][x]) {
        parts.push(`M${x + quietZone},${y + quietZone}h1v1h-1z`);
      }
    }
  }

  return {
    viewBoxSize: size + quietZone * 2,
    path: parts.join(''),
  };
}
