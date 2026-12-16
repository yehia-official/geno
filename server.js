// GENO Automation Advisor — secure Anthropic API proxy.
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const rateLimit = require("express-rate-limit");

const SYSTEM_PROMPT = [
  "You are the automation advisor embedded in GENO's website, an AI automation studio.",
  "A visitor describes a repetitive business problem, in Arabic or English.",
  "Design two realistic n8n-style automation workflows: a cheap/simple quick version and a more complete full version.",
  "Respond in the SAME language the user wrote in for all text fields.",
  "Return ONLY valid JSON with this shape:",
  '{"summary":"one short sentence","category":"E-commerce|Content|Customer Support|Sales|Operations|Other","manualHoursPerWeek":0,"automatedHoursPerWeek":0,"tracks":{"quick":{"label":"...","nodes":[{"type":"trigger|logic|action","title":"2-4 words","tool":"specific integration","description":"one short sentence"}]},"full":{"label":"...","nodes":[{"type":"trigger|logic|action","title":"...","tool":"...","description":"..."}]}}}',
  "The quick track must contain 3-4 nodes; the full track must contain 5-7 nodes.",
  "The first node in both tracks must be type trigger.",
  "Keep every field concise because the result is rendered in small UI cards."
].join("\n");

const ALLOWED_CATEGORIES = new Set([
  "E-commerce",
  "Content",
  "Customer Support",
  "Sales",
  "Operations",
  "Other"
]);
const ALLOWED_NODE_TYPES = new Set(["trigger", "logic", "action"]);

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidTrack(track, minNodes, maxNodes) {
  if (
    !track ||
    typeof track !== "object" ||
    !isNonEmptyString(track.label) ||
    !Array.isArray(track.nodes) ||
    track.nodes.length < minNodes ||
    track.nodes.length > maxNodes
  ) {
    return false;
  }

  return (
    track.nodes[0]?.type === "trigger" &&
    track.nodes.every((node) => (
      node &&
      typeof node === "object" &&
      ALLOWED_NODE_TYPES.has(node.type) &&
      isNonEmptyString(node.title) &&
      isNonEmptyString(node.tool) &&
      isNonEmptyString(node.description)
    ))
  );
}

function validateAdvisorPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return false;
  }

  if (
    !isNonEmptyString(payload.summary) ||
    !ALLOWED_CATEGORIES.has(payload.category) ||
    !Number.isFinite(payload.manualHoursPerWeek) ||
    payload.manualHoursPerWeek < 0 ||
    !Number.isFinite(payload.automatedHoursPerWeek) ||
    payload.automatedHoursPerWeek < 0 ||
    payload.automatedHoursPerWeek > payload.manualHoursPerWeek
  ) {
    return false;
  }

  return (
    isValidTrack(payload.tracks?.quick, 3, 4) &&
    isValidTrack(payload.tracks?.full, 5, 7)
  );
}

function createApp(options = {}) {
  const fetchImpl = options.fetchImpl || global.fetch;
  const apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY;
  const allowedOrigin =
    options.allowedOrigin || process.env.ALLOWED_ORIGIN || "https://geno.dev";
  const requestTimeoutMs = options.requestTimeoutMs || 20_000;

  const app = express();
  app.disable("x-powered-by");

  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  app.use(express.json({ limit: "10kb", strict: true }));
  app.use(
    cors({
      origin: allowedOrigin,
      methods: ["POST"],
      optionsSuccessStatus: 204
    })
  );

  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ error: "Too many requests. Try again later." });
    }
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.post("/api/advisor", limiter, async (req, res) => {
    if (typeof req.body?.problem !== "string") {
      return res.status(400).json({ error: "problem must be a string" });
    }

    const problem = req.body.problem.trim();
    if (!problem) {
      return res.status(400).json({ error: "problem is required" });
    }
    if (problem.length > 800) {
      return res.status(400).json({ error: "problem is too long" });
    }

    if (!isNonEmptyString(apiKey) || typeof fetchImpl !== "function") {
      return res.status(503).json({ error: "advisor service is not configured" });
    }

    const upstreamTimeout = AbortSignal.timeout(requestTimeoutMs);
    let upstream;
    try {
      upstream = await fetchImpl("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01"
        },
        body: JSON.stringify({
          model: "claude-sonnet-4-6",
          max_tokens: 1400,
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: problem }]
        }),
        signal: upstreamTimeout
      });
    } catch (error) {
      const timedOut =
        upstreamTimeout.aborted ||
        error?.name === "TimeoutError" ||
        error?.name === "AbortError";
      console.error(timedOut ? "Anthropic request timed out" : "Anthropic request failed");
      return res
        .status(timedOut ? 504 : 502)
        .json({ error: timedOut ? "advisor request timed out" : "upstream request failed" });
    }

    if (!upstream?.ok) {
      console.error("Anthropic API returned status:", upstream?.status || "unknown");
      return res.status(502).json({ error: "upstream service error" });
    }

    let data;
    try {
      data = await upstream.json();
    } catch {
      if (upstreamTimeout.aborted) {
        return res.status(504).json({ error: "advisor request timed out" });
      }
      return res.status(502).json({ error: "invalid upstream response" });
    }

    const responseText = Array.isArray(data?.content)
      ? data.content
          .filter((block) => block && typeof block.text === "string")
          .map((block) => block.text)
          .join("")
          .trim()
      : "";

    const clean = responseText
      .replace(/^\x60{3}(?:json)?\s*/i, "")
      .replace(/\s*\x60{3}$/i, "")
      .trim();

    let parsed;
    try {
      parsed = JSON.parse(clean);
    } catch {
      // Never log model output: it may contain user-provided information.
      console.error("Anthropic returned non-JSON advisor content");
      return res.status(502).json({ error: "invalid advisor response" });
    }

    if (!validateAdvisorPayload(parsed)) {
      return res.status(502).json({ error: "advisor response failed validation" });
    }

    return res.json(parsed);
  });

  app.use((error, _req, res, next) => {
    if (res.headersSent) {
      return next(error);
    }
    if (error?.type === "entity.too.large") {
      return res.status(413).json({ error: "request body is too large" });
    }
    if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
      return res.status(400).json({ error: "invalid JSON" });
    }
    console.error("Unhandled request error");
    return res.status(500).json({ error: "internal server error" });
  });

  return app;
}

if (require.main === module) {
  const PORT = Number.parseInt(process.env.PORT || "3001", 10);
  const app = createApp();
  app.listen(PORT, "0.0.0.0", () => {
    console.log("GENO advisor proxy listening on port " + PORT);
  });
}

module.exports = { createApp, validateAdvisorPayload };
