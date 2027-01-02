# All of this was written with AI, this is so I can learn rocq in an easy to see way.

# Software Foundations web IDE

[![Tests](https://github.com/no-apologizes/software-foundations/actions/workflows/test.yml/badge.svg)](https://github.com/no-apologizes/software-foundations/actions/workflows/test.yml)

Read *Logical Foundations*, the first volume of
[Software Foundations](https://softwarefoundations.cis.upenn.edu/), and prove
its exercises on the same page, with a live [Rocq](https://rocq-prover.org)
session behind it. It runs on a home PC and is reachable from any browser.

![The induction chapter with a proof in progress and its two open goals](docs/screenshot.png)

## What it does

- **Steps through proofs.** Run one sentence at a time, or up to the cursor, in
  both the book's code and your own. The goals show beside the text, and an
  endless tactic can be stopped without losing your place.
- **Grades exercises.** Written answers are marked by hand. For the rest, see
  below.
- **Works from the keyboard,** on a phone, and on several devices at once.
- **Keeps every answer.** Each edit is saved on the server, copied to backup
  folders and pushed to a private git repository.

## How it works

```
browser (Monaco) ── WebSocket ── Node server on Windows ── XML ── coqidetop in WSL
```

**Talking to Rocq.** The server speaks the XML protocol of `coqidetop`, the
process behind RocqIDE. The page keeps the list of sentences Rocq has accepted.
When you edit something, it finds the first sentence that changed, takes Rocq
back to just before it, and only runs what comes after.

**Deciding that an exercise is solved.** A file can compile and still prove
nothing: a theorem can be weakened, left `Admitted`, or rest on an axiom. So an
exercise counts as solved only if every theorem from the book is still there
with the same statement, nothing is admitted, and `Print Assumptions` shows that
no proof depends on an unproved part of the exercise. Facts left unproved
elsewhere are allowed, but named.

**Keeping the book intact.** A parser splits each chapter's `.v` file into text,
code and exercises. Every block records its byte range, and a checker confirms
that the blocks join back into the original file, byte for byte. The tests also
run all 21 chapters through Rocq the way the page does.

**Letting only the owner in.** Rocq can run programs, so access matters. The
server listens on the local machine only. Cloudflare Tunnel and Zero Trust stand
in front of it, and the server checks Cloudflare's signature on every request
from outside, so a mistake in the tunnel's settings does not open it up.

There is no framework and no build step. The only dependency is `ws`.

## Running it

It needs Windows, Node 24 or newer, and Rocq 9 in WSL. The WSL distribution and
the path to Rocq are constants at the top of `rocq-bridge.mjs`, and also in
`compile-chapters.mjs` and `setup.mjs`, so change them to match yours.

```
npm install
node setup.mjs      # says what is missing, and compiles the chapters
npm start           # http://localhost:3000
npm test
```

Backups and remote access are optional: see `.env.example`. To start the site
and its tunnel whenever you sign in to Windows:

```
powershell -ExecutionPolicy Bypass -File start-site.ps1 -Install
```

## License

The code is under the [MIT License](LICENSE). The book in `chapters/lf` is by
Benjamin C. Pierce and others, under
[its own license](chapters/lf/LICENSE). Its authors ask readers not to publish
solutions, so there are none here.
