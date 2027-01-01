import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSentences, mergeBlocks } from './public/chapter-doc.mjs';
import { namesIn } from './public/rocq-names.mjs';

// Chapter order from toc.html
const CHAPTER_ORDER = [
  'Preface', 'Basics', 'Induction', 'Lists', 'Poly', 'Tactics',
  'Logic', 'IndProp', 'Maps', 'ProofObjects', 'IndPrinciples',
  'CurryHoward', 'Rel', 'Imp', 'ImpParser', 'ImpCEvalFun',
  'Extraction', 'Auto', 'AltAuto', 'Postscript', 'Bib'
];

// ── Tokenizer ────────────────────────────────────────────────────────
// State machine that splits a .v file buffer into contiguous blocks.
// States: 'code', 'string' (inside "..."), 'comment' (inside (* ... *))
// Comments nest; strings don't appear inside comments for Coq.

function tokenize(buf) {
  const blocks = [];
  let i = 0;
  let blockStart = 0;
  let state = 'code';
  let depth = 0;
  let isCoqdoc = false;

  function pushBlock(type, end) {
    if (end > blockStart) {
      blocks.push({ type, start: blockStart, end });
    }
    blockStart = end;
  }

  while (i < buf.length) {
    if (state === 'code') {
      if (buf[i] === 0x28 /* ( */ && i + 1 < buf.length && buf[i + 1] === 0x2a /* * */) {
        pushBlock('code', i);
        // Determine if coqdoc: (** but not (**)  [i.e. (**) is just (* then *)]
        isCoqdoc = i + 2 < buf.length
          && buf[i + 2] === 0x2a /* * */
          && !(i + 3 < buf.length && buf[i + 3] === 0x29 /* ) */);
        depth = 1;
        state = 'comment';
        i += 2;
      } else if (buf[i] === 0x22 /* " */) {
        state = 'string';
        i += 1;
      } else {
        i += 1;
      }
    } else if (state === 'string') {
      if (buf[i] === 0x22 /* " */) {
        if (i + 1 < buf.length && buf[i + 1] === 0x22 /* " */) {
          i += 2; // escaped ""
        } else {
          state = 'code';
          i += 1;
        }
      } else {
        i += 1;
      }
    } else if (state === 'comment') {
      if (buf[i] === 0x28 /* ( */ && i + 1 < buf.length && buf[i + 1] === 0x2a /* * */) {
        depth += 1;
        i += 2;
      } else if (buf[i] === 0x2a /* * */ && i + 1 < buf.length && buf[i + 1] === 0x29 /* ) */) {
        depth -= 1;
        if (depth === 0) {
          i += 2;
          pushBlock(isCoqdoc ? 'coqdoc' : 'comment', i);
          state = 'code';
        } else {
          i += 2;
        }
      } else {
        i += 1;
      }
    }
  }

  // Final block — whatever remains
  if (blockStart < buf.length) {
    pushBlock(state === 'code' ? 'code' : 'unterminated', buf.length);
  }

  return blocks;
}

// ── Coqdoc classifier ────────────────────────────────────────────────
// Takes the inner text of a (** ... *) block and classifies it.

function classifyCoqdoc(inner) {
  const trimmed = inner.trim();

  // Exercise end marker: []
  if (trimmed === '[]') {
    return { subtype: 'exercise_end' };
  }

  // Heading or exercise: starts with one or more *
  const starMatch = trimmed.match(/^(\*+)\s*(.*)/s);
  if (starMatch) {
    const level = starMatch[1].length;
    const rest = starMatch[2];

    // Four stars + "Exercise" = exercise start
    if (level === 4) {
      const exMatch = rest.match(/^Exercise\s*:\s*(\d+)\s*stars?\s*,\s*([^()]+)\(([^)]+)\)/);
      if (exMatch) {
        const tags = exMatch[2].split(',').map(tag => tag.trim().replace(/\s+/g, ' '));
        return {
          subtype: 'exercise_start',
          stars: parseInt(exMatch[1], 10),
          // "standard" says nothing next to another tag such as "optional"
          category: tags.filter(tag => tag !== 'standard').join(', ') || 'standard',
          name: exMatch[3].trim()
        };
      }
      // Fallback: four-star heading that doesn't match exercise pattern
      // (shouldn't happen in SF, but handle gracefully)
    }

    return { subtype: 'heading', level };
  }

  return { subtype: 'prose' };
}

// ── Declaration extractor ────────────────────────────────────────────
// Finds Theorem, Lemma, Definition, Example, Fixpoint, etc. in code blocks.
// Simple: looks for keyword followed by an identifier at the start of a line
// or after whitespace, outside of comments/strings.

const DECL_RE = /(?:^|(?<=\s))(?:Theorem|Lemma|Definition|Example|Fixpoint|CoFixpoint|Inductive|Variant|Record|Class|Instance|Function|Program\s+(?:Definition|Fixpoint|Lemma))\s+([a-zA-Z_][a-zA-Z0-9_']*)/gm;

function extractDeclarations(codeText) {
  const decls = [];
  let m;
  DECL_RE.lastIndex = 0;
  while ((m = DECL_RE.exec(codeText)) !== null) {
    decls.push(m[1]);
  }
  return decls;
}

// ── Import extractor ─────────────────────────────────────────────────
// Collects all top-level Require/Import/Export/Set/Unset lines from code blocks
// that appear in the chapter header (before any substantive definitions).
// Skips over prose/comment blocks. Stops at the first code block that
// contains non-import, non-whitespace, non-Set/Unset content.

const IMPORT_LINE_RE = /^(?:From\s|Require\s|Import\s|Export\s|Set\s|Unset\s|Open\s+Scope\s|Close\s+Scope\s)/;
const MODULE_LINE_RE = /^Module\s/;

function extractImports(blocks, buf) {
  const importLines = [];
  for (const block of blocks) {
    if (block.type !== 'code') continue;

    const text = buf.subarray(block.start, block.end).toString('utf8');
    const lines = text.split('\n');
    let hasNonImport = false;

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed === '') continue;
      if (IMPORT_LINE_RE.test(trimmed)) {
        importLines.push(trimmed);
      } else if (MODULE_LINE_RE.test(trimmed)) {
        // Module declarations at the top are part of the header
        importLines.push(trimmed);
      } else {
        hasNonImport = true;
        break;
      }
    }

    if (hasNonImport) break;
  }
  return importLines.join('\n');
}

// ── Chapter parser ───────────────────────────────────────────────────

function parseChapter(buf, chapterName, volume, order) {
  const rawBlocks = tokenize(buf);

  // Classify each block and attach content
  const blocks = [];
  let inExercise = false;

  for (const raw of rawBlocks) {
    const content = buf.subarray(raw.start, raw.end).toString('utf8');
    const block = { start: raw.start, end: raw.end, content };

    if (raw.type === 'coqdoc') {
      // Extract inner text (strip (** and *))
      const inner = content.slice(3, -2);
      const info = classifyCoqdoc(inner);

      if (info.subtype === 'exercise_start') {
        block.type = 'exercise_start';
        block.name = info.name;
        block.stars = info.stars;
        block.category = info.category;
        inExercise = true;
      } else if (info.subtype === 'exercise_end') {
        block.type = 'exercise_end';
        inExercise = false;
      } else if (info.subtype === 'heading') {
        block.type = 'heading';
        block.level = info.level;
      } else {
        block.type = 'prose';
      }
    } else if (raw.type === 'comment') {
      block.type = 'comment';
    } else if (raw.type === 'code') {
      block.type = 'code';
      if (inExercise) {
        const decls = extractDeclarations(content);
        if (decls.length > 0) {
          block.declarations = decls;
        }
      }
    } else {
      block.type = raw.type;
    }

    blocks.push(block);
  }

  // Extract title from first heading
  let title = chapterName;
  for (const b of blocks) {
    if (b.type === 'heading' && b.level === 1) {
      const inner = b.content.slice(3, -2).trim();
      // Strip leading stars and space
      title = inner.replace(/^\*+\s*/, '');
      break;
    }
  }

  // Extract imports
  const imports = extractImports(rawBlocks, buf);

  return {
    volume,
    chapter: chapterName,
    title,
    order,
    imports,
    blocks
  };
}

// ── _CoqProject parser ───────────────────────────────────────────────

function parseCoqProject(text) {
  const flags = [];
  const tokens = text.trim().split(/\s+/);
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok === '-Q' || tok === '-R') {
      flags.push({ flag: tok, path: tokens[i + 1] || '', name: tokens[i + 2] || '' });
      i += 3;
    } else if (tok === '-arg') {
      flags.push({ flag: '-arg', value: tokens[i + 1] || '' });
      i += 2;
    } else {
      i += 1;
    }
  }
  return flags;
}

// ── Main ─────────────────────────────────────────────────────────────

function main() {
  const args = process.argv.slice(2);
  if (args.length < 1) {
    console.error('Usage: node parse-chapters.mjs <source-dir> [output-dir]');
    process.exit(1);
  }

  const sourceDir = args[0];
  const outputDir = args[1] || join(sourceDir, '..', '..', 'chapters');

  // Read _CoqProject to determine volume name
  const coqProjectPath = join(sourceDir, '_CoqProject');
  const coqProjectText = readFileSync(coqProjectPath, 'utf8');
  const coqFlags = parseCoqProject(coqProjectText);

  // Volume name from -Q flag
  const qFlag = coqFlags.find(f => f.flag === '-Q');
  const volume = qFlag ? qFlag.name.toLowerCase() : basename(sourceDir).toLowerCase();

  // Find .v files (exclude Test files and mac resource forks)
  const allFiles = readdirSync(sourceDir);
  const vFiles = allFiles
    .filter(f => f.endsWith('.v') && !f.endsWith('Test.v') && !f.startsWith('._'))
    .map(f => f.replace('.v', ''));

  // Sort by chapter order; unknown chapters go at the end
  vFiles.sort((a, b) => {
    const ia = CHAPTER_ORDER.indexOf(a);
    const ib = CHAPTER_ORDER.indexOf(b);
    const oa = ia >= 0 ? ia : 999;
    const ob = ib >= 0 ? ib : 999;
    return oa - ob || a.localeCompare(b);
  });

  // Create output directory
  const volumeDir = join(outputDir, volume);
  mkdirSync(volumeDir, { recursive: true });

  const namesOf = {}; // what each chapter declares, for the highlighter
  let parsed = 0;
  let totalBlocks = 0;
  let totalExercises = 0;

  for (let idx = 0; idx < vFiles.length; idx++) {
    const name = vFiles[idx];
    const filePath = join(sourceDir, name + '.v');
    const buf = readFileSync(filePath);

    const chapter = parseChapter(buf, name, volume, idx);

    namesOf[name] = declaredNames(chapter);

    const exerciseCount = chapter.blocks.filter(b => b.type === 'exercise_start').length;
    totalBlocks += chapter.blocks.length;
    totalExercises += exerciseCount;

    const outPath = join(volumeDir, name + '.json');
    writeFileSync(outPath, JSON.stringify(chapter, null, 2));

    console.log(`  ${name}: ${chapter.blocks.length} blocks, ${exerciseCount} exercises`);
    parsed++;
  }

  // Write volume index
  const index = {
    volume,
    coqProject: coqProjectText.trim(),
    flags: coqFlags,
    chapters: vFiles.map((name, idx) => ({
      name,
      order: idx,
      file: name + '.json',
      names: namesOf[name]
    }))
  };
  writeFileSync(join(volumeDir, '_index.json'), JSON.stringify(index, null, 2));

  console.log(`\nParsed ${parsed} chapters (${totalBlocks} blocks, ${totalExercises} exercises)`);
  console.log(`Output: ${volumeDir}`);
}

// Names that later chapters can use as they are. Those inside a module need its
// name in front, and single letters are almost always variables there.
function declaredNames(chapter) {
  const { sentences } = buildSentences(mergeBlocks(chapter.blocks), (exercise, part, original) => original);
  const names = {};
  const scopes = []; // whether each open module or section hides its names
  for (const { text } of sentences) {
    const scope = text.match(/^(Module|Section)\s+(Import\s|Export\s)?[^:]*$/);
    if (scope) scopes.push(scope[1] === 'Module' && !scope[2]);
    else if (/^End\s/.test(text)) scopes.pop();
    else if (!scopes.includes(true)) {
      for (const [name, kind] of namesIn(text)) if (!/^[a-z]$/.test(name)) names[name] = kind;
    }
  }
  return names;
}

export { tokenize, classifyCoqdoc, parseChapter, parseCoqProject, extractDeclarations };

const __filename = fileURLToPath(import.meta.url);
if (process.argv[1] === __filename) main();
