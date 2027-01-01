import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';

const ROOT = import.meta.dirname;

const OK = '\x1b[32m✓\x1b[0m';
const FAIL = '\x1b[31m✗\x1b[0m';
const WARN = '\x1b[33m!\x1b[0m';
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

let failures = 0;

function pass(msg) { console.log(`  ${OK} ${msg}`); }
function fail(msg) { console.log(`  ${FAIL} ${msg}`); failures++; }
function warn(msg) { console.log(`  ${WARN} ${msg}`); }
function info(msg) { console.log(`  ${DIM}${msg}${RESET}`); }

function run(cmd, opts = {}) {
  try {
    return execSync(cmd, { encoding: 'utf8', timeout: 15000, ...opts }).trim();
  } catch {
    return null;
  }
}

// ── Prerequisites ───────────────────────────────────────────────────

console.log('\n\x1b[1mPrerequisites\x1b[0m\n');

// Node version
const nodeVer = process.versions.node;
const nodeMajor = parseInt(nodeVer.split('.')[0], 10);
if (nodeMajor >= 24) {
  pass(`Node.js v${nodeVer}`);
} else {
  fail(`Node.js v${nodeVer} — need v24+`);
}

// ws package
if (existsSync(join(ROOT, 'node_modules', 'ws'))) {
  pass('ws package installed');
} else {
  fail('ws package missing — run: npm install');
}

// WSL
const wslList = run('wsl.exe --list --quiet');
if (wslList === null) {
  fail('WSL not available');
} else {
  pass('WSL available');

  // archlinux distro
  const distros = wslList.replace(/\0/g, '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (distros.some(d => /^archlinux$/i.test(d))) {
    pass('archlinux distro installed');
  } else {
    fail(`archlinux distro not found (have: ${distros.join(', ')})`);
  }

  // opam
  const opamVer = run('wsl.exe -d archlinux -e opam --version');
  if (opamVer) {
    pass(`opam ${opamVer}`);
  } else {
    fail('opam not found in WSL');
  }

  // apodeixis switch
  const switches = run('wsl.exe -d archlinux -e opam switch list --short');
  if (switches && switches.split(/\r?\n/).some(s => s.trim() === 'apodeixis')) {
    pass('opam switch apodeixis exists');
  } else {
    fail('opam switch apodeixis not found');
  }

  // coqidetop binary
  const coqBin = '/home/apologizes/.opam/apodeixis/bin/coqidetop';
  const coqCheck = run(`wsl.exe -d archlinux -e test -x ${coqBin} && echo ok`);
  if (coqCheck && coqCheck.includes('ok')) {
    pass(`coqidetop binary found`);
    const coqVer = run(`wsl.exe -d archlinux -e ${coqBin} --version 2>&1`);
    if (coqVer) {
      const verLine = coqVer.split('\n').find(l => /version/i.test(l)) || coqVer.split('\n')[0];
      info(verLine.trim());
    }
  } else {
    fail(`coqidetop not found at ${coqBin}`);
  }
}

// ── SF Source ────────────────────────────────────────────────────────

console.log('\n\x1b[1mSF Source\x1b[0m\n');

const sfSourceDir = join(ROOT, 'sf-source', 'lf');
if (existsSync(sfSourceDir)) {
  const vFiles = readdirSync(sfSourceDir).filter(f => f.endsWith('.v'));
  pass(`sf-source/lf/ found (${vFiles.length} .v files)`);
} else {
  fail('sf-source/lf/ not found');
  info('Download Logical Foundations from:');
  info('  https://softwarefoundations.cis.upenn.edu/lf-current/lf.tgz');
  info('Extract into sf-source/lf/');
}

// ── Parsed Chapters ─────────────────────────────────────────────────

console.log('\n\x1b[1mParsed Chapters\x1b[0m\n');

const chaptersDir = join(ROOT, 'chapters', 'lf');
if (existsSync(chaptersDir)) {
  const jsonFiles = readdirSync(chaptersDir).filter(f => f.endsWith('.json'));
  if (jsonFiles.length > 0) {
    pass(`chapters/lf/ has ${jsonFiles.length} JSON files`);
  } else {
    fail('chapters/lf/ exists but has no JSON files');
    info('Run: node parse-chapters.mjs sf-source/lf chapters');
  }
} else {
  warn('chapters/lf/ not found — running parser...');
  if (existsSync(sfSourceDir)) {
    const parseResult = run(`node "${join(ROOT, 'parse-chapters.mjs')}" "${sfSourceDir}" "${join(ROOT, 'chapters')}"`, {
      timeout: 30000,
      cwd: ROOT,
    });
    if (parseResult !== null) {
      console.log(parseResult.split('\n').map(l => `    ${l}`).join('\n'));
      const jsonFiles = existsSync(chaptersDir)
        ? readdirSync(chaptersDir).filter(f => f.endsWith('.json'))
        : [];
      if (jsonFiles.length > 0) {
        pass(`Parser produced ${jsonFiles.length} JSON files`);
      } else {
        fail('Parser ran but no JSON files found');
      }
    } else {
      fail('Parser failed');
    }
  } else {
    fail('Cannot parse — sf-source/lf/ missing');
  }
}

// ── Compiled Chapters ───────────────────────────────────────────────

console.log('\n\x1b[1mCompiled Chapters\x1b[0m\n');

if (failures > 0) {
  warn('Skipping compilation — prerequisites failed');
} else {
  const { chapters } = JSON.parse(readFileSync(join(chaptersDir, '_index.json'), 'utf8'));
  const allCompiled = () => chapters.every(({ name }) => existsSync(join(sfSourceDir, `${name}.vo`)));
  if (!allCompiled()) {
    info('Compiling chapters, about 15 seconds...');
    run(`node "${join(ROOT, 'compile-chapters.mjs')}"`, { timeout: 300000 });
  }
  if (allCompiled()) pass(`${chapters.length} chapters compiled`);
  else fail('Some chapters did not compile — run: node compile-chapters.mjs');
}

// ── Bridge Test ─────────────────────────────────────────────────────

console.log('\n\x1b[1mBridge Test\x1b[0m\n');

if (failures > 0) {
  warn('Skipping bridge test — prerequisites failed');
} else {
  try {
    const { createSession } = await import('./rocq-bridge.mjs');
    const session = createSession();

    const initId = await session.init();
    if (typeof initId !== 'number' || initId < 1) {
      throw new Error(`Init returned unexpected state id: ${initId}`);
    }
    pass(`Init succeeded (state ${initId})`);

    const result = await session.run(['From LF Require Import Basics.', 'Definition setup_test := 42.']);
    if (result.error) throw new Error(result.error);
    pass('Chapter import succeeded');

    await session.quit();
    pass('Quit succeeded');
  } catch (err) {
    fail(`Bridge test failed: ${err.message}`);
  }
}

// ── Summary ─────────────────────────────────────────────────────────

console.log('');
if (failures === 0) {
  console.log('\x1b[32m\x1b[1mAll checks passed.\x1b[0m Put SF_PASSWORD=<pw> in .env, then: npm start\n');
} else {
  console.log(`\x1b[31m\x1b[1m${failures} check(s) failed.\x1b[0m Fix the issues above and re-run.\n`);
  process.exit(1);
}
