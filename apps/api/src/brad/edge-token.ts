/**
 * The Sec-MS-GEC token that Microsoft Edge's read-aloud voice service requires.
 * Ported from the edge-tts project (LGPL-3.0, rany2/edge-tts, drm.py): a modified SHA-256
 * and a CS64 checksum over the current time rounded down to five minutes.
 */
const INITIAL = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];
const STATE = [
  0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a, 0x6c006f49, 0x04bd35ab, 0xfeb0a7e4, 0x03effbd2,
];
const SCHEDULE = [
  0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba, 0xa622ee8c, 0xd1dd9491, 0xc0dd25a0, 0xf9e70ab6,
  0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33, 0xd258b060, 0x72766564,
];
const ROUNDS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const BLOCK = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0xc9dc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const SHA_ADJUST = 0xc9dc06a7;
const SIGMA0_ADJUST = 0x059c0b80;
const SIGMA1_ADJUST = 0x000b92c0;
const CS64_REAL: Array<[number, number]> = [
  [3895366065, 3005677776],
  [1155409094, 2296378653],
  [1005282748, 693190712],
  [3365689651, 3005795295],
  [2367603217, 3557143765],
  [827258325, 652566332],
  [3911487921, 1618477510],
  [4037392853, 2192753147],
  [101076211, 4199654362],
  [3665427040, 545047652],
  [3201434976, 1010595059],
  [2314848760, 3536931681],
  [905590982, 3137643201],
  [3410617286, 3311559015],
];

const add = (...xs: number[]) => xs.reduce((a, b) => (a + b) >>> 0, 0) >>> 0;
const xor = (...xs: number[]) => xs.reduce((a, b) => (a ^ b) >>> 0, 0) >>> 0;
const rotr = (x: number, n: number) => ((x >>> n) | (x << (32 - n))) >>> 0;
const sigma0py = (x: number) => ((x >>> 7) ^ (x << 25) ^ (x >>> 18) ^ (x << 14) ^ (x >>> 3)) >>> 0;
const sigma1py = (x: number) =>
  ((x >>> 17) ^ (x << 15) ^ (x >>> 19) ^ (x << 13) ^ (x >>> 10)) >>> 0;
const rol16 = (x: number) => (((x << 16) | (x >>> 16)) >>> 0) >>> 0;
function rounds(state: number[], words: number[], start = 0) {
  const constants = start === 14 ? BLOCK : ROUNDS;
  let [a, b, c, d, e, f, g, h] = state as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  for (let i = start; i < 64; i += 1) {
    const t1 = add(
      h,
      xor(rotr(e, 6), rotr(e, 11), rotr(e, 25)),
      (g ^ (e & (f ^ g))) >>> 0,
      constants[i] ?? 0,
      words[i] ?? 0,
    );
    const t2 = add(xor(rotr(a, 2), rotr(a, 13), rotr(a, 22)), ((a & b) | (c & (a | b))) >>> 0);
    h = g;
    g = f;
    f = e;
    e = add(d, t1);
    d = c;
    c = b;
    b = a;
    a = add(t1, t2);
  }
  return [a, b, c, d, e, f, g, h];
}

function expand(words: number[], first = 16) {
  for (let i = first; i < 64; i += 1) {
    words.push(
      add(
        sigma1py(words[i - 2] ?? 0),
        words[i - 7] ?? 0,
        sigma0py(words[i - 15] ?? 0),
        words[i - 16] ?? 0,
      ),
    );
  }
}

function sha256Init(data: Buffer): number[] {
  const words = new Array<number>(14).fill(0);
  words.push(data.readUIntBE(0, 3));
  words.push(data.readUInt32BE(3));
  for (let index = 16; index < 30; index += 1) {
    let value = SCHEDULE[index - 16] ?? 0;
    if (index - 2 >= 14)
      value +=
        index === 16
          ? xor(sigma1py(words[index - 2] ?? 0), SIGMA1_ADJUST)
          : sigma1py(words[index - 2] ?? 0);
    if (index - 7 >= 14) value += words[index - 7] ?? 0;
    if (index - 15 >= 14)
      value +=
        index === 29
          ? xor(sigma0py(words[index - 15] ?? 0), SIGMA0_ADJUST)
          : sigma0py(words[index - 15] ?? 0);
    words.push(value >>> 0);
  }
  words.push(
    add(
      sigma1py(words[28] ?? 0),
      words[23] ?? 0,
      sigma0py(words[15] ?? 0),
      words[14] ?? 0,
      SHA_ADJUST,
      -(ROUNDS[14] ?? 0),
    ),
  );
  expand(words, 31);
  const working = rounds(STATE, words, 14);
  return INITIAL.map((x, i) => add(x, working[i] ?? 0));
}

function sha256Digest(data: Buffer): Buffer {
  const length = 57 + data.length;
  const tail = data.subarray(7);
  const padLen = (55 - length) % 64 < 0 ? ((55 - length) % 64) + 64 : (55 - length) % 64;
  const padded = Buffer.concat([tail, Buffer.from([0x80]), Buffer.alloc(padLen)]);
  const lenBuf = Buffer.alloc(8);
  lenBuf.writeBigUInt64BE(BigInt(length * 8));
  const all = Buffer.concat([padded, lenBuf]);
  let state = sha256Init(data.subarray(0, 7));
  for (let offset = 0; offset < all.length; offset += 64) {
    const words: number[] = [];
    for (let i = 0; i < 16; i += 1) words.push(all.readUInt32BE(offset + i * 4));
    expand(words);
    const working = rounds(state, words);
    state = state.map((x, i) => add(x, working[i] ?? 0));
  }
  const out = Buffer.alloc(32);
  state.forEach((x, i) => out.writeUInt32BE(x, i * 4));
  return out;
}

function wordsLe(data: Buffer): number[] {
  const padded = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
  const words: number[] = [];
  for (let i = 0; i < padded.length; i += 4) words.push(padded.readUInt32LE(i));
  if (words.length % 2) words.push(0);
  return words;
}

function cs64(data: Buffer, digest: Buffer): [number, number] {
  const table = CS64_REAL;
  const keyA = (digest.readUInt32LE(0) | 1) >>> 0;
  const keyB = (digest.readUInt32LE(4) | 1) >>> 0;
  const fA = Math.imul(keyA, 0x82893933) >>> 0;
  const fB = Math.imul(keyB, 0x82893933) >>> 0;
  const terms = table.map(([c], i) => Math.imul(c, i % 2 ? fB : fA) >>> 0);
  const offsets = table.map(([, o]) => o);
  wordsLe(Buffer.concat([Buffer.from([0]), data])).forEach((word, index) => {
    let term = Math.imul(word, index % 2 === 0 ? keyA : keyB) >>> 0;
    let offset = Math.imul(rol16(word), index % 2 === 0 ? 0xef0569fb : 0xc31713db) >>> 0;
    if (index === 0) {
      term = add(term, Math.imul(0xf2f90b1a, fA));
      offset = add(offset, 0x0b1a0000);
    }
    terms.push(term);
    offsets.push(offset);
  });
  let swapAcc = 0,
    swapLast = 0,
    state = 0,
    acc = 0;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i] ?? 0,
      y = terms[i + 1] ?? 0;
    let t = rol16(add(offsets[i] ?? 0, x));
    let q = Math.imul(t, 0x76f50f34) >>> 0;
    swapAcc = add(swapAcc, add(Math.imul(rol16(q), 0xc3efea97), q));
    t = rol16(add(offsets[i + 1] ?? 0, y));
    q = Math.imul(t, 0x1881ce3c) >>> 0;
    swapLast = add(Math.imul(rol16(q), 0x35bd1ec9), q);
    swapAcc = add(swapAcc, swapLast);
    state = add(Math.imul(state, keyA), x);
    state = Math.imul(rol16(state), 0xcf98b111) >>> 0;
    state = Math.imul(rol16(state), 0x87085b9f) >>> 0;
    state = Math.imul(rol16(state), 0x12ceb96d) >>> 0;
    state = Math.imul(rol16(state), 0x257e1d83) >>> 0;
    acc = add(acc, state);
    t = add(Math.imul(state, keyB), y);
    t = Math.imul(rol16(t), 0xa27416f5) >>> 0;
    t = Math.imul(rol16(t), 0xd38396ff) >>> 0;
    state = Math.imul(rol16(Math.imul(rol16(t), 0x7c932b89)), 0xbfa49f69) >>> 0;
    acc = add(acc, state);
  }
  return [(swapLast ^ state) >>> 0, (swapAcc ^ acc) >>> 0];
}

export function edgeTokenV2(unixSeconds: number, clientToken: string): string {
  let ticks = Math.floor(unixSeconds) + 11644473600;
  ticks -= ticks % 300;
  const text = `${(BigInt(ticks) * 10000000n).toString()}${clientToken}`;
  const data = Buffer.from(text, 'ascii');
  const digest = sha256Digest(data);
  const [a, b] = cs64(data, digest);
  const head = Buffer.alloc(8);
  head.writeUInt32LE(a, 0);
  head.writeUInt32LE(b, 4);
  return `${head.toString('hex').toUpperCase()}-${digest.toString('hex').toUpperCase()}`;
}
