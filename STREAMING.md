# Streaming improvement (incremental)

`sse-parser.mjs` provides a reusable, tested SSE byte-stream parser supporting chunk boundaries, CRLF, multiline data, comments, `[DONE]`, and abort signals. Tests: `node --test tests/*.test.mjs`.

**Integration pending:** `app.js` currently uses its own `readStream()` implementation. This PR introduces the parser and tests without changing the live UI. A follow-up should import `consumeSse` from `app.js` (using a module script in `index.html`), parse JSON events in the callback, and batch updates to the active message using `requestAnimationFrame` instead of rebuilding the whole message list for every token. Test in browsers against a real streaming endpoint before removing the old parser.
