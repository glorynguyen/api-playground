// Minimal Markdown renderer for chat replies.
// The parser is DOM-free and unit-tested; the renderer builds DOM nodes with
// textContent only (never innerHTML), so model output can never inject markup.
// A classic script (not an ES module) so that opening index.html from disk keeps working.
(() => {
  "use strict";

  // "*" only opens or closes emphasis at a word edge, so "2*3*4" stays as typed.
  const INLINE = /`([^`]+)`|(?<![\p{L}\p{M}\p{N}*])\*\*(?!\s)([^*]+)(?<!\s)\*\*|(?<![\p{L}\p{M}\p{N}*])\*(?![\s*])([^*]*?)(?<![\s*])\*(?![\p{L}\p{M}\p{N}*])|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gu;

  // Splits a line into {t, v, href?} segments; only http(s) links become links.
  function inline(text) {
    const parts = [];
    let last = 0;
    for (const match of text.matchAll(INLINE)) {
      if (match.index > last) parts.push({ t: "text", v: text.slice(last, match.index) });
      if (match[1] !== undefined) parts.push({ t: "code", v: match[1] });
      else if (match[2] !== undefined) parts.push({ t: "strong", v: match[2] });
      else if (match[3] !== undefined) parts.push({ t: "em", v: match[3] });
      else parts.push({ t: "link", v: match[4], href: match[5] });
      last = match.index + match[0].length;
    }
    if (last < text.length) parts.push({ t: "text", v: text.slice(last) });
    return parts;
  }

  // Tolerant of half-streamed input: an unclosed ``` fence becomes a code
  // block that ends at the last line received so far.
  function parseMarkdown(text) {
    const blocks = [];
    let paragraph = [];
    let quote = [];
    let list = null;
    let code = null;
    const flushParagraph = () => { if (paragraph.length) { blocks.push({ type: "para", inl: inline(paragraph.join("\n")) }); paragraph = []; } };
    const flushQuote = () => { if (quote.length) { blocks.push({ type: "quote", inl: inline(quote.join("\n")) }); quote = []; } };
    const flushList = () => { if (list) { blocks.push(list); list = null; } };
    const flushAll = () => { flushParagraph(); flushQuote(); flushList(); };
    for (const line of String(text ?? "").split("\n")) {
      if (code) {
        if (/^```/.test(line.trim())) { code.text = code.lines.join("\n"); blocks.push(code); code = null; }
        else code.lines.push(line);
        continue;
      }
      const fence = line.match(/^```+\s*([\w+#.-]*)\s*$/);
      if (fence) { flushAll(); code = { type: "code", lang: fence[1], lines: [] }; continue; }
      const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
      if (heading) { flushAll(); blocks.push({ type: "heading", level: heading[1].length, inl: inline(heading[2]) }); continue; }
      if (/^\s*(?:-{3,}|\*{3,})\s*$/.test(line)) { flushAll(); blocks.push({ type: "hr" }); continue; }
      const quoted = line.match(/^\s*>\s?(.*)$/);
      if (quoted) { flushParagraph(); flushList(); quote.push(quoted[1].trim()); continue; }
      const item = line.match(/^\s*(?:([-*+])|(\d{1,3})[.)])\s+(.+)$/);
      if (item) {
        flushParagraph(); flushQuote();
        const ordered = item[2] !== undefined;
        if (!list || list.ordered !== ordered) {
          flushList();
          list = { type: "list", ordered, items: [] };
          if (ordered && item[2] !== "1") list.start = Number(item[2]);
        }
        list.items.push(inline(item[3].trim()));
        continue;
      }
      if (!line.trim()) { flushAll(); continue; }
      flushQuote(); flushList();
      paragraph.push(line.trimEnd()); // Keep line breaks and indentation.
    }
    if (code) { code.text = code.lines.join("\n"); blocks.push(code); }
    flushAll();
    return blocks;
  }

  function appendInline(parent, parts) {
    for (const part of parts) {
      let node;
      if (part.t === "code") { node = document.createElement("code"); node.textContent = part.v; }
      else if (part.t === "strong") { node = document.createElement("strong"); node.textContent = part.v; }
      else if (part.t === "em") { node = document.createElement("em"); node.textContent = part.v; }
      else if (part.t === "link") {
        node = document.createElement("a");
        node.href = part.href;
        node.textContent = part.v;
        node.target = "_blank";
        node.rel = "noopener noreferrer";
      } else node = document.createTextNode(part.v);
      parent.append(node);
    }
  }

  function renderMarkdown(container, text) {
    container.replaceChildren();
    for (const block of parseMarkdown(text)) {
      if (block.type === "code") {
        const card = document.createElement("div");
        card.className = "md-code";
        const header = document.createElement("div");
        header.className = "md-code-header";
        const label = document.createElement("span");
        label.textContent = block.lang || "code";
        const copy = document.createElement("button");
        copy.type = "button";
        copy.className = "copy-button code-copy";
        copy.textContent = "Sao chép";
        const pre = document.createElement("pre");
        pre.textContent = block.text;
        header.append(label, copy);
        card.append(header, pre);
        container.append(card);
        continue;
      }
      let node;
      if (block.type === "heading") { node = document.createElement(`h${block.level}`); appendInline(node, block.inl); }
      else if (block.type === "list") {
        node = document.createElement(block.ordered ? "ol" : "ul");
        if (block.start !== undefined) node.start = block.start;
        for (const item of block.items) {
          const li = document.createElement("li");
          appendInline(li, item);
          node.append(li);
        }
      } else if (block.type === "quote") { node = document.createElement("blockquote"); appendInline(node, block.inl); }
      else if (block.type === "hr") node = document.createElement("hr");
      else { node = document.createElement("p"); appendInline(node, block.inl); }
      container.append(node);
    }
  }

  globalThis.parseMarkdown = parseMarkdown;
  globalThis.renderMarkdown = renderMarkdown;
})();
