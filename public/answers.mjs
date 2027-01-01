// The answers of the open chapter. They live on the server, never in the browser.

const RETRY_MS = 3000;
// Browsers refuse keepalive requests above 64 kB in total.
const MAX_KEEPALIVE_CHARS = 16_000;

// `saved` is what the server holds: { answers, completed }.
// `queue(chapter, change)` sends one change to it.
export function createAnswerStore(chapter, saved, queue) {
  const { answers, completed } = saved;

  // Changes that are already saved: loaded again, or made on another device.
  function apply({ exercise, part, text, completed: isDone }) {
    if (text !== undefined) (answers[exercise] ??= {})[part] = text;
    else if (isDone) completed[exercise] = true;
    else delete completed[exercise];
  }

  return {
    chapter,
    apply,
    load: (exercise, part) => answers[exercise]?.[part] ?? null,
    isCompleted: exercise => completed[exercise] === true,
    save(change) {
      apply(change);
      queue(chapter, change);
    },
  };
}

// Sends changes one at a time, in order, and keeps trying until each is saved.
// While a change waits, a newer one to the same box replaces it.
//   send(chapter, change)  resolves with the server's reply, or false if it was not saved
//   onState(state, reply)  'saving', 'saved' (with the last reply) or 'failed'
export function createSaveQueue({ send, onState, retryMs = RETRY_MS }) {
  const waiting = new Map(); // key → [chapter, change]
  let sending = null; // { key, entry } on its way to the server

  const keyOf = (chapter, { exercise, part }) => `${chapter}:${exercise}:${part ?? 'completed'}`;

  async function drain() {
    let reply;
    while (waiting.size > 0) {
      const [key, entry] = waiting.entries().next().value;
      waiting.delete(key);
      sending = { key, entry };
      reply = await send(...entry).catch(() => false);
      sending = null;
      if (reply) continue;

      if (!waiting.has(key)) waiting.set(key, entry);
      onState('failed');
      await new Promise(resolve => setTimeout(resolve, retryMs));
    }
    onState('saved', reply);
  }

  return {
    add(chapter, change) {
      const isIdle = waiting.size === 0 && !sending;
      waiting.set(keyOf(chapter, change), [chapter, change]);
      if (!isIdle) return;
      onState('saving');
      drain();
    },
    // Changes to a chapter that have not reached the server yet, oldest first.
    unsaved(chapter) {
      const entries = [...(sending ? [sending.entry] : []), ...waiting.values()];
      return entries.filter(entry => entry[0] === chapter).map(entry => entry[1]);
    },
    isUnsaved(chapter, change) {
      const key = keyOf(chapter, change);
      return waiting.has(key) || sending?.key === key;
    },
    get isEmpty() { return waiting.size === 0 && !sending; },
    // For when the page is closing and there is no time to wait for replies.
    flush() {
      for (const entry of waiting.values()) send(...entry).catch(() => {});
    },
  };
}

// --- Server requests ---

export async function fetchAnswers(chapter) {
  const response = await fetch(`/api/answers/${chapter}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Could not load your answers (${response.status})`);
  return response.json();
}

export const sendChange = (chapter, change) => send('PUT', `/api/answers/${chapter}`, change);

// Older versions kept answers in the browser. Hand them over, then erase them.
export async function moveBrowserAnswers(storage) {
  const keys = Object.keys(storage).filter(key => key.startsWith('sf:'));
  if (keys.length === 0) return;
  const entries = Object.fromEntries(keys.map(key => [key, storage.getItem(key)]));
  if (!await send('POST', '/api/import', entries)) throw new Error('Could not move your answers out of the browser');
  for (const key of keys) storage.removeItem(key);
}

// Resolves with the reply, or false if the server refused.
async function send(method, url, body) {
  const json = JSON.stringify(body);
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: json,
    keepalive: json.length < MAX_KEEPALIVE_CHARS, // finishes even if the page closes
    redirect: 'manual', // an expired Cloudflare login redirects
  });
  return response.ok && response.json();
}
