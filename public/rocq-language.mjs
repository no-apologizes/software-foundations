// Rocq syntax highlighting: the Monaco language and theme, plus a static
// highlighter for read-only code and goals.

export function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function highlightRocq(src) {
  const VERNACULAR = new Set([
    'Definition', 'Fixpoint', 'Inductive', 'Record', 'Structure',
    'Lemma', 'Theorem', 'Corollary', 'Proposition', 'Fact',
    'Example', 'Remark', 'Hypothesis', 'Variable', 'Axiom',
    'Proof', 'Qed', 'Defined', 'Admitted', 'Abort',
    'Require', 'Import', 'Export', 'From', 'Module', 'Section', 'End',
    'Notation', 'Compute', 'Check', 'Print', 'Search', 'Eval',
    'Variant',
  ]);
  const KW = new Set([
    'Type', 'Prop', 'Set', 'forall', 'exists', 'fun', 'match',
    'with', 'end', 'if', 'then', 'else', 'let', 'in', 'return',
    'as', 'where',
  ]);
  const TACTIC = new Set([
    'intros', 'intro', 'apply', 'exact', 'rewrite', 'simpl',
    'unfold', 'destruct', 'induction', 'case', 'reflexivity',
    'symmetry', 'transitivity', 'assumption', 'contradiction',
    'discriminate', 'injection', 'inversion', 'subst', 'clear',
    'rename', 'assert', 'pose', 'set', 'remember', 'generalize',
    'specialize', 'revert', 'split', 'left', 'right', 'constructor',
    'econstructor', 'exists', 'auto', 'eauto', 'tauto', 'omega',
    'lia', 'ring', 'field', 'trivial', 'congruence', 'f_equal',
    'replace', 'change', 'pattern', 'cbv', 'cbn', 'lazy',
    'repeat', 'try', 'first', 'solve', 'now',
  ]);

  let out = '';
  let i = 0;
  while (i < src.length) {
    // Nested comments: (* ... *)
    if (src[i] === '(' && src[i + 1] === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < src.length && depth > 0) {
        if (src[j] === '(' && src[j + 1] === '*') { depth++; j += 2; }
        else if (src[j] === '*' && src[j + 1] === ')') { depth--; j += 2; }
        else j++;
      }
      out += `<span class="rocq-comment">${escapeHtml(src.slice(i, j))}</span>`;
      i = j;
      continue;
    }
    // Strings
    if (src[i] === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j++;
      j++; // closing quote
      out += `<span class="rocq-string">${escapeHtml(src.slice(i, j))}</span>`;
      i = j;
      continue;
    }
    // Numbers
    if (/[0-9]/.test(src[i]) && (i === 0 || /[\s(,;:=|]/.test(src[i - 1]))) {
      let j = i;
      while (j < src.length && /[0-9]/.test(src[j])) j++;
      out += `<span class="rocq-number">${src.slice(i, j)}</span>`;
      i = j;
      continue;
    }
    // Identifiers / keywords
    if (/[a-zA-Z_]/.test(src[i])) {
      let j = i;
      while (j < src.length && /[a-zA-Z0-9_']/.test(src[j])) j++;
      const word = src.slice(i, j);
      if (word === 'true' || word === 'false') {
        out += `<span class="rocq-builtin">${word}</span>`;
      } else if (VERNACULAR.has(word)) {
        out += `<span class="rocq-vernacular">${word}</span>`;
      } else if (KW.has(word)) {
        out += `<span class="rocq-keyword">${word}</span>`;
      } else if (TACTIC.has(word)) {
        out += `<span class="rocq-tactic">${word}</span>`;
      } else {
        out += escapeHtml(word);
      }
      i = j;
      continue;
    }
    // Operators
    if (':=><->+*|&!'.includes(src[i])) {
      let j = i;
      while (j < src.length && ':=><->+*|&!'.includes(src[j])) j++;
      out += `<span class="rocq-operator">${escapeHtml(src.slice(i, j))}</span>`;
      i = j;
      continue;
    }
    out += escapeHtml(src[i]);
    i++;
  }
  return out;
}

export function registerRocqLanguage(monaco) {
  monaco.languages.register({ id: 'coq' });

  monaco.languages.setMonarchTokensProvider('coq', {
    vernacular: [
      'Admitted', 'Arguments', 'Check', 'Compute', 'CoFixpoint',
      'Definition', 'End', 'Eval', 'Example', 'Fixpoint',
      'From', 'Function', 'Hypothesis', 'Implicit',
      'Import', 'Inductive', 'Lemma', 'Locate',
      'Module', 'Notation', 'Open', 'Parameter',
      'Print', 'Proof', 'Qed', 'Record', 'Require',
      'Scope', 'Search', 'Section', 'Set',
      'Show', 'Theorem', 'Unset', 'Variable',
    ],
    keywords: [
      'as', 'else', 'end', 'forall', 'fun', 'if', 'in',
      'let', 'match', 'return', 'then', 'with',
      'Prop', 'Type', 'Set', 'Fun', 'Let',
    ],
    tactics: [
      'apply', 'assert', 'assumption', 'auto', 'case',
      'clear', 'compute', 'constructor', 'destruct', 'discriminate',
      'eauto', 'elim', 'exact', 'exists', 'f_equal',
      'generalize', 'induction', 'injection', 'intro', 'intros',
      'inversion', 'left', 'lia', 'omega', 'reflexivity', 'remember',
      'replace', 'rewrite', 'right', 'ring', 'simpl',
      'specialize', 'split', 'subst', 'symmetry', 'tauto',
      'transitivity', 'trivial', 'try', 'unfold',
    ],
    builtins: ['true', 'false', 'nat', 'bool', 'list', 'option', 'unit', 'tt'],
    tokenizer: {
      root: [
        [/\(\*\*/, 'comment.doc', '@coqdoc'],
        [/\(\*/, 'comment', '@comment'],
        [/"/, 'string', '@string'],
        [/[a-zA-Z_]\w*/, {
          cases: {
            '@builtins': 'keyword.builtin',
            '@vernacular': 'keyword.vernacular',
            '@keywords': 'keyword',
            '@tactics': 'keyword.tactic',
            '@default': 'identifier',
          }
        }],
        [/[{}()|;:.,]/, 'delimiter'],
        [/=>|:=|->|<-|<>|\|\||&&/, 'operator'],
        [/[+\-*/=<>!@#$%^&|~?]+/, 'operator'],
        [/\d+/, 'number'],
      ],
      comment: [
        [/\(\*/, 'comment', '@push'],
        [/\*\)/, 'comment', '@pop'],
        [/./, 'comment'],
      ],
      coqdoc: [
        [/\(\*/, 'comment.doc', '@push'],
        [/\*\)/, 'comment.doc', '@pop'],
        [/./, 'comment.doc'],
      ],
      string: [
        [/""/, 'string.escape'],
        [/"/, 'string', '@pop'],
        [/./, 'string'],
      ],
    },
  });
}

export function registerTheme(monaco) {
  monaco.editor.defineTheme('sf-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'keyword.vernacular', foreground: 'bb9af7', fontStyle: 'bold' },
      { token: 'keyword', foreground: 'c0a8ff' },
      { token: 'keyword.tactic', foreground: '73daca' },
      { token: 'keyword.builtin', foreground: 'ff9e64', fontStyle: 'italic' },
      { token: 'comment', foreground: '565f89', fontStyle: 'italic' },
      { token: 'comment.doc', foreground: '737aa2', fontStyle: 'italic' },
      { token: 'string', foreground: '9ece6a' },
      { token: 'number', foreground: 'ff9e64' },
      { token: 'identifier', foreground: 'c0caf5' },
      { token: 'operator', foreground: '89ddff' },
      { token: 'delimiter', foreground: '636c8a' },
    ],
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
