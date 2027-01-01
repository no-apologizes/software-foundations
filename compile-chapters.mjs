// Compiles the book's chapters so they can import each other.
// Usage: node compile-chapters.mjs
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = import.meta.dirname;
const SOURCE_DIR = join(ROOT, 'sf-source', 'lf');
const ROCQ = '/home/apologizes/.opam/apodeixis/bin/rocq';

// The index lists chapters in book order, so each one's imports come first.
const { chapters } = JSON.parse(readFileSync(join(ROOT, 'chapters', 'lf', '_index.json'), 'utf8'));

for (const { name } of chapters) {
  const result = spawnSync(
    'wsl.exe',
    ['-d', 'archlinux', '--cd', SOURCE_DIR, '-e', ROCQ, 'compile', '-Q', '.', 'LF', `${name}.v`],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) {
    console.error(`${name} failed:\n${result.stderr || result.error}`);
    process.exit(1);
  }
  console.log(`compiled ${name}`);
}
