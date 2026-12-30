# API Playground

Static, client-side playground for chat-completion endpoints compatible with the OpenAI request format. No build step or package installation is required.

## Features

- Streaming chat with time-to-first-token, usage and `finish_reason` stats.
- Markdown rendering for replies, with copyable code blocks. Content is rendered with `textContent` only and a Content Security Policy is set in `index.html`, so model output cannot inject markup.
- The conversation survives a page reload (stored in this browser's local storage; use **Xóa hội thoại** to remove it).
- Live cURL / JSON export of the next request and a raw SSE inspector.
- Compatibility checks for OpenAI-style endpoints (stream, stop, max_tokens, JSON mode, tool calling).

## Run locally

Open `index.html` in a browser, or serve this directory with any static web server, for example:

```sh
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

## Deploy to GitHub Pages

1. Push this folder to a GitHub repository on the `main` branch.
2. In **Settings → Pages**, select **GitHub Actions** as the build and deployment source.
3. The included workflow deploys the static files on each push to `main`; you can also run it with **Actions → Deploy static site to GitHub Pages → Run workflow**.

## API key and browser access

Requests go directly from your browser to the configured API endpoint. The key is not included in the deployed files, but is sent to the endpoint in the `Authorization` header. Leave **Save key** unchecked on shared devices; enabling it stores the key in this browser's local storage. API providers must allow browser requests from the deployed site's origin (CORS). If they do not, use the generated cURL command or a server-side proxy that you control.

The demo mode makes no API requests and does not require a key.
