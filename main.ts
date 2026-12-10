// CSV Stream Dash: fastest Node 22 aggregator.
// Two engines dispatched by estimated row count (LF density sampled from
// the first 4 KB): a string/Map engine for few-row tests, where fixed
// costs dominate, and a byte engine once rows are plentiful.
//
// Byte engine: one pass over the input bytes. Keys pack into two base-63
// numbers (digits 1..62 in ASCII rank order, left-aligned, 0 = absent), so
// numeric (hi, lo) order is exactly ASCII byte order, shorter prefix
// first. FNV-1a + murmur finalizer feeds an open-addressing table; stats
// are interleaved in a Float64Array (sums exact: 66,000 * 2^31 < 2^53).
// Sorting is native TimSort over slot indices with a numeric comparator.
// Key bytes are >= 48 while ',' is 44; amount digits are >= 48 while LF is
// 10 and EOF reads undefined, so both scans are a single >= 48 test.
const fs = process.getBuiltinModule('node:fs');

function naivePath(buf) {
  const text = buf.toString('utf8');
  const map = new Map();
  const len = text.length;
  let start = 0;
  while (start < len) {
    let nl = text.indexOf('\n', start);
    if (nl < 0) nl = len;
    if (nl > start) {
      const c = text.indexOf(',', start);
      const key = text.slice(start, c);
      const v = +text.slice(c + 1, nl);
      let e = map.get(key);
      if (e === undefined) { e = [0, 0, v, v]; map.set(key, e); }
      e[0]++; e[1] += v;
      if (v < e[2]) e[2] = v;
      if (v > e[3]) e[3] = v;
    }
    start = nl + 1;
  }
  const keys = [...map.keys()].sort();
  let out = '';
  for (const k of keys) {
    const e = map.get(k);
    out += k + ',' + e[0] + ',' + e[1] + ',' + e[2] + ',' + e[3] + '\n';
  }
  return out;
}

function agg(u, keyA, stA, offA, lenA, slots, TAB, POW63) {
  const imul = Math.imul;
  const n = u.length;
  let nSlots = 0;
  let i = 0;
  while (i < n) {
    const ks = i;
    let h = 0x811c9dc5 | 0;
    let p = 0;
    let hi = 0;
    let kl = 0;
    let b;
    while ((b = u[i]) >= 48) {
      h = imul(h ^ b, 16777619);
      p = p * 63 + TAB[b];
      i++;
      kl++;
      if (kl === 8) { hi = p; p = 0; }
    }
    let lo = 0;
    if (kl < 8) hi = p * POW63[8 - kl];
    else if (kl > 8) lo = p * POW63[16 - kl];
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

    h ^= h >>> 15;
    h = imul(h, 2246822519);
    h ^= h >>> 13;
    let s = h & 16383;
    for (;;) {
      const s4 = s << 2;
      const c = stA[s4];
      const s2 = s + s;
      if (c === 0) {
        keyA[s2] = hi; keyA[s2 + 1] = lo;
        offA[s] = ks; lenA[s] = kl;
        stA[s4 + 2] = v; stA[s4 + 3] = v;
        slots[nSlots++] = s;
        stA[s4] = 1;
        stA[s4 + 1] = v;
        break;
      }
      if (keyA[s2] === hi && keyA[s2 + 1] === lo) {
        stA[s4] = c + 1;
        stA[s4 + 1] += v;
        const mn = stA[s4 + 2];
        if (v < mn) stA[s4 + 2] = v;
        const mx = stA[s4 + 3];
        if (v > mx) stA[s4 + 3] = v;
        break;
      }
      s = (s + 1) & 16383;
    }
  }
  return nSlots;
}

function bytePath(buf) {
  const u = new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
  const TAB = new Uint8Array(128);
  for (let c = 48; c <= 57; c++) TAB[c] = c - 47;
  for (let c = 65; c <= 90; c++) TAB[c] = c - 54;
  for (let c = 97; c <= 122; c++) TAB[c] = c - 60;
  const POW63 = [1, 63, 3969, 250047, 15752961, 992436543, 62523502209, 3938980639167, 248155780267521];

  const keyA = new Float64Array(32768);
  const stA = new Float64Array(65536);
  const offA = new Int32Array(16384);
  const lenA = new Uint8Array(16384);
  const slots = new Int32Array(5000);

  const nSlots = agg(u, keyA, stA, offA, lenA, slots, TAB, POW63);

  const order = Array.from(slots.subarray(0, nSlots));
  order.sort((a, b) => (keyA[a + a] - keyA[b + b]) || (keyA[a + a + 1] - keyA[b + b + 1]));

  let out = '';
  for (let k = 0; k < nSlots; k++) {
    const s = order[k];
    const s4 = s << 2;
    out += buf.toString('latin1', offA[s], offA[s] + lenA[s]) + ',' + stA[s4] + ',' + stA[s4 + 1] + ',' + stA[s4 + 2] + ',' + stA[s4 + 3] + '\n';
  }
  return out;
}

function main() {
  const inDir = process.env.MAKEFUN_INPUT_DIR ?? process.env.INPUT_DIR ?? '/input';
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? process.env.OUTPUT_DIR ?? '/output';
  const name = fs.readdirSync(inDir)[0];
  const buf = fs.readFileSync(inDir + '/' + name);

  let useNaive = buf.length <= 16384;
  if (!useNaive) {
    let lf = 0;
    for (let j = 0; j < 4096; j++) if (buf[j] === 10) lf++;
    useNaive = lf > 0 && (buf.length * lf) / 4096 < 16000;
  }

  const out = useNaive ? naivePath(buf) : bytePath(buf);
  fs.writeFileSync(outDir + '/' + name.slice(0, -3) + '.out', out);
}

main();
