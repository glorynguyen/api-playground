# Streaming

`app.js` reads streaming replies with `consumeSse()` from `sse-parser.js`, which handles chunk boundaries, CRLF, multiline data, comments, `[DONE]`, and abort signals. As the SSE format requires, events are separated by blank lines.

While a reply streams, only its message bubble is updated, once per animation frame.

Tests: `node --test tests/*.test.mjs`.
