// Stamps a copy of the site that is about to be published: writes the hash of
// every file in PRECACHE into its sw.js, so that the browser never mixes the
// files of two versions (see sw.js).
//   node tools/stamp-site.mjs FOLDER
// Run it on a copy, not on the repository itself (there, HASHES stays null).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

// Returns the version: a hash of the hashes of all files.
export function stamp_site(folder) {
  const file = path.join(folder, 'sw.js');
  const source = fs.readFileSync(file, 'utf8');
  const list = /^const PRECACHE = (\[[\s\S]*?\n\]);/m.exec(source);
  const line = /^const HASHES = .*;$/m;
  if (!list || !line.test(source)) throw new Error(`${file} has no PRECACHE or HASHES`);
  const precache = new Function(`return ${list[1]};`)();      // (our own file)
  const files = Object.fromEntries(precache.map((f) =>
    [f, sha256(fs.readFileSync(path.join(folder, f === './' ? 'index.html' : f)))]));
  const version = sha256(JSON.stringify(files)).slice(0, 12);
  fs.writeFileSync(file, source.replace(line, () => `const HASHES = ${JSON.stringify({ version, files })};`));
  return version;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) {
    console.error('usage: node tools/stamp-site.mjs FOLDER');
    process.exit(2);
  }
  console.log(`version ${stamp_site(process.argv[2])}`);
}
