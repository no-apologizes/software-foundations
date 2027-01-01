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
