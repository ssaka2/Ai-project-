# Answer Review

A local review inbox for checking whether a candidate AI answer is supported by its source. Open a sample, compare the answer with the excerpt, and record a verdict. Reviewed answers move below the pending queue.

## Run locally

Use Node.js 24 or later. From this folder run:

```sh
npm test
npm start
```

Open http://127.0.0.1:4173. The project uses Node's built-in HTTP server, TypeScript execution and SQLite driver. It requires no package install or API key.

## Follow one review through the stack

The server renders the queue from SQLite. Each verdict form submits a same-origin POST. A conditional database update accepts only the first decision on a pending item. After a successful write, the browser returns to the updated queue. Reloading the page or restarting the server preserves the verdict.

The three seeded answers and source excerpts are fixtures. The app demonstrates human evaluation of answer grounding. It runs on loopback for a single reviewer. Set `REVIEW_DB` to choose a separate database file for a new session.

The integration test starts the real server, rejects a foreign origin, submits competing decisions, and reopens the database to verify persistence.
