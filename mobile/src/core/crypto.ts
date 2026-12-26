// End-to-end encryption for account sync, the same as the Mac app's
// src/sync/crypto.js (docs/sync-protocol.md):
//   PBKDF2-SHA256 → HKDF-SHA256 → AES-256-GCM, gzip for large batches.
// The crypto functions are passed in, so the same code runs with
// react-native-quick-crypto on the phone and node:crypto in tests.
// By file name, so tests also run the npm package the phone uses. Node's own Buffer knows
// more encodings (base64url) and would hide what breaks on the phone.
import { Buffer } from 'buffer/index.js';
import { gzip, ungzip } from 'pako';

type Bytes = Uint8Array;
type Cipher = {
  setAAD(aad: Bytes): unknown;
  update(data: Bytes): Bytes;
  final(): Bytes;
  getAuthTag(): Bytes;
};
type Decipher = {
  setAAD(aad: Bytes): unknown;
  setAuthTag(tag: Bytes): unknown;
  update(data: Bytes): Bytes;
  final(): Bytes;
};
// The subset of node:crypto that react-native-quick-crypto also provides.
export type CryptoLike = {
  pbkdf2(password: string, salt: Bytes, iterations: number, keylen: number, digest: string, cb: (err: Error | null, key: Bytes) => void): void;
  hkdfSync(digest: string, ikm: Bytes, salt: Bytes, info: Bytes, keylen: number): ArrayBuffer | Bytes;
  createCipheriv(alg: string, key: Bytes, iv: Bytes): unknown;
  createDecipheriv(alg: string, key: Bytes, iv: Bytes): unknown;
  randomBytes(n: number): Bytes;
};

export type Kdf = { alg: string; iter: number };
export const KDF_DEFAULT: Kdf = { alg: 'pbkdf2-sha256', iter: 600000 };
// Refuse a relay that asks for a cheap derivation (it could then brute-force the login key).
export const KDF_MIN_ITER = 100000;

export const b64 = (buf: Bytes) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64 = (s: string) => new Uint8Array(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
const utf8 = (s: string) => new Uint8Array(Buffer.from(s, 'utf8'));
const concat = (...parts: Bytes[]) => new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p))));

export type SyncCrypto = ReturnType<typeof makeSyncCrypto>;

export function makeSyncCrypto(C: CryptoLike) {
  const seal = (key: Bytes, plain: Bytes, aad: string) => {
    const iv = new Uint8Array(C.randomBytes(12));
    const c = C.createCipheriv('aes-256-gcm', key, iv) as Cipher;
    c.setAAD(utf8(aad));
    const ct = concat(c.update(plain), c.final());
    return concat(iv, ct, c.getAuthTag());
  };
  const open = (key: Bytes, box: Bytes, aad: string) => {
    const iv = box.subarray(0, 12);
    const tag = box.subarray(box.length - 16);
    const d = C.createDecipheriv('aes-256-gcm', key, iv) as Decipher;
    d.setAAD(utf8(aad));
    d.setAuthTag(tag);
    return concat(d.update(box.subarray(12, box.length - 16)), d.final());
  };

  return {
    randomSalt: () => b64(C.randomBytes(16)),
    newMasterKey: () => new Uint8Array(C.randomBytes(32)),

    // password + salt → authKey (sent to the relay) and kek (wraps the account key, stays here).
    // PBKDF2 with 600k rounds takes a few seconds on a phone, so it runs async.
    async deriveKeys(password: string, salt: string, kdf: Kdf = KDF_DEFAULT) {
      if (kdf.alg !== 'pbkdf2-sha256') throw new Error('지원하지 않는 키 유도 방식: ' + kdf.alg);
      const base = await new Promise<Bytes>((resolve, reject) =>
        C.pbkdf2(String(password).normalize('NFC'), unb64(salt), kdf.iter, 32, 'sha256', (err, key) => (err ? reject(err) : resolve(new Uint8Array(key)))),
      );
      const hk = (info: string) => new Uint8Array(C.hkdfSync('sha256', base, new Uint8Array(0), utf8(info), 32) as ArrayBuffer);
      return { authKey: b64(hk('llmcc/auth/v1')), kek: hk('llmcc/kek/v1') };
    },

    wrapKey: (kek: Bytes, masterKey: Bytes) => b64(seal(kek, masterKey, 'llmcc/mk/v1')),
    unwrapKey(kek: Bytes, wrapped: string) {
      try {
        return open(kek, unb64(wrapped), 'llmcc/mk/v1');
      } catch {
        throw new Error('비밀번호가 맞지 않아요');
      }
    },

    // blob = base64url( 0x01 | flags(1=gzip) | iv(12) | ciphertext | tag(16) ), AAD = account id
    encryptBatch(masterKey: Bytes, accountId: string, records: unknown) {
      const json = utf8(JSON.stringify(records));
      const gz = json.length > 512;
      const box = seal(masterKey, gz ? gzip(json) : json, accountId);
      return b64(concat(new Uint8Array([1, gz ? 1 : 0]), box));
    },
    decryptBatch(masterKey: Bytes, accountId: string, blob: string): unknown {
      const buf = unb64(blob);
      if (buf[0] !== 1) throw new Error('unknown blob version ' + buf[0]);
      const plain = open(masterKey, buf.subarray(2), accountId);
      const raw = buf[1] & 1 ? ungzip(plain) : plain;
      return JSON.parse(Buffer.from(raw).toString('utf8'));
    },
  };
}
