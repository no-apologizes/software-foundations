// Decides whether an exercise is solved. Running without errors is not enough:
// the original theorems must still be there, unchanged and fully proved.

import { splitSentences, parseDeclaration, normalize } from './sentences.mjs';

const STATEMENTS = new Set(['Theorem', 'Lemma', 'Example', 'Fact', 'Corollary', 'Proposition', 'Remark', 'Property']);
const COMPUTATIONS = new Set(['Definition', 'Fixpoint', 'CoFixpoint', 'Instance']);
const ASSUMPTIONS = new Set(['Axiom', 'Axioms', 'Parameter', 'Parameters', 'Conjecture']);

// Compares the exercise as written in the book with the current answer.
// Both arguments are lists of code box contents. Returns one of:
//   { status: 'manual' }               nothing in it for Rocq to check
//   { status: 'incomplete', reason }
//   { status: 'check', prove, own }    `prove` must not depend on anything in `own`
export function inspectAnswer(originals, current) {
  const before = declarations(originals);
  const now = declarations(current);

  if (!before.some(d => d.admitted)) return { status: 'manual' };

  const byName = new Map(now.map(d => [d.name, d]));
  for (const original of before) {
    if (original.name.includes('manual_grade_for_')) continue;
    const match = byName.get(original.name);
    if (!match) return incomplete(`${original.name} is missing`);
    if (STATEMENTS.has(original.kind) && statement(match) !== statement(original)) {
      return incomplete(`${original.name} no longer matches the book's statement`);
    }
  }

  const admitted = now.filter(d => d.admitted).map(d => d.name);
  if (admitted.length > 0) return incomplete(`still Admitted: ${admitted.join(', ')}`);

  const given = new Set(before.filter(d => ASSUMPTIONS.has(d.kind)).map(d => d.name));
  return {
    status: 'check',
    prove: now.filter(d => STATEMENTS.has(d.kind) || COMPUTATIONS.has(d.kind)).map(d => d.name),
    own: now.map(d => d.name).filter(name => !given.has(name)),
  };
}

const incomplete = reason => ({ status: 'incomplete', reason });

// Lemma and Theorem mean the same thing, so only what follows the keyword counts.
const statement = d => d.text.slice(d.text.indexOf(d.name.split('.').at(-1)));

// Names are qualified by the modules opened and closed inside the exercise,
// which is how they are written once the exercise has run.
function declarations(boxes) {
  const found = [];
  const scopes = [];
  for (const { text } of boxes.flatMap(splitSentences)) {
    const sentence = normalize(text);
    const scope = sentence.match(/^(Module|Section)(?: Type| Import| Export)? ([\w']+)/);
    if (scope && !sentence.includes(':=')) {
      scopes.push({ name: scope[2], isModule: scope[1] === 'Module', first: found.length });
    } else if (/^End [\w']+\.$/.test(sentence)) {
      const closed = scopes.pop();
      if (closed?.isModule) {
        for (const d of found.slice(closed.first)) d.name = `${closed.name}.${d.name}`;
      }
    } else if (sentence === 'Admitted.') {
      if (found.length > 0) found.at(-1).admitted = true;
    } else {
      const declaration = parseDeclaration(sentence);
      if (declaration) found.push({ ...declaration, text: sentence, admitted: false });
    }
  }
  return found;
}

// Call once Rocq has run to the end of the exercise. `query(text)` resolves
// with Rocq's output. Returns { solved, summary, detail?, manual? }.
export async function judgeAnswer({ name, originals, current, query }) {
  const inspection = inspectAnswer(originals, current);
  if (inspection.status === 'manual') {
    return { solved: false, manual: true, summary: 'runs without errors. Mark it done yourself when you are happy with it' };
  }
  if (inspection.status === 'incomplete') {
    return { solved: false, summary: 'incomplete', detail: `${name} is incomplete: ${inspection.reason}` };
  }

  const dependsOn = new Set();
  for (const declared of inspection.prove) {
    const output = await query(`Print Assumptions ${declared}.`);
    const assumptions = readAssumptions(output, inspection.own);
    if (!assumptions.proved) {
      return { solved: false, summary: 'incomplete', detail: `${declared} is not fully proved:\n${output}` };
    }
    for (const fact of assumptions.dependsOn) dependsOn.add(fact);
  }
  const verified = { solved: true, summary: 'all proofs verified!' };
  if (dependsOn.size === 0) return verified;
  const facts = [...dependsOn].join('\n');
  return { ...verified, detail: `${name}: all proofs verified!\n\nThey use these facts, which are unproved elsewhere:\n${facts}` };
}

// Reads the output of `Print Assumptions`. Returns { proved, dependsOn }:
// `dependsOn` lists unproved facts from outside the exercise, which are allowed.
export function readAssumptions(output, own) {
  if (output.includes('Closed under the global context')) return { proved: true, dependsOn: [] };
  const names = [...output.matchAll(/^([\w'.]+)(?=\s*(?::|$))/gm)].map(m => m[1]).filter(n => n !== 'Axioms');
  const unsafe = /is assumed to be/.test(output);
  return {
    proved: names.length > 0 && !unsafe && !names.some(n => own.includes(n)),
    dependsOn: names,
  };
}
