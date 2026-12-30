import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { audit, MAX_BYTES, pack, readZip, writeZip } from '../scripts/pack-itch.mjs';
import { bundle } from '../scripts/bundle.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function site(t, files) {
  const dir = mkdtempSync(join(tmpdir(), 'slapjam-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

test('pack: the CLI builds a valid zip with index.html at the root', (t) => {
  const out = join(site(t, {}), 'build.zip');
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/pack-itch.mjs'), '--out', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const buf = readFileSync(out);
  assert.ok(buf.length < MAX_BYTES);
  const names = readZip(buf).map((e) => e.name); // also verifies every checksum
  for (const need of ['index.html', 'style.css', 'main.js', 'standalone.js', 'engine/audio.js', 'game/solstice.js']) assert.ok(names.includes(need), need);
  assert.ok(!names.some((n) => /^(test|scripts|dist)\//.test(n)), 'development files stay out');

  const unzip = spawnSync('unzip', ['-t', out], { encoding: 'utf8' });
  if (!unzip.error) assert.equal(unzip.status, 0, unzip.stdout);
});

test('pack: identical input gives an identical zip', () => {
  const e = [{ name: 'index.html', data: Buffer.from('<p>hi</p>') }, { name: 'a/é.txt', data: Buffer.alloc(5000, 'x') }];
  assert.ok(writeZip(e).equals(writeZip(e)));
  assert.deepEqual(readZip(writeZip(e)).map((x) => [x.name, x.data.length]), [['index.html', 9], ['a/é.txt', 5000]]);
});

test('pack: a damaged zip is rejected', () => {
  const z = writeZip([{ name: 'a.txt', data: Buffer.from('abc') }]);
  z[z.indexOf('abc')] ^= 1;
  assert.throws(() => readZip(z), /Checksum/);
  assert.throws(() => readZip(Buffer.from('nope')), /Not a zip/);
});

test('audit: the shipped game is clean', () => {
  assert.deepEqual(audit(ROOT), []);
});

test('audit: catches each kind of problem', (t) => {
  const cases = [
    [{ 'index.html': '<script src="https://cdn.example.com/x.js"></script>' }, /external URL https:\/\/cdn/],
    [{ 'index.html': '<link href="//fonts.example.com/css">' }, /external URL \/\/fonts/],
    [{ 'index.html': '<img src="nope.png">' }, /broken reference "nope\.png"/],
    [{ 'index.html': '<img src="/abs.png">' }, /absolute path/],
    [{ 'index.html': '', 'style.css': '@font-face{src:url(font.woff2)}' }, /style\.css: broken reference/],
    [{ 'index.html': '', 'main.js': 'import { a } from "./Engine/a.js";', 'engine/a.js': 'export const a = 1;' }, /broken reference "\.\/Engine/],
    [{ 'index.html': '', 'main.js': 'const = 4;' }, /main\.js: syntax error/],
    [{ 'index.html': '', 'main.js': 'fetch("x")' }, /network call/],
    [{ 'main.js': '' }, /index\.html is missing/],
  ];
  for (const [files, want] of cases) assert.match(audit(site(t, files)).join('\n'), want);
});

test('pack: refuses to build when the audit fails', (t) => {
  const dir = site(t, { 'index.html': '<img src="nope.png">' });
  assert.throws(() => pack(dir), /Build stopped/);
});

test('bundle: standalone.js matches the current sources', () => {
  assert.equal(readFileSync(join(ROOT, 'standalone.js'), 'utf8'), bundle(ROOT), 'run: node scripts/bundle.mjs');
});

test('bundle: links modules and rejects syntax it cannot handle', (t) => {
  const dir = site(t, {
    'main.js': "import { a as b, inc } from './lib/x.js';\nresult.value = inc(b);",
    'lib/x.js': 'export const a = 1;\nexport function inc(n) { return n + 1; }\n',
  });
  const result = {};
  vm.runInNewContext(bundle(dir), { result });
  assert.equal(result.value, 2);
  assert.throws(() => bundle(site(t, { 'main.js': 'export default 1;' })), /unsupported module syntax/);
});
