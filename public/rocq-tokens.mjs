// Splits Rocq code into coloured tokens, one line at a time.
//
// It knows what kind of sentence it is in, so the tactic `split` and a function
// called `split` look different, and it is told which names the book and the
// reader have declared, so those are coloured wherever they are used.

const words = text => new Set(text.trim().split(/\s+/));

// Words that can start a command. Everything else at the start of a sentence is a tactic.
const COMMANDS = words(`
  Abbreviation About Abort Add Admit Admitted Arguments Axiom Axioms Bind Canonical Cd Check Class Close
  CoFixpoint CoInductive Coercion Collection Combined Compute Conjecture Conjectures Constraint Context
  Corollary Create Cumulative Declare Defined Definition Delimit Derive Drop End Equations Eval Example
  Existential Existing Export Extract Extraction Fact Fail Final Fixpoint Focus From Function Functional
  Generalizable Global Goal Guarded Hint Hypotheses Hypothesis Identity Implicit Import Include Inductive
  Infix Info Inspect Instance Lemma Let Load Locate Ltac Ltac2 Module Monomorphic Next Notation Number
  Obligation Obligations Opaque Open Optimize Parameter Parameters Polymorphic Primitive Print Private Program
  Proof Property Proposition Pwd Qed Quit Record Recursive Redirect Remark Remove Require Reserved Reset
  Restart Save Scheme Search SearchPattern SearchRewrite Section Separate Set Show Solve String Strategy
  Structure SubClass Succeed Tactic Test Theorem Time Timeout Transparent Typeclasses Undelimit Undo Unfocus
  Unfocused Universe Universes Unset Unshelve Variable Variables Variant`);
// Words that only mean something further into a command, as in `Hint Resolve`.
const COMMAND_PARTS = words(`
  All Assumptions Blacklist Cut Databases Dependencies Dependent Elimination Existentials Extern Graph
  HintDb Immediate Induction Inline Inlined Inversion Language Libraries LoadPath Minimality Mode Morphism
  Nonrecursive Options Parametric Printing Proofs Relation Resolve Rewrite Ring Field Scope Scopes Setoid
  Sort Table Tables Term Type Types Unfold Variables Warnings Constructors Constants OCaml Haskell Scheme
  Module Import Export Notation Instance Instances Class Fixpoint CoFixpoint Definition Proof Theorem Lemma
  Inductive Obligation Obligations Of Tactic Axioms Implicit Hint Visibility Rule Rules Universes`);
const DEBUG_COMMANDS = words('Drop Fail Info Quit Redirect Succeed Time Timeout');
const IMPORT_COMMANDS = words('Export From Global Import Include Local Require');
const ADMITS = words('Abort Admitted admit give_up');

// What the name after a declaring word is. `Module` and `Section` name neither.
export const DECLARES = new Map([
  ...[...words('CoFixpoint Definition Equations Example Fixpoint Function Instance Let Primitive')].map(w => [w, 'function']),
  ...[...words('Corollary Fact Lemma Property Proposition Remark Theorem')].map(w => [w, 'theorem']),
  ...[...words('Class CoInductive Inductive Record Structure Variant')].map(w => [w, 'type']),
  ...[...words('Axiom Axioms Conjecture Conjectures Context Hypotheses Hypothesis Parameter Parameters Variable Variables')].map(w => [w, 'variable']),
  ...[...words('Ltac Ltac2')].map(w => [w, 'tactic']),
  ...[...words('End Module Section')].map(w => [w, 'module']),
]);
const DECLARATION_MODIFIERS = words('Export Import Inline Type mutable rec');

const TERM_WORDS = words(`
  as at cofix else end exists exists2 fix for forall fun if in is let match return struct then using where
  wf measure with`);
const BINDER_WORDS = words('exists exists2 forall fun');
const SORTS = words('Prop SProp Set Type');

const TACTICALS = words(`
  abstract all at by do eqn exactly_once fail first fresh gfail goal idtac into lazymatch ltac
  move multimatch now numgoals once only par progress repeat reverse solve time timeout try tryif type using
  when with`);
const TACTICS = words(`
  absurd apply assert assert_fails assert_succeeds assumption auto autoapply autorewrite autounfold bfs_eauto
  btauto case case_eq casetype cbn cbv change change_no_check classical_left classical_right clear clearbody
  cofix compare compute congr congruence constr_eq constructor context contradict contradiction cut cutrewrite
  cycle debug decide decompose dependent destruct destruct_with_eqn dintuition discriminate discrR done double
  dtauto eapply easy eassert eassumption eauto ecase econstructor edestruct ediscriminate eelim eenough
  eexact eexists einduction einjection einversion eleft elim elimtype enough epose eremember erewrite eright
  eset esimplify_eq esplit etransitivity evar exact exact_no_check exfalso exist exists f_equal field
  field_simplify field_simplify_eq finish_timing firstorder fix fold functional generalize guard
  has_evar hnf induction info_auto info_eauto info_trivial injection instantiate intro intros intuition inversion
  inversion_clear is_evar is_var lapply lazy left lia lra native_cast_no_check native_compute nia nra omega
  over pattern pose positivity profile psatz quote rapply red refine reflexivity remember rename replace
  restart_timer revert revgoals rew rewrite rewrite_db rewrite_strat right ring ring_simplify rtauto setoid_reflexivity
  setoid_replace setoid_rewrite setoid_symmetry setoid_transitivity set shelve shelve_unifiable simpl
  simple simplify_eq solve_constraints specialize split split_Rabs split_Rmult start_timer stepl stepr
  subst substitute suff swap symmetry tauto transitivity transparent_abstract trivial unfold unify unlock
  unshelve vm_cast_no_check vm_compute without_loss wlog zify`);

// The standard library's basics, which no chapter declares.
const LIBRARY = new Map([
  ...[...words(`
    Empty_set False True ascii bool comparison list nat option prod string sum unit and or not iff eq`)].map(w => [w, 'type']),
  ...[...words(`
    Eq Gt I Lt None O S Some conj cons eq_refl ex_intro false inl inr nil or_introl or_intror pair true tt`)].map(w => [w, 'constructor']),
]);

const IDENT = /[\p{L}_][\p{L}\p{M}\p{N}_']*/uy;
const QUALIFIED = /[\p{L}_][\p{L}\p{M}\p{N}_']*(?:\.[\p{L}_][\p{L}\p{M}\p{N}_']*)*/uy;
const NUMBER = /0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?/y;
const SPACE = /\s+/y;
const BULLET = /-+|\++|\*+/y;
const SELECTOR = /(?:all|par|\d+(?:\s*[-,]\s*\d+)*|\[[\w']+\])\s*:(?!=)/y;
const OPERATOR = /[-+*/\\=<>!@#$%^&|~?:,;]+|[^\s\w()[\]{}"'.]/uy;
// `(a b : ` and `{A : `, but not `(a :: l)`.
const BINDER = /[({[]\s*[\p{L}_][\p{L}\p{N}_']*(?:\s+[\p{L}_][\p{L}\p{N}_']*)*\s*:(?![:=])/uy;

const ATTRIBUTE = /#\[[^\]]*\]/y; // #[global]

// State carried from one line to the next. Treat it as immutable.
//   comment   nesting depth, 0 outside comments; isDoc for (** ... *)
//   inString  inside a string, which may itself be inside a comment
//   mode      'start' of a sentence, or inside a 'command', 'tactic' or 'term'
//   expect    kind of the next name, when it is being declared
//   depth     how many brackets are open
//   definesTactic  whether what follows := is a tactic
export const SENTENCE_START = Object.freeze({
  comment: 0, isDoc: false, inString: false, mode: 'start', expect: null, depth: 0, definesTactic: false,
});
// For text that is a term by itself, such as a goal.
export const TERM = Object.freeze({ ...SENTENCE_START, mode: 'term' });

// Returns { tokens, state }, where tokens are [{ start, end, type }] covering
// everything but plain text, and `state` continues on the next line.
// `names` maps declared names to 'function', 'theorem', 'type', 'constructor' or 'tactic'.
export function tokenizeLine(line, startState, names = new Map()) {
  const state = { ...startState };
  const tokens = [];
  let i = 0;

  const emit = (end, type) => {
    if (type && end > i) tokens.push({ start: i, end, type });
    i = end;
  };
  const match = (pattern) => {
    pattern.lastIndex = i;
    return pattern.exec(line)?.[0];
  };

  while (i < line.length) {
    if (state.comment > 0 || state.inString) {
      const type = state.comment > 0 ? (state.isDoc ? 'comment-doc' : 'comment') : 'string';
      emit(quotedEnd(line, i, state), type);
      continue;
    }
    const space = match(SPACE);
    if (space) {
      i += space.length;
      continue;
    }
    if (line.startsWith('(*', i)) {
      state.comment = 1;
      state.isDoc = /^\(\*\*(?![*)])/.test(line.slice(i, i + 4));
      const start = i;
      i += 2;
      const end = quotedEnd(line, i, state);
      i = start;
      emit(end, state.isDoc ? 'comment-doc' : 'comment');
      continue;
    }
    if (line[i] === '"') {
      state.inString = true;
      const start = i;
      i += 1;
      const end = quotedEnd(line, i, state);
      i = start;
      emit(end, 'string');
      continue;
    }

    if (state.mode === 'start') {
      const attribute = match(ATTRIBUTE);
      if (attribute) {
        emit(i + attribute.length, 'import');
        continue;
      }
      const structure = match(SELECTOR) ?? match(BULLET) ?? (/[{}]/.test(line[i]) ? line[i] : null);
      if (structure) {
        emit(i + structure.length, 'bullet');
        continue;
      }
    }
    if (line[i] === '.') {
      const dots = line.slice(i).match(/^\.+/)[0].length;
      const isEnd = dots !== 2 && (i + dots === line.length || /\s/.test(line[i + dots]));
      emit(i + dots, 'punctuation');
      if (isEnd) Object.assign(state, SENTENCE_START);
      continue;
    }

    const number = match(NUMBER);
    if (number) {
      emit(i + number.length, 'number');
      continue;
    }
    if (match(IDENT)) {
      readName();
      continue;
    }
    if ('([{'.includes(line[i])) {
      const binder = state.mode !== 'tactic' || /[({]/.test(line[i]) ? match(BINDER) : null;
      emit(i + 1, `bracket-${state.depth % 3}`);
      state.depth++;
      // A bracket inside `forall x (y : nat)` starts a binder of its own.
      state.expect = binder ? 'variable' : null;
      continue;
    }
    if (')]}'.includes(line[i])) {
      state.depth = Math.max(0, state.depth - 1);
      state.expect = null;
      emit(i + 1, `bracket-${state.depth % 3}`);
      continue;
    }
    const operator = match(OPERATOR) ?? line[i];
    if (/[∀∃λ]/u.test(operator)) {
      state.expect = 'variable';
      emit(i + operator.length, 'keyword');
      continue;
    }
    if (/^(?::|:=|,|=>)$/.test(operator)) state.expect = null;
    if (operator === ':=' && state.mode === 'command') state.mode = state.definesTactic ? 'tactic' : 'term';
    emit(i + operator.length, 'operator');
  }
  return { tokens, state };

  // Reads the identifier at `i` and works out what it is.
  function readName() {
    const qualified = match(QUALIFIED);
    const word = match(IDENT);
    const atStart = state.mode === 'start';
    if (atStart) state.mode = COMMANDS.has(word) || IMPORT_COMMANDS.has(word) ? 'command' : 'tactic';

    if (word === '_') return emit(i + 1, 'wildcard');
    if (ADMITS.has(word) && (atStart || state.mode === 'tactic')) return emit(i + word.length, 'admit');

    if (state.mode === 'command') {
      const isCommand = atStart || !state.expect || DECLARATION_MODIFIERS.has(word);
      if (isCommand && (COMMANDS.has(word) || COMMAND_PARTS.has(word) || IMPORT_COMMANDS.has(word) || DECLARATION_MODIFIERS.has(word))) {
        if (!DECLARATION_MODIFIERS.has(word)) state.expect = DECLARES.get(word) ?? null;
        if (word === 'Tactic') state.definesTactic = true;
        // `Fail` and `Time` go in front of a whole sentence, which may be a tactic.
        if (DEBUG_COMMANDS.has(word)) state.mode = 'start';
        const type = DEBUG_COMMANDS.has(word) ? 'debug' : IMPORT_COMMANDS.has(word) ? 'import' : 'command';
        return emit(i + word.length, type);
      }
    }

    if (state.expect && !TERM_WORDS.has(word)) {
      const type = state.expect;
      // `forall x y` and `Variables A B` go on; other declarations have one name.
      if (type !== 'variable') {
        state.expect = null;
        if (type === 'tactic') state.mode = 'tactic';
        else if (state.mode === 'command' && type !== 'module') state.mode = 'term';
      }
      return emit(i + word.length, type);
    }

    if (state.mode === 'tactic') {
      if (TACTICALS.has(word)) return emit(i + word.length, 'tactical');
      if (TACTICS.has(word)) return emit(i + word.length, 'tactic');
      if (names.get(word) === 'tactic' || (atStart && qualified === word)) return emit(i + word.length, 'tactic');
    }
    if (SORTS.has(word)) return emit(i + word.length, 'sort');
    if (TERM_WORDS.has(word)) {
      state.expect = BINDER_WORDS.has(word) ? 'variable' : null;
      return emit(i + word.length, 'keyword');
    }

    // In `Nat.add`, only the last part is the name itself.
    const last = qualified.split('.').at(-1);
    if (last !== qualified) emit(i + qualified.length - last.length, 'module');
    const kind = names.get(last) ?? LIBRARY.get(last);
    emit(i + last.length, kind === 'tactic' ? null : kind);
  }
}

// End of the comment or string that `state` says we are in, or of the line.
// Rocq reads strings inside comments too, and a doubled quote is an escape.
function quotedEnd(line, i, state) {
  while (i < line.length) {
    if (state.inString) {
      if (line[i] !== '"') i++;
      else if (line[i + 1] === '"') i += 2;
      else {
        state.inString = false;
        i++;
        if (state.comment === 0) return i;
      }
    } else if (line.startsWith('(*', i)) {
      state.comment++;
      i += 2;
    } else if (line.startsWith('*)', i)) {
      state.comment--;
      i += 2;
      if (state.comment === 0) return i;
    } else {
      if (line[i] === '"') state.inString = true;
      i++;
    }
  }
  return i;
}
