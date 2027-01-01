// Rocq highlighting for the editors (Monaco) and for read-only code and goals.
// Both use the tokenizer in rocq-tokens.mjs, so they always agree.

import { SENTENCE_START, TERM, tokenizeLine } from './rocq-tokens.mjs';

const LANGUAGE = 'coq';

// Token types and their colours in the editor. style.css has the same for the rest.
const COLORS = {
  command: ['bb9af7', 'bold'],
  import: ['7dcfff', 'bold'],
  debug: ['e0af68', 'bold'],
  admit: ['f7768e', 'bold'],
  keyword: ['c0a8ff'],
  tactic: ['73daca'],
  tactical: ['2ac3de', 'italic'],
  sort: ['2ac3de'],
  type: ['2ac3de'],
  function: ['7aa2f7'],
  theorem: ['89b4ff', 'bold'],
  constructor: ['ff9e64', 'italic'],
  variable: ['e6c384'],
  module: ['a9b1d6'],
  wildcard: ['e0af68'],
  number: ['ff9e64'],
  string: ['9ece6a'],
  operator: ['89ddff'],
  punctuation: ['7a83a8'],
  bullet: ['f7768e', 'bold'],
  comment: ['565f89', 'italic'],
  'comment-doc': ['737aa2', 'italic'],
  'bracket-0': ['ffd580'],
  'bracket-1': ['d99bff'],
  'bracket-2': ['6fb7ff'],
};

let knownNames = new Map();
let namesVersion = 0;
let monacoRef = null;

// Sets the declared names to colour, and recolours the open editors if they
// changed. Read-only code is redrawn by whoever drew it; see highlightVersion.
export function setKnownNames(names) {
  const isSame = names.size === knownNames.size && [...names].every(([name, kind]) => knownNames.get(name) === kind);
  if (isSame) return;
  knownNames = names;
  namesVersion++;
  monacoRef?.languages.setTokensProvider(LANGUAGE, createTokensProvider());
}

// Changes whenever highlightRocq could return something else for the same code.
export const highlightVersion = () => namesVersion;

export function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// `code` starts at the beginning of a sentence.
export const highlightRocq = code => highlight(code, SENTENCE_START);

// For a term by itself, such as a goal.
export const highlightTerm = code => highlight(code, TERM);

function highlight(code, state) {
  return code.split('\n').map((line) => {
    const result = tokenizeLine(line, state, knownNames);
    state = result.state;
    let html = '';
    let at = 0;
    for (const { start, end, type } of result.tokens) {
      html += `${escapeHtml(line.slice(at, start))}<span class="rocq-${type}">${escapeHtml(line.slice(start, end))}</span>`;
      at = end;
    }
    return html + escapeHtml(line.slice(at));
  }).join('\n');
}

// --- Monaco ---

class LineState {
  constructor(value) { this.value = value; }
  clone() { return new LineState(this.value); }
  equals(other) {
    return Object.keys(this.value).every(key => this.value[key] === other.value[key]);
  }
}

function createTokensProvider() {
  return {
    getInitialState: () => new LineState(SENTENCE_START),
    tokenize(line, { value }) {
      const { tokens, state } = tokenizeLine(line, value, knownNames);
      // Monaco wants only where each token starts, so plain text needs its own.
      const starts = [];
      let at = 0;
      for (const { start, end, type } of tokens) {
        if (start > at) starts.push({ startIndex: at, scopes: '' });
        starts.push({ startIndex: start, scopes: type });
        at = end;
      }
      if (at < line.length) starts.push({ startIndex: at, scopes: '' });
      return { tokens: starts, endState: new LineState(state) };
    },
  };
}

export function registerRocqLanguage(monaco) {
  monacoRef = monaco;
  monaco.languages.register({ id: LANGUAGE });
  monaco.languages.setTokensProvider(LANGUAGE, createTokensProvider());
  monaco.languages.setLanguageConfiguration(LANGUAGE, {
    comments: { blockComment: ['(*', '*)'] },
    brackets: [['{', '}'], ['[', ']'], ['(', ')']],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"', notIn: ['string', 'comment'] },
    ],
    surroundingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"' },
    ],
    wordPattern: /[\p{L}_][\p{L}\p{N}_']*/u, // n' is one word
  });
}

export function registerTheme(monaco) {
  monaco.editor.defineTheme('sf-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: Object.entries(COLORS).map(([token, [foreground, fontStyle = '']]) => ({ token, foreground, fontStyle })),
    colors: {
      'editor.background': '#252738',
      'editor.foreground': '#c0caf5',
      'editor.lineHighlightBackground': '#2e3148',
      'editor.selectionBackground': '#364a82',
      'editorCursor.foreground': '#c0caf5',
      'editorWhitespace.foreground': '#3b3f5c',
    },
  });
}
