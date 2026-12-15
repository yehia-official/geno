# GENO Automation Advisor — API Proxy

A small Node.js service that keeps the Anthropic API key on the server and returns structured automation plans to the GENO advisor interface.

## What it does

- Accepts a short business-process problem in Arabic or English.
- Sends the request to Anthropic from the server, never from the browser.
- Returns two n8n-style plans: a 3–4 step quick version and a 5–7 step full version.
- Validates the model response before returning it to the client.
- Limits requests to 20 per IP per 15 minutes.
- Restricts browser access to the configured origin.
- Applies request-size limits, response security headers, and an upstream timeout.

This repository is an API proxy, not the GENO frontend or a workflow execution engine.

## Requirements

- Node.js 22 or later
- npm
- An Anthropic API key

## Run locally

Clone the repository and install its dependencies:

~~~bash
git clone https://github.com/yehia-official/geno.git
cd geno
npm install
~~~

Create a local environment file:

~~~bash
cp .env.example .env
~~~

Set ANTHROPIC_API_KEY and ALLOWED_ORIGIN in .env. Then start the server:

~~~bash
npm start
~~~

The API listens on http://localhost:3001 by default. Set PORT to use another port.

## API

### GET /health

Returns a basic process health response:

~~~json
{ "ok": true }
~~~

### POST /api/advisor

Request:

~~~json
{
  "problem": "We manually follow up with every new customer inquiry."
}
~~~

The problem field must be a non-empty string of at most 800 characters.

A successful response contains:

- summary: a concise description of the automation opportunity.
- category: one of E-commerce, Content, Customer Support, Sales, Operations, or Other.
- manualHoursPerWeek and automatedHoursPerWeek: non-negative numeric estimates.
- tracks.quick: 3–4 workflow nodes.
- tracks.full: 5–7 workflow nodes.

Each track starts with a trigger node. Every node includes type, title, tool, and description. The server rejects malformed or incomplete model output rather than passing unvalidated data to the client.

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| ANTHROPIC_API_KEY | Yes | Server-side Anthropic credential. |
| ALLOWED_ORIGIN | Recommended | Exact browser origin allowed by CORS. |
| PORT | No | HTTP port; defaults to 3001. |

Never commit .env, API keys, or other credentials. The repository includes .gitignore rules for local environment files.

## Security notes

- The API key is read from the server environment and sent only in the upstream request header.
- The endpoint rejects non-string, empty, and oversized problem descriptions.
- The Anthropic request has a 20-second timeout.
- Upstream errors and model parse failures are logged without dumping user prompts or raw model output.
- The API returns controlled errors for unavailable upstream services and invalid model responses.
- The built-in rate limiter is in-memory. When running multiple server instances, use a shared store and configure trusted proxy behavior for your hosting platform.
- Configure HTTPS at the reverse proxy or hosting provider before exposing the service publicly.

The /health endpoint is a liveness check; it does not verify Anthropic credentials or upstream availability.

## Tests and CI

Run the regression suite locally:

~~~bash
npm test
~~~

The tests cover request validation, the response contract, missing credentials, upstream failures and timeouts, malformed model output, and security headers.

GitHub Actions runs the same suite on Node.js 22, 24, and 26 for pushes to main and the hardening/** branch family, and on pull requests targeting main.

## License

No license file is currently included. Contact the repository owner before redistributing this code.
