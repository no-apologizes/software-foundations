// Finds the names that Rocq code declares, so the highlighter can colour their uses.

import { DECLARES, SENTENCE_START, tokenizeLine } from './rocq-tokens.mjs';

// Returns a Map of name → 'function', 'theorem', 'type', 'constructor' or 'tactic'. Leaves out
// single small letters, which are nearly always variables wherever they are used.
export function namesIn(sentence) {
  const found = new Map();
  const tokens = [];
  let state = SENTENCE_START;
  for (const line of sentence.split('\n')) {
    const result = tokenizeLine(line, state);
    state = result.state;
    for (const token of fillGaps(line, result.tokens)) {
      if (!token.type?.startsWith('comment') && token.type !== 'string') tokens.push(token);
    }
  }

  const first = tokens.find(t => DECLARES.has(t.text) && t.type === 'command');
  const kind = first && DECLARES.get(first.text);
  if (!kind || kind === 'variable' || kind === 'module') return found;
  const name = tokens.slice(tokens.indexOf(first) + 1).find(t => t.type === kind);
  if (name) found.set(name.text, kind);

  // `with` starts another type or function of a mutual declaration, and `|` a
  // constructor, except inside a match.
  const isRecord = ['Record', 'Structure', 'Class'].includes(first.text);
  let inBody = false;
  let matches = 0;
  const open = []; // brackets
  for (let i = tokens.indexOf(name) + 1; i < tokens.length; i++) {
    const { text, type } = tokens[i];
    const next = tokens[i + 1];
    if (text === 'match') matches++;
    else if (text === 'end') matches--;
    else if (type?.startsWith('bracket')) {
      if ('([{'.includes(text)) open.push(text);
      else open.pop();
    }
    if (matches > 0 || !next || !/^[\p{L}_]/u.test(next.text)) {
      if (text === ':=') inBody = true;
      continue;
    }
    if (text === 'with' && /^[({[:]$/.test(tokens[i + 2]?.text)) {
      found.set(next.text, kind);
      inBody = false;
    } else if (kind === 'type' && open.length === 0 && ((text === ':=' && !inBody) || (text === '|' && inBody))) {
      found.set(next.text, 'constructor');
    } else if (isRecord && open.join('') === '{' && (text === '{' || text === ';') && inBody) {
      found.set(next.text, 'function'); // a record field
    }
    if (text === ':=') inBody = true;
  }
  for (const key of found.keys()) if (/^[a-z]$/.test(key)) found.delete(key);
  return found;
}

// Adds the plain text between tokens, and everything's text. Skips blanks.
function fillGaps(line, tokens) {
  const all = [];
  let at = 0;
  for (const token of [...tokens, { start: line.length, end: line.length }]) {
    for (const text of line.slice(at, token.start).match(/\S+/g) ?? []) all.push({ text });
    if (token.end > token.start) all.push({ text: line.slice(token.start, token.end), type: token.type });
    at = token.end;
  }
  return all;
}
