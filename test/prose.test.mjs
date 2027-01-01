import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderProseText, renderInline } from '../public/prose.mjs';

const code = s => `<code class="coq-inline">${s}</code>`;

describe('renderInline', () => {
  const cases = [
    ['keeps underscores in code', 'use [add_0_r] now', `use ${code('add_0_r')} now`],
    ['keeps underscores in plain names', 'see add_0_r here', 'see add_0_r here'],
    ['renders emphasis', 'a _function type_.', 'a <em>function type</em>.'],
    ['renders code inside emphasis', '_the [n] case_', `<em>the ${code('n')} case</em>`],
    ['matches nested brackets', '[[1;2]] and [[]]', `${code('[1;2]')} and ${code('[]')}`],
    ['leaves an unmatched bracket', 'a [ b', 'a [ b'],
    ['escapes HTML', '[a < b] <b>', `${code('a &lt; b')} &lt;b&gt;`],
    ['links only http addresses', '{https://x.org/a} {javascript:x}',
      '<a href="https://x.org/a" target="_blank" rel="noopener">https://x.org/a</a> {javascript:x}'],
    ['unescapes ##', 'F##', 'F#'],
  ];
  for (const [name, input, expected] of cases) it(name, () => assert.equal(renderInline(input), expected));
});

describe('renderProseText', () => {
  it('separates paragraphs', () => {
    assert.equal(renderProseText('One\n    two.\n\n    Three.'), '<p>One\ntwo.</p><p>Three.</p>');
  });

  it('renders lists, wrapped items and the text after them', () => {
    const text = 'Rules:\n\n       - one\n         more\n\n       - two\n\n    After.';
    assert.equal(renderProseText(text), '<p>Rules:</p><ul><li><p>one\nmore</p></li><li><p>two</p></li></ul><p>After.</p>');
  });

  it('renders nested lists', () => {
    const text = 'Books:\n       - a\n            - b\n            - c\n       - d';
    assert.equal(renderProseText(text),
      '<p>Books:</p><ul><li><p>a</p><ul><li><p>b</p></li><li><p>c</p></li></ul></li><li><p>d</p></li></ul>');
  });

  it('keeps the layout of inference rules', () => {
    const text = 'Rules:\n\n         P\n      ------- (R)\n         Q';
    assert.equal(renderProseText(text), '<p>Rules:</p><pre class="prose-pre">   P\n------- (R)\n   Q</pre>');
  });

  it('tells set-in paragraphs from set-in code', () => {
    const paragraph = 'Note:\n\n         then no tactic is applied to the goals\n         between the first and the last.';
    const code = 'Note:\n\n         X := 0;\n         while X do skip end';
    assert.match(renderProseText(paragraph), /<p>then no tactic/);
    assert.match(renderProseText(code), /<pre/);
  });

  it('keeps the brackets of lists in listings', () => {
    assert.match(renderProseText('What does\n\n        Compute (combine [1;2] [3]).'), /<pre class="prose-pre">Compute \(combine \[1;2\] \[3\]\)\.<\/pre>/);
  });

  it('does not treat a wrapped line with extra indent as a listing', () => {
    assert.equal(renderProseText('Suppose [P] (that is,\n      so) holds.\n    Then.'),
      `<p>Suppose ${code('P')} (that is,\nso) holds.\nThen.</p>`);
  });
});
