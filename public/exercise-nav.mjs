// Finds exercises by where they are on the page, and where to start typing.
// `boxes` are the exercises in order: { name, top, bottom } in pixels from the
// top of a view that is `height` tall. `current` is the one last used.

const isVisible = ({ top, bottom }, height) => bottom > 0 && top < height;

// The one last used, if it is still in view; otherwise the one nearest the middle.
export function exerciseInView(boxes, current, height) {
  const used = boxes.find(box => box.name === current);
  if (used && isVisible(used, height)) return used.name;

  const middle = height / 2;
  const distance = ({ top, bottom }) => Math.max(top - middle, middle - bottom, 0);
  return [...boxes].sort((a, b) => distance(a) - distance(b))[0]?.name;
}

// The next (`step` 1) or previous (-1) exercise, or undefined at either end.
export function neighbour(boxes, current, step, height) {
  const index = boxes.findIndex(box => box.name === current && isVisible(box, height));
  if (index >= 0) return boxes[index + step]?.name;
  // The reader scrolled away, so go on from where they are now.
  if (step > 0) return boxes.find(box => box.top > 0)?.name;
  return boxes.findLast(box => box.top <= 0)?.name;
}

const PLACEHOLDER = /\(\* (?:FILL IN HERE|REPLACE THIS LINE)/;

// Where to put the cursor, given the text of each code box: the first
// unfinished part, or else the start.
export function startingPoint(texts) {
  const part = Math.max(texts.findIndex(text => PLACEHOLDER.test(text)), 0);
  return { part, offset: Math.max(texts[part].search(PLACEHOLDER), 0) };
}
