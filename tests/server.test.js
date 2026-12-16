const assert = require("node:assert/strict");
const { once } = require("node:events");
const test = require("node:test");

const { createApp, validateAdvisorPayload } = require("../server");

function createValidPayload() {
  const node = (type, title) => ({
    type,
    title,
    tool: "n8n",
    description: "A concise workflow step."
  });

  return {
    summary: "Automate routine customer follow-up.",
    category: "Operations",
    manualHoursPerWeek: 8,
    automatedHoursPerWeek: 1,
    tracks: {
      quick: {
        label: "Quick win",
        nodes: [
          node("trigger", "New request"),
          node("logic", "Check details"),
          node("action", "Send reply")
        ]
      },
      full: {
        label: "Full automation",
        nodes: [
          node("trigger", "New request"),
          node("logic", "Check details"),
          node("action", "Enrich record"),
          node("logic", "Assign owner"),
          node("action", "Notify team")
        ]
      }
    }
  };
}

function anthropicResponse(payload, options = {}) {
  return {
    ok: options.ok ?? true,
    status: options.status ?? 200,
    json: async () => ({
      content: [{
        type: "text",
        text: options.wrapInFence
          ? String.fromCharCode(96).repeat(3) + "json\n" + JSON.stringify(payload) + "\n" + String.fromCharCode(96).repeat(3)
          : JSON.stringify(payload)
      }]
    })
  };
}

async function withServer(options, run) {
  const server = createApp({
    allowedOrigin: "https://geno.example",
    requestTimeoutMs: 1000,
    ...options
  }).listen(0, "127.0.0.1");

  await once(server, "listening");
  const baseUrl = "http://127.0.0.1:" + server.address().port;

  try {
    await run(baseUrl);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

async function postProblem(baseUrl, body) {
  return fetch(baseUrl + "/api/advisor", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
}

test("validates the expected quick and full workflow payload", () => {
  assert.equal(validateAdvisorPayload(createValidPayload()), true);
});

test("rejects invalid workflow categories, node counts, and first-node types", () => {
  const invalidCategory = createValidPayload();
  invalidCategory.category = "Unknown";
  assert.equal(validateAdvisorPayload(invalidCategory), false);

  const invalidCount = createValidPayload();
  invalidCount.tracks.quick.nodes.pop();
  assert.equal(validateAdvisorPayload(invalidCount), false);

  const invalidTrigger = createValidPayload();
  invalidTrigger.tracks.full.nodes[0].type = "action";
  assert.equal(validateAdvisorPayload(invalidTrigger), false);
});

test("serves health without exposing Express or caching responses", async () => {
  await withServer({}, async (baseUrl) => {
    const response = await fetch(baseUrl + "/health", { headers: { Origin: "https://geno.example" } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(response.headers.get("x-powered-by"), null);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("access-control-allow-origin"), "https://geno.example");
  });
});

test("rejects missing, non-string, empty, and oversized problems", async () => {
  await withServer({ apiKey: "test-key" }, async (baseUrl) => {
    assert.equal((await postProblem(baseUrl, {})).status, 400);
    assert.equal((await postProblem(baseUrl, { problem: 123 })).status, 400);
    assert.equal((await postProblem(baseUrl, { problem: "   " })).status, 400);
    assert.equal((await postProblem(baseUrl, { problem: "x".repeat(801) })).status, 400);
  });
});

test("returns a validated advisor response and sends credentials server-side", async () => {
  let request;
  const expected = createValidPayload();

  await withServer({
    apiKey: "test-secret",
    fetchImpl: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return anthropicResponse(expected, { wrapInFence: true });
    }
  }, async (baseUrl) => {
    const response = await postProblem(baseUrl, { problem: "Too many manual follow-ups" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), expected);
  });

  assert.equal(request.url, "https://api.anthropic.com/v1/messages");
  assert.equal(request.options.headers["x-api-key"], "test-secret");
  assert.equal(request.options.headers["anthropic-version"], "2023-06-01");
  assert.equal(request.body.model, "claude-sonnet-4-6");
  assert.equal(request.body.messages[0].content, "Too many manual follow-ups");
  assert.ok(request.options.signal instanceof AbortSignal);
});

test("does not call Anthropic when the API key is missing", async () => {
  let called = false;

  await withServer({
    apiKey: "",
    fetchImpl: async () => {
      called = true;
      return anthropicResponse(createValidPayload());
    }
  }, async (baseUrl) => {
    const response = await postProblem(baseUrl, { problem: "Automate reports" });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "advisor service is not configured" });
  });

  assert.equal(called, false);
});


test("limits excessive requests from the same client IP", async () => {
  await withServer({ apiKey: "" }, async (baseUrl) => {
    for (let request = 0; request < 20; request += 1) {
      const response = await postProblem(baseUrl, { problem: "Automate reports" });
      assert.equal(response.status, 503);
    }

    const limited = await postProblem(baseUrl, { problem: "Automate reports" });
    assert.equal(limited.status, 429);
    assert.deepEqual(await limited.json(), { error: "Too many requests. Try again later." });
  });
});

test("maps upstream errors and timeouts to safe responses", async (t) => {
  await t.test("upstream non-success", async () => {
    await withServer({
      apiKey: "test-key",
      fetchImpl: async () => anthropicResponse({}, { ok: false, status: 429 })
    }, async (baseUrl) => {
      const response = await postProblem(baseUrl, { problem: "Automate reports" });
      assert.equal(response.status, 502);
      assert.deepEqual(await response.json(), { error: "upstream service error" });
    });
  });

  await t.test("upstream body timeout", async () => {
    await withServer({
      apiKey: "test-key",
      requestTimeoutMs: 25,
      fetchImpl: async (_url, options) => ({
        ok: true,
        status: 200,
        json: () => new Promise((_resolve, reject) => {
          options.signal.addEventListener(
            "abort",
            () => reject(options.signal.reason),
            { once: true }
          );
        })
      })
    }, async (baseUrl) => {
      const response = await postProblem(baseUrl, { problem: "Automate reports" });
      assert.equal(response.status, 504);
      assert.deepEqual(await response.json(), { error: "advisor request timed out" });
    });
  });

  await t.test("upstream fetch aborted but surfaced as a transport TypeError", async () => {
    await withServer({
      apiKey: "test-key",
      requestTimeoutMs: 25,
      fetchImpl: async (_url, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener(
          "abort",
          () => reject(new TypeError("fetch failed after abort")),
          { once: true }
        );
      })
    }, async (baseUrl) => {
      const response = await postProblem(baseUrl, { problem: "Automate reports" });
      assert.equal(response.status, 504);
      assert.deepEqual(await response.json(), { error: "advisor request timed out" });
    });
  });

  await t.test("upstream timeout", async () => {
    await withServer({
      apiKey: "test-key",
      fetchImpl: async () => {
        const error = new Error("simulated timeout");
        error.name = "TimeoutError";
        throw error;
      }
    }, async (baseUrl) => {
      const response = await postProblem(baseUrl, { problem: "Automate reports" });
      assert.equal(response.status, 504);
      assert.deepEqual(await response.json(), { error: "advisor request timed out" });
    });
  });
});

test("rejects malformed and structurally invalid model responses", async (t) => {
  await t.test("non-JSON content", async () => {
    await withServer({
      apiKey: "test-key",
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ content: [{ text: "not JSON" }] })
      })
    }, async (baseUrl) => {
      const response = await postProblem(baseUrl, { problem: "Automate reports" });
      assert.equal(response.status, 502);
      assert.deepEqual(await response.json(), { error: "invalid advisor response" });
    });
  });

  await t.test("invalid schema", async () => {
    const invalid = createValidPayload();
    invalid.tracks.quick.nodes[0].type = "action";

    await withServer({
      apiKey: "test-key",
      fetchImpl: async () => anthropicResponse(invalid)
    }, async (baseUrl) => {
      const response = await postProblem(baseUrl, { problem: "Automate reports" });
      assert.equal(response.status, 502);
      assert.deepEqual(await response.json(), { error: "advisor response failed validation" });
    });
  });
});


test("rejects JSON request bodies larger than the parser limit", async () => {
  await withServer({}, async (baseUrl) => {
    const response = await fetch(baseUrl + "/api/advisor", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"problem":"' + "x".repeat(11_000) + '"}'
    });

    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { error: "request body is too large" });
  });
});

test("returns a controlled error for malformed JSON", async () => {
  await withServer({}, async (baseUrl) => {
    const response = await fetch(baseUrl + "/api/advisor", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{invalid"
    });

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid JSON" });
  });
});
