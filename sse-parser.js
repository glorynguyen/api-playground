// Reusable SSE parser. Does not log request headers or credentials.
// A classic script (not an ES module) so that opening index.html from disk keeps working.
globalThis.consumeSse = async function consumeSse(stream, onEvent, { signal } = {}) {
  if (!stream?.getReader) throw new TypeError('Expected a readable byte stream');
  if (typeof onEvent !== 'function') throw new TypeError('onEvent must be a function');
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let data = [];
  let count = 0;
  let finished = false;
  const dispatch = () => {
    if (!data.length) return;
    const text = data.join('\n');
    data = [];
    if (text === '[DONE]') { finished = true; return; }
    count++;
    onEvent(text);
  };
  const processLine = (line) => {
    if (line === '') { dispatch(); return; }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') data.push(value);
  };
  const drain = (flush = false) => {
    let match;
    while ((match = /\r\n|\r|\n/.exec(buffer))) {
      // Preserve a trailing CR until the next chunk to handle split CRLF.
      if (!flush && match[0] === '\r' && match.index === buffer.length - 1) break;
      const line = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      processLine(line);
      if (finished) return;
    }
    if (flush && buffer) { processLine(buffer); buffer = ''; }
    if (flush) dispatch();
  };
  try {
    while (!finished) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      drain();
    }
    if (!finished) { buffer += decoder.decode(); drain(true); }
    return { count, done: finished };
  } finally {
    if (finished || signal?.aborted) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
};
