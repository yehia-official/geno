# Contributing

Thanks for your interest in improving GENO.

## Before you start

For a substantial feature or behavior change, open an issue first to discuss the intended result. For a focused bug fix, include clear reproduction steps and the expected behavior.

Keep changes scoped to the API proxy unless the task explicitly involves the separate client experience.

## Local development

This service requires Node.js 22 or newer.

```bash
npm ci
npm test
npm start
```

Run the test suite before opening a pull request. For local server checks, configure environment variables using the names and placeholders in `.env.example`.

## Engineering guidelines

- Keep provider credentials on the server. Never expose them in client code, examples, logs, test fixtures, or committed environment files.
- Preserve exact-origin CORS behavior, input limits, rate limiting, upstream timeouts, response validation, and safe error handling.
- Add tests when changing request validation, response parsing, rate limits, CORS decisions, or upstream failure handling.
- Keep logs free of raw prompts, private payloads, authorization headers, and provider secrets.
- Update the README when setup, environment variables, response shape, or operational behavior changes.

## Pull request checklist

- [ ] The change and its impact are explained.
- [ ] Tests cover the changed behavior.
- [ ] `npm test` passes locally.
- [ ] Documentation and `.env.example` are updated when needed.
- [ ] No credentials, private prompts, or personal data are included.
