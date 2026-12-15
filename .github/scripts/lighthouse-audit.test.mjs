import assert from "node:assert/strict";
import test from "node:test";
import {
  createAgentContext,
  createTrainingReport,
  findDuplicateIssue,
  getActionableAuditIds,
  makeFingerprint,
  parseAgentResponse,
  readFingerprints,
  validateFinding,
} from "./lighthouse-audit.mjs";

test("training report is explicitly marked and has one deterministic educational audit", () => {
  const report = createTrainingReport("https://example.com/");

  assert.equal(report.educationalFixture, true);
  assert.deepEqual(getActionableAuditIds(report, "training"), [
    "educational-demo",
  ]);
  assert.match(
    report.audits["educational-demo"].description,
    /не результат проверки реального сайта/i,
  );
});

test("live audits only accepts numeric findings below the score threshold", () => {
  const report = {
    audits: {
      failing: { score: 0.4, scoreDisplayMode: "numeric" },
      exactThreshold: { score: 0.9, scoreDisplayMode: "numeric" },
      informational: { score: 0, scoreDisplayMode: "informative" },
      errored: { score: null, scoreDisplayMode: "numeric" },
    },
  };

  assert.deepEqual(getActionableAuditIds(report), ["failing"]);
});

test("agent context contains only actionable audits and existing issue context", () => {
  const report = {
    requestedUrl: "https://example.com",
    lighthouseVersion: "12.8.2",
    audits: {
      failing: {
        title: "Slow image",
        description: "An image causes a layout shift.",
        score: 0.4,
        scoreDisplayMode: "numeric",
        details: {
          type: "opportunity",
          items: [{ url: "https://example.com/image.png" }],
        },
      },
      passing: { score: 1, scoreDisplayMode: "numeric" },
    },
    categories: { performance: { title: "Performance", score: 0.8 } },
  };
  const issues = [
    {
      number: 12,
      title: "Image audit",
      body: "Existing issue",
      state: "open",
      url: "https://github.com/example/repo/issues/12",
    },
  ];
  const context = createAgentContext(report, issues);

  assert.deepEqual(
    context.audits.map(({ id }) => id),
    ["failing"],
  );
  assert.equal(context.existingIssues[0].number, 12);
});

test("fingerprint is stable for the same URL and Lighthouse audit", () => {
  assert.equal(
    makeFingerprint("https://example.com/", "largest-contentful-paint"),
    makeFingerprint("https://example.com", "largest-contentful-paint"),
  );
  assert.notEqual(
    makeFingerprint("https://example.com", "largest-contentful-paint"),
    makeFingerprint("https://example.com", "cumulative-layout-shift"),
  );
});

test("existing issue fingerprints are mapped to their issue records", () => {
  const fingerprint = "a".repeat(64);
  const issues = [
    {
      number: 12,
      title: "Lighthouse regression",
      body: `<!-- lighthouse-audit-fingerprint:${fingerprint} -->`,
    },
    { number: 13, title: "Unrelated issue", body: "No audit marker" },
  ];

  assert.equal(readFingerprints(issues).get(fingerprint).number, 12);
});

test("the same URL and audit ID resolves to the existing issue instead of a new one", () => {
  const report = {
    requestedUrl: "https://example.com/",
    audits: { "slow-image": { score: 0.4, scoreDisplayMode: "numeric" } },
  };
  const issue = {
    number: 12,
    title: "Lighthouse regression",
    body: `<!-- lighthouse-audit-fingerprint:${makeFingerprint(report.requestedUrl, "slow-image")} -->`,
  };

  assert.equal(
    findDuplicateIssue(
      { auditId: "slow-image" },
      report,
      readFingerprints([issue]),
    ).number,
    12,
  );
});

test("agent response accepts JSON and JSON fenced output", () => {
  const response = { summary: "One issue.", findings: [] };

  assert.deepEqual(parseAgentResponse(JSON.stringify(response)), response);
  assert.deepEqual(
    parseAgentResponse(`\`\`\`json\n${JSON.stringify(response)}\n\`\`\``),
    response,
  );
});

test("agent cannot create a finding that is absent from the source report", () => {
  const report = {
    audits: {
      "slow-image": { score: 0.5, scoreDisplayMode: "numeric" },
    },
  };

  assert.throws(
    () =>
      validateFinding(
        {
          auditId: "invented-audit",
          title: "Invented",
          explanation: "Not present in the report.",
          recommendation: "Do nothing.",
        },
        report,
      ),
    /not an actionable report audit/,
  );
});

test("training findings are only valid against the explicitly educational fixture", () => {
  const training = createTrainingReport("https://example.com");
  const finding = {
    auditId: "educational-demo",
    title: "Учебная находка",
    explanation: "Это учебный пример.",
    recommendation: "Рассмотреть размеры изображений.",
  };

  assert.equal(
    validateFinding(finding, training, "training").auditId,
    "educational-demo",
  );
  assert.throws(
    () => validateFinding(finding, training, "live"),
    /not an actionable report audit/,
  );
});
