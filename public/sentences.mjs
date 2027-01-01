// Splits Rocq source into sentences (commands ending with '.')
// Handles strings, comments, qualified names (e.g., Nat.add)
export function splitSentences(code) {
  const sentences = [];
  let i = 0;
  let start = 0;

  while (i < code.length) {
    const ch = code[i];

    if (ch === '(' && code[i + 1] === '*') {
      const commentStart = i;
      i += 2;
      let depth = 1;
      while (i < code.length && depth > 0) {
        if (code[i] === '(' && code[i + 1] === '*') { depth++; i += 2; }
        else if (code[i] === '*' && code[i + 1] === ')') { depth--; i += 2; }
        else i++;
      }
      // If no sentence text has accumulated before this comment,
      // skip it entirely. Otherwise keep start so the sentence
      // spanning the comment is collected when we hit the next dot.
      if (!code.slice(start, commentStart).trim()) start = i;
      continue;
    }

    if (ch === '"') {
      i++;
      while (i < code.length) {
        if (code[i] === '"' && code[i + 1] === '"') i += 2;
        else if (code[i] === '"') { i++; break; }
        else i++;
      }
      continue;
    }

    if (ch === '.') {
      // A sentence-ending dot is followed by whitespace or EOF
      const next = code[i + 1];
      if (next === undefined || /\s/.test(next)) {
        const sentence = code.slice(start, i + 1).trim();
        if (sentence) sentences.push(sentence);
        start = i + 1;
      }
    }

    i++;
  }

  // Trailing content without a dot (shouldn't happen in valid Rocq, but don't lose it)
  const tail = code.slice(start).trim();
  if (tail) sentences.push(tail);

  // Split Rocq proof-structuring commands (bullets and braces) from
  // the tactics that follow.  The XML protocol's Add processes one
  // vernac at a time, so "- reflexivity." must be two calls: "-" then
  // "reflexivity."; likewise "} { reflexivity." becomes "}", "{",
  // "reflexivity."
  const result = [];
  for (const s of sentences) {
    let cur = s;
    while (cur) {
      const bm = cur.match(/^([-]+|[+]+|[*]+)\s+/);
      if (bm) {
        result.push(bm[1]);
        cur = cur.slice(bm[0].length).trim();
        continue;
      }
      if (cur === '{' || cur === '}') { result.push(cur); break; }
      if (cur.startsWith('{') && /^\{\s/.test(cur)) {
        result.push('{');
        cur = cur.slice(1).trim();
        continue;
      }
      if (cur.startsWith('}')) {
        result.push('}');
        cur = cur.slice(1).trim();
        continue;
      }
      result.push(cur);
      break;
    }
  }
  return result;
}

const DECLARATION = /^(?:#\[[^\]]*\]\s*)*(?:(?:Local|Global|Polymorphic|Program)\s+)*(Theorem|Lemma|Example|Fact|Corollary|Proposition|Remark|Property|Definition|Fixpoint|CoFixpoint|Inductive|CoInductive|Variant|Record|Structure|Class|Instance|Axiom|Axioms|Parameter|Parameters|Conjecture)\s+([\w']+)/;

// { kind, name } when the sentence declares something, otherwise null.
export function parseDeclaration(sentence) {
  const match = sentence.match(DECLARATION);
  return match && { kind: match[1], name: match[2] };
}

export function declaredNames(code) {
  return splitSentences(code).map(s => parseDeclaration(s)?.name).filter(Boolean);
}
