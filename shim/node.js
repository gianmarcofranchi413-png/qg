// Sostituti minimi dei moduli Node usati da src/ (node:crypto, node:net, node:dns/promises, node:fs, node:path, node:os).
// Sul telefono servono solo per caricare i moduli: login, Google e iCal non vengono mai usati.

const unavailable = (what) => () => { throw new Error(`${what} non è disponibile sul telefono`); };

class Bytes extends Uint8Array {
  toString(enc) {
    if (enc === 'hex') return Array.from(this, (b) => b.toString(16).padStart(2, '0')).join('');
    if (enc === 'base64url' || enc === 'base64') {
      const b64 = btoa(String.fromCharCode(...this));
      return enc === 'base64' ? b64 : b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    return new TextDecoder().decode(this);
  }
}

// node:crypto
export function randomBytes(n) { return crypto.getRandomValues(new Bytes(n)); }
export function scryptSync(_password, _salt, length) { return new Bytes(length); }   // usata solo per l'hash fittizio di auth.js
export const timingSafeEqual = () => false;
export function createHash() { return { update() { return this; }, digest: unavailable('L\'hash') }; }

// node:net
export class BlockList { addSubnet() {} addAddress() {} check() { return false; } }
export const isIP = (s) => (/^\d{1,3}(\.\d{1,3}){3}$/.test(s) ? 4 : s.includes(':') ? 6 : 0);

// node:dns/promises
export const lookup = async () => { throw new Error('Il calendario iCal non è disponibile sul telefono'); };

// node:fs, node:path, node:os
export const mkdirSync = () => {};
export const readFileSync = unavailable('La lettura di file');
export const rmSync = () => {};
export const dirname = (p) => p.replace(/\/[^/]*$/, '') || '.';
export const join = (...p) => p.join('/');
export const tmpdir = () => '/tmp';

export default {};
