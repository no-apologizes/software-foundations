# Software Foundations web IDE

A website for working through *Logical Foundations*: the book's text, editable
exercises, and a live Rocq session. It runs on the owner's Windows PC and is
reached from elsewhere through a Cloudflare Tunnel with Zero Trust in front.

## Commands

```
node setup.mjs             check the prerequisites, parse and compile the book
npm start                  serve http://localhost:3000, with settings from .env
npm test                   all tests; needs WSL, about 15 seconds
node --test test/X.test.mjs
powershell -File start-site.ps1 -Install    start the site and tunnel at sign-in

node parse-chapters.mjs sf-source/lf chapters       rebuild chapters/ from the book
node verify-content.mjs sf-source/lf chapters/lf   prove that nothing was lost
```

To try a change without touching real answers, start a second server with
`SF_PORT` and `SF_ANSWERS_DIR` set to something else. `public/` is served from
disk, so a reload shows changes there; other files need a restart.

## How it fits together

Node 24+ on Windows, plain JavaScript modules, no build step. `ws` is the only
dependency; the browser loads Monaco from a CDN. Rocq 9.2 runs in WSL.

- `server.mjs` starts everything. `access.mjs` decides who gets in, `api.mjs`
  handles `/api/`, `ws-handler.mjs` carries the Rocq session.
- `rocq-bridge.mjs` talks XML to `coqidetop` and interrupts it.
- `answer-files.mjs` stores answers, one JSON file per chapter.
  `answer-backups.mjs` copies them to other folders, and `answer-repo.mjs`
  pushes a folder that is a git repository.
- `parse-chapters.mjs` splits the book's `.v` files into `chapters/lf/*.json`.
- `public/editor.mjs` ties the page together. Logic that needs no page is in
  modules of its own, which the tests import directly:
  - `chapter-doc.mjs`: the chapter as exercises and as a list of sentences
  - `prover.mjs`: which sentences Rocq has run, and how to get to another one
  - `verdict.mjs`: whether an exercise is solved
  - `rocq-tokens.mjs`, `rocq-names.mjs`: highlighting
  - `shortcuts.mjs`: every key; the buttons and the help window read it

## Rules that must keep holding

- **Access:** the server listens on 127.0.0.1 only. Requests from the tunnel
  need a login signed by Cloudflare, and changes need a matching `Origin`. If
  something is not configured, refuse.
- **Answers are never lost.** They live on the server and never in the browser.
  Writes are atomic. A file that cannot be read stops the save instead of being
  replaced. Backups never force-push.
- **"Completed" means proved.** Running without errors is not enough: the
  book's statements must be unchanged and `Print Assumptions` must be clean.
- **The book is not altered.** `chapters/` is generated, so change the parser
  and rebuild instead of editing it.
- **This repository is public.** Answers, `.env` and logs stay out of it. The
  book's authors also ask readers not to publish solutions.

## Gotchas

- GitHub runs the tests without Rocq. Give a test that starts it the options in
  `test/needs-rocq.mjs`.
- `public/narrow.css` and `NARROW` in `public/layout.mjs` must agree on the width.
- The paths of Rocq and the WSL distribution are constants in
  `rocq-bridge.mjs`, `compile-chapters.mjs` and `setup.mjs`.
- Some exercises have nothing for Rocq to check ("written" ones). The reader
  marks those done, and editing keeps the mark.
- Git converts line endings on Windows. In WSL, commit with
  `git -c core.autocrlf=true`, or every file looks changed.
- Names of exercises repeat across chapters, but not within one.

## Style

- Two-space indent, single quotes, semicolons, one concern per file. Propose a
  split when a file nears 800 lines.
- Comments say why, not what. Ask before adding a dependency.
- Conventional Commits, one logical change each, summary under 72 characters.
  Never force-push `main`, and create no tags unless asked.
