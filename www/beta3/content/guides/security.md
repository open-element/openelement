---
title: 'Security'
---

## Request protection

State-changing requests use the Router CSRF policy. Browser requests are checked using origin and fetch metadata, with a referer fallback. Configure trusted origins explicitly for deployments behind a trusted proxy. Exempt webhook or token-only endpoints deliberately.

## Trusted content

Escape ordinary text. `trustedHtml()` marks content that the caller has already reviewed. It does not sanitize HTML. Trust is lost after JSON serialization, so validate the content again at the receiving boundary.

Use the middleware entry for security headers and Content Security Policy.
