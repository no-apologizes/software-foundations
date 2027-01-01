// Splits Rocq source into the sentences that are sent to Rocq one at a time.

const BULLET = /^(?:-+|\++|\*+)/;
const OPEN_BRACE = /^(?:(?:\d+|\[\s*[\w']+\s*\])\s*:\s*)?\{/; // `{`, `2: {`, `[name]: {`

// Returns [{ text, start, end }], where start and end are offsets into `code`.
// Bullets and braces are commands of their own, so `- simpl.` is two sentences.
// Sending them together would make Rocq run the bullet and drop the tactic.
export function splitSentences(code) {
  const sentences = [];
  let i = skipBlank(code, 0);

  while (i < code.length) {
    const end = structuralEnd(code, i) ?? sentenceEnd(code, i);
    sentences.push({ text: code.slice(i, end).trim(), start: i, end });
    i = skipBlank(code, end);
  }
  return sentences;
}

// End of the bullet or brace starting at `i`, or null if there isn't one.
function structuralEnd(code, i) {
  if (code[i] === '}') return i + 1;
  const rest = code.slice(i, i + 80);
  const match = rest.match(BULLET) ?? rest.match(OPEN_BRACE);
  return match && i + match[0].length;
}

// Just past the closing period, or the end of the code if it is missing.
function sentenceEnd(code, i) {
  while (i < code.length) {
    if (code.startsWith('(*', i)) {
      i = commentEnd(code, i);
    } else if (code[i] === '"') {
      i = stringEnd(code, i);
    } else if (code[i] === '.') {
      const dots = code.slice(i).match(/^\.+/)[0].length;
      i += dots;
      // `..` belongs to recursive notations; `.` and `...` end a sentence.
      if (dots !== 2 && (i === code.length || /\s/.test(code[i]))) return i;
    } else {
      i++;
    }
  }
  return i;
}

function skipBlank(code, i) {
  while (i < code.length) {
    if (/\s/.test(code[i])) i++;
    else if (code.startsWith('(*', i)) i = commentEnd(code, i);
    else break;
  }
  return i;
}

function commentEnd(code, i) {
  let depth = 0;
  while (i < code.length) {
    if (code.startsWith('(*', i)) { depth++; i += 2; }
    else if (code.startsWith('*)', i)) { depth--; i += 2; if (depth === 0) return i; }
    else if (code[i] === '"') i = stringEnd(code, i); // Rocq reads strings inside comments too
    else i++;
  }
  return i;
}

// A doubled quote inside a string is an escaped quote.
function stringEnd(code, i) {
  i++;
  while (i < code.length) {
    if (code[i] !== '"') i++;
    else if (code[i + 1] === '"') i += 2;
    else return i + 1;
  }
  return i;
}

function stripComments(code) {
  let out = '';
  let i = 0;
  while (i < code.length) {
    const end = code.startsWith('(*', i) ? commentEnd(code, i) : code[i] === '"' ? stringEnd(code, i) : i + 1;
    out += code.startsWith('(*', i) ? ' ' : code.slice(i, end);
    i = end;
  }
  return out;
}

// The sentence without comments or insignificant spacing, for comparing statements.
export function normalize(sentence) {
  return stripComments(sentence).trim().replace(/\s+/g, ' ').replace(/ ?([^\w' ]) ?/g, '$1');
}

const DECLARATION = /^(?:#\[[^\]]*\]\s*)*(?:(?:Local|Global|Polymorphic|Program)\s+)*(Theorem|Lemma|Example|Fact|Corollary|Proposition|Remark|Property|Definition|Fixpoint|CoFixpoint|Inductive|CoInductive|Variant|Record|Structure|Class|Instance|Axiom|Axioms|Parameter|Parameters|Conjecture)\s+([\w']+)/;

// { kind, name } when the sentence declares something, otherwise null.
export function parseDeclaration(sentence) {
  const match = stripComments(sentence).trim().match(DECLARATION);
  return match && { kind: match[1], name: match[2] };
}

export function declaredNames(code) {
  return splitSentences(code).map(s => parseDeclaration(s.text)?.name).filter(Boolean);
}
