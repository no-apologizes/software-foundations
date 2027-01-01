// Copies the answer files to other folders. Each one gets the same files, plus
// history/<day>/ with every file as it was at the end of a day it changed.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { writeFileSafely } from './safe-write.mjs';

const RETRY_MS = 60_000;

// Files are named relative to `sourceDir`, which the backups must be outside of.
export function createBackups(sourceDir, backupDirs, { today = localDay, retryMs = RETRY_MS } = {}) {
  for (const dir of backupDirs) {
    if (!isAbsolute(dir)) throw new Error(`The backup folder needs a full path: ${dir}`);
    if (isInside(dir, sourceDir)) throw new Error(`The backup folder is inside the answers folder: ${dir}`);
  }

  // What each folder still has to get. At the start that is everything, since
  // a folder may have been missing last time.
  const waiting = new Map(backupDirs.map(dir => [dir, new Set(readableFiles(sourceDir))]));
  const failed = new Set();
  let retry = null;

  function copy(file, dir) {
    const text = readFileSync(join(sourceDir, file), 'utf8');
    const target = join(dir, file);
    if (existsSync(target) && readFileSync(target, 'utf8') === text) return;
    // History first: if the second write fails, the whole file is tried again.
    writeFileSafely(join(dir, 'history', today(), file), text);
    writeFileSafely(target, text);
  }

  function copyWaiting() {
    for (const [dir, files] of waiting) {
      try {
        for (const file of files) {
          copy(file, dir);
          files.delete(file);
        }
        failed.delete(dir);
      } catch (err) {
        if (!failed.has(dir)) console.error(`Could not back up to ${dir}:`, err.message);
        failed.add(dir);
      }
    }
    clearTimeout(retry);
    if (failed.size > 0) retry = setTimeout(copyWaiting, retryMs).unref();
  }

  copyWaiting();

  return {
    // Never throws: the answer itself is already saved.
    update(file) {
      for (const files of waiting.values()) files.add(file);
      copyWaiting();
    },
    failed: () => [...failed],
  };
}

function isInside(dir, parent) {
  const path = relative(parent, dir);
  return !path.startsWith('..') && !isAbsolute(path);
}

// A damaged file must not replace its good backup.
function readableFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true }).filter((file) => {
    if (!file.endsWith('.json')) return false;
    try {
      JSON.parse(readFileSync(join(dir, file), 'utf8'));
      return true;
    } catch (err) {
      console.error(`Not backing up ${file}, which cannot be read:`, err.message);
      return false;
    }
  });
}

function localDay() {
  const now = new Date();
  const pad = number => String(number).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
