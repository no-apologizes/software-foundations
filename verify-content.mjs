import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

function verify(sourceDir, chaptersDir) {
  const indexPath = join(chaptersDir, '_index.json');
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));

  let ok = 0;
  let failed = 0;

  for (const entry of index.chapters) {
    const jsonPath = join(chaptersDir, entry.file);
    const chapter = JSON.parse(readFileSync(jsonPath, 'utf8'));
    const sourcePath = join(sourceDir, entry.name + '.v');
    const original = readFileSync(sourcePath);

    const errors = [];

    // Check contiguity: each block.start must equal previous block.end
    for (let i = 0; i < chapter.blocks.length; i++) {
      const block = chapter.blocks[i];
      if (i === 0 && block.start !== 0) {
        errors.push(`First block starts at ${block.start}, expected 0`);
      }
      if (i > 0) {
        const prev = chapter.blocks[i - 1];
        if (block.start !== prev.end) {
          errors.push(`Gap/overlap at block ${i}: prev.end=${prev.end}, start=${block.start}`);
        }
      }
      if (block.start >= block.end) {
        errors.push(`Block ${i} has zero or negative length: [${block.start}, ${block.end})`);
      }
    }

    // Check coverage: last block.end must equal file length
    const lastBlock = chapter.blocks[chapter.blocks.length - 1];
    if (lastBlock && lastBlock.end !== original.length) {
      errors.push(`Last block ends at ${lastBlock.end}, file is ${original.length} bytes`);
    }

    // Check byte-exact round-trip by concatenating content fields
    const reconstructed = Buffer.concat(
      chapter.blocks.map(b => Buffer.from(b.content, 'utf8'))
    );

    if (!reconstructed.equals(original)) {
      // Find first mismatch byte
      const len = Math.min(reconstructed.length, original.length);
      let mismatchAt = -1;
      for (let j = 0; j < len; j++) {
        if (reconstructed[j] !== original[j]) {
          mismatchAt = j;
          break;
        }
      }
      if (mismatchAt === -1 && reconstructed.length !== original.length) {
        mismatchAt = len;
      }

      const ctx = 40;
      const start = Math.max(0, mismatchAt - ctx);
      const origSnippet = original.subarray(start, mismatchAt + ctx).toString('utf8');
      const reconSnippet = reconstructed.subarray(start, mismatchAt + ctx).toString('utf8');

      errors.push(
        `Byte mismatch at offset ${mismatchAt}` +
        ` (original: ${original.length} bytes, reconstructed: ${reconstructed.length} bytes)` +
        `\n  Original:      ...${JSON.stringify(origSnippet)}...` +
        `\n  Reconstructed: ...${JSON.stringify(reconSnippet)}...`
      );
    }

    // Verify byte offsets match content lengths
    for (let i = 0; i < chapter.blocks.length; i++) {
      const block = chapter.blocks[i];
      const contentBytes = Buffer.byteLength(block.content, 'utf8');
      const spanBytes = block.end - block.start;
      if (contentBytes !== spanBytes) {
        errors.push(
          `Block ${i} content length (${contentBytes} bytes) ` +
          `!= span (${spanBytes} bytes) [${block.start}..${block.end})`
        );
      }
    }

    if (errors.length > 0) {
      console.error(`FAIL ${entry.name}:`);
      for (const err of errors) {
        console.error(`  ${err}`);
      }
      failed++;
    } else {
      console.log(`  OK ${entry.name} (${chapter.blocks.length} blocks, ${original.length} bytes)`);
      ok++;
    }
  }

  console.log(`\n${ok} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

function main() {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.error('Usage: node verify-content.mjs <source-dir> <chapters-dir>');
    process.exit(1);
  }
  verify(args[0], args[1]);
}

main();
