<div align="center">

# GENO Automation Advisor — API Proxy

### From a business problem to a structured automation plan.

**A small Node.js boundary between the GENO advisor interface and Anthropic — keeping the provider credential server-side and validating the model response before returning it.**

[![CI](https://github.com/yehia-official/geno/actions/workflows/ci.yml/badge.svg)](https://github.com/yehia-official/geno/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![API](https://img.shields.io/badge/API-JSON%20over%20HTTP-2563eb)](#-http-api)

[API contract](#-http-api) · [Architecture](#-request-lifecycle) · [Local setup](#-run-locally) · [Security](#-security-model-and-production-notes)

</div>

---

## 
<p align="center">
  <img src="assets/readme-hero.svg" alt="GENO guarded LLM request lifecycle" width="100%" />
</p>

Why this service exists

The browser should not need to know an Anthropic API key, and the frontend should not have to trust arbitrary model text as if it were an application contract.

GENO's advisor accepts a short operational problem in Arabic or English and asks the model for two possible n8n-style plans:

- **Quick win:** a smaller 3–4 node path.
- **Full workflow:** a more complete 5–7 node path.

This repository is the **backend API proxy for that experience**. It is not the GENO frontend, an n8n workflow runner, or an automation execution engine.

## Request lifecycle

```mermaid
flowchart TD
    A["GENO web interface"] -->|"POST /api/advisor"| B["Express API"]
    B --> C["Input validation<br/>string · non-empty · ≤800 chars"]
    C --> D["Rate limit + origin policy"]
    D --> E["Anthropic Messages API<br/>credential stays server-side"]
    E --> F["Parse model response"]
    F --> G["Validate response schema"]
    G -->|Valid| H["Return structured JSON"]
    G -->|Invalid| I["Controlled upstream error"]
    E -->|Timeout / provider error| I
```

The backend is intentionally strict at the boundary: model output is parsed and checked for the expected shape before the client receives it.

## ✦ What the API returns

A successful response follows this shape:

```json
{
  "summary": "Automate routine customer follow-up.",
  "category": "Operations",
  "manualHoursPerWeek": 8,
  "automatedHoursPerWeek": 1,
  "tracks": {
    "quick": {
      "label": "Quick win",
      "nodes": [
        { "type": "trigger", "title": "New request", "tool": "n8n", "description": "Start when a new request arrives." },
        { "type": "logic", "title": "Check details", "tool": "n8n", "description": "Validate the required information." },
        { "type": "action", "title": "Send reply", "tool": "Email", "description": "Send the appropriate response." }
      ]
    },
    "full": {
      "label": "Full automation",
      "nodes": [
        { "type": "trigger", "title": "New request", "tool": "n8n", "description": "Start when a new request arrives." },
        { "type": "logic", "title": "Check details", "tool": "n8n", "description": "Validate the required information." },
        { "type": "action", "title": "Enrich record", "tool": "CRM", "description": "Add useful context to the record." },
        { "type": "logic", "title": "Assign owner", "tool": "n8n", "description": "Choose the responsible team member." },
        { "type": "action", "title": "Notify team", "tool": "Slack", "description": "Send the assignment notification." }
      ]
    }
  }
}
```

The values above are an illustrative contract example, not a guaranteed prediction of actual time savings. The service validates that hour estimates are finite and non-negative, and that automated hours do not exceed manual hours.

### Response contract

| Field | Contract |
| --- | --- |
| `summary` | Non-empty string |
| `category` | `E-commerce`, `Content`, `Customer Support`, `Sales`, `Operations`, or `Other` |
| `manualHoursPerWeek` / `automatedHoursPerWeek` | Finite, non-negative numbers |
| `tracks.quick.nodes` | 3–4 nodes |
| `tracks.full.nodes` | 5–7 nodes |
| Node `type` | `trigger`, `logic`, or `action` |
| First node in each track | Must be a `trigger` |

Every node also needs a non-empty `title`, `tool`, and `description`.

## ⚡ Run locally

### Requirements

- Node.js 22 or newer
- npm
- An Anthropic API key

### Install and configure

```bash
git clone https://github.com/yehia-official/geno.git
cd geno
npm install
```

Create a local environment file:

```bash
cp .env.example .env
```

Set the required values:

```dotenv
ANTHROPIC_API_KEY=your-server-side-key
ALLOWED_ORIGIN=http://localhost:3000
PORT=3001
```

Start the service:

```bash
npm start
```

The API listens on `http://localhost:3001` by default. For development with automatic restarts:

```bash
npm run dev
```

## HTTP API

### `GET /health`

A process liveness check:

```bash
curl http://localhost:3001/health
```

Response:

```json
{ "ok": true }
```

This endpoint does **not** verify the Anthropic key or provider availability.

### `POST /api/advisor`

Submit a business-process problem:

```bash
curl -X POST http://localhost:3001/api/advisor \
  -H "Content-Type: application/json" \
  -H "Origin: http://localhost:3000" \
  -d '{"problem":"We manually follow up with every new customer inquiry."}'
```

The `problem` field must be a non-empty string of at most 800 characters. The service returns a validated JSON plan or a controlled error response.

| Status | Meaning |
| ---: | --- |
| `200` | Validated advisor payload |
| `400` | Missing, invalid, empty, or oversized problem |
| `429` | Request limit reached |
| `502` | Upstream or model response failure |
| `503` | Service is not configured |
| `504` | Upstream request timed out |

## Security model and production notes

The current implementation includes several defensive controls:

| Control | Current behavior |
| --- | --- |
| Provider secret | `ANTHROPIC_API_KEY` is read by the server and sent only in the upstream request header. |
| Browser origin | CORS allows the configured exact `ALLOWED_ORIGIN` (default: `https://geno.dev`). |
| Request size | Express JSON body limit is 10 KB. |
| Problem input | Requires a string, trimmed and limited to 800 characters. |
| Rate limit | 20 requests per IP per 15-minute window, with standard rate-limit headers. |
| Upstream timeout | 20 seconds by default; configurable in `createApp` for tests/embedding. |
| Response headers | `nosniff`, frame denial, no-referrer, and `no-store`. |
| Model output | JSON parsing and schema validation before returning data. |
| Error logging | Avoids logging user prompt text and raw model output. |

### Before exposing it to production traffic

- **CORS is not authentication.** It controls browser origins; it does not prevent direct HTTP clients from calling the endpoint. Add an application-level identity or access-control layer if the endpoint must be restricted.
- The built-in rate limiter uses in-memory state. For multiple server instances, use a shared rate-limit store and configure trusted proxy behavior deliberately.
- Put the service behind HTTPS at your hosting platform or reverse proxy.
- Keep provider keys in the hosting platform's secret manager, rotate them as required, and never commit `.env`.
- Review data-retention, privacy, and provider policies before sending customer or regulated information to an LLM.
- Treat the generated workflow as a draft for human review; this API does not create, validate, or execute an n8n workflow.

## Verification

Run the regression suite:

```bash
npm test
```

Tests cover the response contract, input validation, missing credentials, request limits, upstream errors/timeouts, malformed model output, and security headers.

GitHub Actions runs the suite on Node.js 22, 24, and 26 for pushes to `main`, `hardening/**`, and pull requests targeting `main`.

## Project boundary

This repository contains the GENO advisor API proxy only. The user interface and any workflow execution/approval system are separate concerns.

**Licensing note:** no license file is currently included in this repository. Public visibility does not itself grant permission to reuse or redistribute the code. Contact the repository owner before adopting it in another product.

---

<div align="center">

**A safer boundary between an LLM and an application contract.**

</div>
