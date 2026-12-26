# Security guidance

This browser-based playground sends requests directly to user-configured endpoints. Use only trusted HTTPS endpoints.

API keys are stored in localStorage only when Save key is enabled. Avoid saving high-value credentials, particularly on shared devices. Do not share generated cURL commands with embedded tokens. For shared deployments, consider a server-side proxy with authentication and endpoint allowlisting.

Report suspected security problems privately to the repository owner; never post credentials in public issues.
