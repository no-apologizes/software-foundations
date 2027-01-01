// Keeps Rocq in step with the chapter text.
//
// It remembers which sentences Rocq has accepted. Before every move it compares
// them with the current text and rewinds to the first difference, so editing a
// sentence that already ran is never silently ignored.

// Small enough for regular progress, large enough to avoid a round trip per
// sentence when used through the tunnel.
const BATCH_SIZE = 40;

export class SentenceError extends Error {
  constructor(message, index, goals) {
    super(message);
    this.index = index; // which sentence failed
    this.goals = goals;
  }
}

// `request(type, payload)` sends one message to the server and resolves with its reply.
export function createProver(request) {
  let executed = []; // sentence texts; kept when Rocq stops, so the position survives
  let running = false; // whether the Rocq process still has them

  function position(texts) {
    let i = 0;
    while (i < executed.length && executed[i] === texts[i]) i++;
    return i;
  }

  // Run or rewind until exactly `target` sentences are in effect. Resolves with
  // null if cancelled, and with `stopped: true` if the user stopped it earlier.
  async function moveTo(texts, target, { onProgress, isCancelled, isStopped } = {}) {
    try {
      if (!running) {
        await request('init');
        running = true;
        executed = [];
      }

      const keep = Math.min(position(texts), target);
      let result = null;
      if (keep < executed.length || keep === target) {
        result = await request('rewind', { count: keep });
        executed.length = keep;
      }

      while (executed.length < target) {
        if (isCancelled?.()) return null;
        if (isStopped?.()) {
          result ??= await request('rewind', { count: executed.length });
          return { goals: result.goals, messages: [], stopped: true };
        }
        const batch = texts.slice(executed.length, Math.min(executed.length + BATCH_SIZE, target));
        result = await request('run', { sentences: batch });
        executed.push(...batch.slice(0, result.accepted));
        if (result.stopped && executed.length < target) return { goals: result.goals, messages: result.messages, stopped: true };
        if (result.error) throw new SentenceError(result.error, executed.length, result.goals);
        onProgress?.(executed.length, target);
      }
      return { goals: result.goals, messages: result.messages };
    } catch (err) {
      // Anything but a rejected sentence leaves Rocq in an unknown state.
      if (!(err instanceof SentenceError)) running = false;
      throw err;
    }
  }

  return {
    position,
    moveTo,
    stopped() { running = false; },
  };
}
