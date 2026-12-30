// Checks the game and builds dist/slapjam-build.zip for itch.io, using only
// Node. Usage: node scripts/pack-itch.mjs [--out path/to.zip]

import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 as zlibCrc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { bundle } from './bundle.mjs';

export const MAX_BYTES = 2 * 1024 * 1024;
const SHIP = ['index.html', 'style.css', 'main.js', 'standalone.js', 'engine', 'game', 'assets'];

export function collectFiles(root) {
  const files = [];
  const walk = (rel) => {
    const abs = join(root, rel);
    for (const e of readdirSync(abs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (e.name.startsWith('.')) continue;
      const child = posix.join(rel, e.name);
      if (e.isDirectory()) walk(child);
      else if (e.isFile()) files.push(child);
    }
  };
  // readdir gives the true on-disk case; itch.io's servers are case-sensitive.
  const top = new Map(readdirSync(root, { withFileTypes: true }).map((e) => [e.name, e]));
  for (const name of SHIP) {
    const e = top.get(name);
    if (e?.isDirectory()) walk(name);
    else if (e?.isFile()) files.push(name);
  }
  return files;
}

// Returns human-readable problems; an empty list means the build is clean.
export function audit(root, files = collectFiles(root)) {
  const problems = [];
  const known = new Set(files);
  if (!known.has('index.html')) problems.push('index.html is missing from the top level');

  const checkRef = (from, ref, base) => {
    if (!ref || /^(#|data:|blob:)/.test(ref)) return;
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(ref)) return; // external, reported below
    if (ref.startsWith('/')) return void problems.push(`${from}: absolute path "${ref}" breaks inside itch.io`);
    const target = posix.normalize(posix.join(base, ref.split(/[?#]/)[0]));
    if (!known.has(target)) problems.push(`${from}: broken reference "${ref}"`);
  };

  for (const file of files) {
    if (!/\.(html|css|js|mjs|json|svg)$/.test(file)) continue;
    const text = readFileSync(join(root, file), 'utf8');
    const base = posix.dirname(file);
    text.split('\n').forEach((line, i) => {
      const url = line.match(/\b(?:https?|wss?):\/\/[^\s'"`)<>]+/i) || line.match(/["'`(]\s*(\/\/[\w-]+\.[^\s'"`)]+)/);
      if (url && !/^http:\/\/www\.w3\.org\//.test(url[0])) problems.push(`${file}:${i + 1}: external URL ${url[1] || url[0]}`);
      const net = line.match(/\b(fetch\s*\(|XMLHttpRequest|new\s+WebSocket|new\s+EventSource|sendBeacon|importScripts)/);
      if (net && /\.(html|js|mjs)$/.test(file)) problems.push(`${file}:${i + 1}: network call ${net[1]}`);
    });
    if (file.endsWith('.html')) {
      for (const m of text.matchAll(/\b(?:src|href)\s*=\s*["']([^"']*)["']/g)) checkRef(file, m[1], base);
      for (const m of text.matchAll(/\.src\s*=\s*["']([^"']+)["']/g)) checkRef(file, m[1], base);
    }
    if (file.endsWith('.css')) {
      for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) checkRef(file, m[1], base);
      for (const m of text.matchAll(/@import\s+["']([^"']+)["']/g)) checkRef(file, m[1], base);
    }
    if (/\.m?js$/.test(file)) {
      if (file !== 'standalone.js') {
        for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;'"]*?from\s*["']([^"']+)["']/g)) checkRef(file, m[1], base);
        for (const m of text.matchAll(/\bimport\s*\(\s*["']([^"']+)["']/g)) checkRef(file, m[1], base);
      }
      // Parse as the browser will: standalone.js is a classic script.
      const type = file === 'standalone.js' ? 'commonjs' : 'module';
      const r = spawnSync(process.execPath, [`--input-type=${type}`, '--check', '-'], { input: text, encoding: 'utf8' });
      if (r.status !== 0) problems.push(`${file}: syntax error\n${r.stderr.trim().split('\n').slice(0, 5).join('\n')}`);
    }
  }
  return problems;
}

// ---- Minimal ZIP writer and reader ------------------------------------------
const crc = zlibCrc32 || ((buf) => {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
});
const DOS_DATE = (1 << 5) | 1; // 1980-01-01, so identical input gives an identical zip

export function writeZip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(data, { level: 9 });
    const stored = packed.length >= data.length;
    const body = stored ? data : packed;
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(0x0800, 2); // UTF-8 names
    head.writeUInt16LE(stored ? 0 : 8, 4);
    head.writeUInt16LE(0, 6);
    head.writeUInt16LE(DOS_DATE, 8);
    head.writeUInt32LE(crc(data), 10);
    head.writeUInt32LE(body.length, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(nameBuf.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), head, nameBuf, body);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE((0o100644 << 16) >>> 0, 6);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from('PK\x01\x02\x14\x03', 'latin1'), head, tail, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

export function readZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (eocd < 0) throw new Error('Not a zip: no end-of-directory record');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Corrupt central directory');
    const method = buf.readUInt16LE(p + 10);
    const sum = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const skip = buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    const at = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
    const raw = buf.subarray(start, start + size);
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    if (crc(data) !== sum) throw new Error(`Checksum mismatch in ${name}`);
    out.push({ name, data });
    p += 46 + nameLen + skip;
  }
  return out;
}

export function pack(root, outFile = join(root, 'dist', 'slapjam-build.zip')) {
  if (existsSync(join(root, 'main.js'))) writeFileSync(join(root, 'standalone.js'), bundle(root));
  const files = collectFiles(root);
  const problems = audit(root, files);
  if (problems.length) throw new Error(`Build stopped:\n  - ${problems.join('\n  - ')}`);
  const zip = writeZip(files.map((name) => ({ name, data: readFileSync(join(root, name)) })));
  if (zip.length > MAX_BYTES) throw new Error(`Zip is ${zip.length} bytes, over the 2 MB limit`);
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, zip);

  // Trust the bytes on disk, not the ones in memory.
  const back = readZip(readFileSync(outFile));
  if (!back.some((e) => e.name === 'index.html')) throw new Error('index.html is not at the zip root');
  for (const e of back) {
    if (!e.data.equals(readFileSync(join(root, e.name)))) throw new Error(`${e.name} did not survive packing`);
  }
  return { outFile, files, bytes: zip.length };
}

const here = fileURLToPath(import.meta.url);
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(here)) {
  const flag = process.argv.indexOf('--out');
  try {
    const r = pack(resolve(dirname(here), '..'), flag > 0 ? resolve(process.argv[flag + 1]) : undefined);
    console.log(`No external URLs, broken references or syntax errors in ${r.files.length} files.`);
    for (const f of r.files) console.log(`  ${f}`);
    console.log(`Wrote dist/${r.outFile.split(/[\\/]/).pop()} (${(r.bytes / 1024).toFixed(1)} KB), index.html at the root.`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
