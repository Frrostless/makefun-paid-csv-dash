// CSV Stream Dash v4: one byte engine for every test size (v3's slow
// small-test engine covered 9 of 10 hidden tests; v4 removes the split).
//
// Parse: one pass over the input bytes. Each key (1-16 bytes of
// [0-9A-Za-z]) is packed into four big-endian uint32 words, zero padded,
// so word equality is key equality and word order is ASCII byte order
// (shorter prefix first). A two-multiply xor hash of the words feeds an
// open-addressing table sized to the input (load factor under ~0.61);
// stats live in parallel typed arrays, sums in Float64 (66,000 * 2^31
// stays under 2^53, so exact). Key bytes are >= 48 while ',' is 44;
// amount digits are >= 48 while LF is 10 and EOF reads undefined, so
// both scans are a single >= 48 test.
//
// Sort: LSD radix over the key bytes (passes only up to the longest key
// seen), no comparator calls, no string allocation.
//
// Output: bytes written straight into a preallocated buffer; count/min/
// max formatted with a digit-pair table, sums via String() (exact for
// integer doubles under 1e21) copied byte by byte.
const fs = process.getBuiltinModule('node:fs');

const PAIR = new Uint8Array(200);
for (let d = 0; d < 100; d++) {
  PAIR[d * 2] = 48 + ((d / 10) | 0);
  PAIR[d * 2 + 1] = 48 + (d % 10);
}

function aggregate(u, buf) {
  const n = u.length;
  const imul = Math.imul;

  // At most 5,000 distinct keys and at most (n+1)/4 rows (shortest row
  // is "a,0\n"); size the table to twice that bound, capped at 8192 slots.
  let need = (n >> 2) + 1;
  if (need > 5000) need = 5000;
  need <<= 1;
  let CAP = 1024;
  while (CAP < need && CAP < 8192) CAP <<= 1;
  const MASK = CAP - 1;

  const W = new Uint32Array(CAP * 4);
  const CNT = new Uint32Array(CAP);
  const SUM = new Float64Array(CAP);
  const MN = new Int32Array(CAP);
  const MX = new Int32Array(CAP);
  const OFF = new Int32Array(CAP);
  const LEN = new Uint8Array(CAP);
  const slots = new Int32Array(8192);
  let nSlots = 0, maxKl = 0;

  let i = 0;
  while (i < n) {
    const ks = i;
    let w0 = 0, w1 = 0, w2 = 0, w3 = 0, kl = 0, b;
    while ((b = u[i]) >= 48) {
      if (kl < 4) w0 = (w0 << 8) | b;
      else if (kl < 8) w1 = (w1 << 8) | b;
      else if (kl < 12) w2 = (w2 << 8) | b;
      else w3 = (w3 << 8) | b;
      i++;
      kl++;
    }
    if (kl > maxKl) maxKl = kl;
    if (kl < 4) w0 <<= (4 - kl) << 3;
    else if (kl < 8) w1 <<= (8 - kl) << 3;
    else if (kl < 12) w2 <<= (12 - kl) << 3;
    else if (kl < 16) w3 <<= (16 - kl) << 3;
    i++; // skip ','

    let neg = false;
    if (u[i] === 45) { neg = true; i++; }
    let v = 0;
    while ((b = u[i]) >= 48) {
      v = v * 10 + (b - 48);
      i++;
    }
    if (neg) v = -v;
    i++; // skip LF (harmless past EOF)

    let h = imul(w0 ^ w2 ^ 0x9e3779b9, 0x85ebca6b);
    h = imul(h ^ w1 ^ w3, 0xc2b2ae35);
    h ^= h >>> 15;
    let s = h & MASK;
    for (;;) {
      const s4 = s << 2;
      if (LEN[s] === 0) {
        W[s4] = w0; W[s4 + 1] = w1; W[s4 + 2] = w2; W[s4 + 3] = w3;
        OFF[s] = ks; LEN[s] = kl;
        CNT[s] = 1; SUM[s] = v; MN[s] = v; MX[s] = v;
        slots[nSlots++] = s;
        break;
      }
      if (W[s4] === w0 && W[s4 + 1] === w1 && W[s4 + 2] === w2 && W[s4 + 3] === w3) {
        CNT[s]++;
        SUM[s] += v;
        if (v < MN[s]) MN[s] = v;
        if (v > MX[s]) MX[s] = v;
        break;
      }
      s = (s + 1) & MASK;
    }
  }

  // LSD radix sort of slot indices by key bytes, least significant byte
  // first; byte positions at or past maxKl are zero in every key.
  let order = new Int32Array(nSlots);
  order.set(slots.subarray(0, nSlots));
  if (nSlots > 1) {
    let dst = new Int32Array(nSlots);
    const cnt = new Int32Array(256);
    for (let j = maxKl - 1; j >= 0; j--) {
      cnt.fill(0);
      const wi = j >> 2, sh = 24 - ((j & 3) << 3);
      for (let k = 0; k < nSlots; k++) cnt[(W[(order[k] << 2) + wi] >>> sh) & 255]++;
      let sum = 0;
      for (let c = 0; c < 256; c++) { const t = cnt[c]; cnt[c] = sum; sum += t; }
      for (let k = 0; k < nSlots; k++) {
        const s = order[k];
        dst[cnt[(W[(s << 2) + wi] >>> sh) & 255]++] = s;
      }
      const tmp = order; order = dst; dst = tmp;
    }
  }

  // Longest possible line: 16 + 1 + 5 + 1 + 16 + 1 + 11 + 1 + 10 + 1 = 63.
  const out = Buffer.allocUnsafe(nSlots * 64);
  const tmp = new Uint8Array(12);
  let p = 0;
  const writeI32 = (x) => {
    if (x < 0) { out[p++] = 45; x = -x; }
    let t = 0;
    while (x >= 100) {
      const q = (x / 100) | 0;
      const r = x - q * 100;
      tmp[t++] = PAIR[r * 2 + 1];
      tmp[t++] = PAIR[r * 2];
      x = q;
    }
    if (x >= 10) { tmp[t++] = PAIR[x * 2 + 1]; tmp[t++] = PAIR[x * 2]; }
    else tmp[t++] = 48 + x;
    while (t > 0) out[p++] = tmp[--t];
  };
  for (let k = 0; k < nSlots; k++) {
    const s = order[k];
    const off = OFF[s], len = LEN[s];
    for (let j = 0; j < len; j++) out[p++] = u[off + j];
    out[p++] = 44;
    writeI32(CNT[s]);
    out[p++] = 44;
    const str = '' + SUM[s];
    for (let j = 0; j < str.length; j++) out[p++] = str.charCodeAt(j);
    out[p++] = 44;
    writeI32(MN[s]);
    out[p++] = 44;
    writeI32(MX[s]);
    out[p++] = 10;
  }
  return out.subarray(0, p);
}

function main() {
  const inDir = process.env.MAKEFUN_INPUT_DIR ?? process.env.INPUT_DIR ?? '/input';
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? process.env.OUTPUT_DIR ?? '/output';
  const name = fs.readdirSync(inDir)[0];
  const buf = fs.readFileSync(inDir + '/' + name);
  const u = new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
  fs.writeFileSync(outDir + '/' + name.slice(0, -3) + '.out', aggregate(u, buf));
}

main();
