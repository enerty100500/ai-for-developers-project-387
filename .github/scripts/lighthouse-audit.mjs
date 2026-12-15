import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const API_VERSION = "2022-11-28";
const SCORE_THRESHOLD = 0.9;
const FINGERPRINT_PATTERN =
  /<!-- lighthouse-audit-fingerprint:([a-f0-9]{64}) -->/g;
const TRAINING_AUDIT_ID = "educational-demo";

export function createTrainingReport(requestedUrl) {
  return {
    lighthouseVersion: "educational-fixture",
    requestedUrl,
    educationalFixture: true,
    audits: {
      [TRAINING_AUDIT_ID]: {
        id: TRAINING_AUDIT_ID,
        title: "Учебный пример: изображение без заданных размеров",
        score: 0,
        scoreDisplayMode: "numeric",
        description:
          "Это искусственная учебная находка, а не результат проверки реального сайта. " +
          "Предложите проверить, заданы ли размеры изображения, чтобы уменьшить сдвиг макета.",
        details: {
          type: "opportunity",
          items: [{ url: requestedUrl, totalBytes: 120000 }],
        },
      },
    },
  };
}

export function getActionableAuditIds(report, mode = "live") {
  if (mode === "training") {
    return report.educationalFixture === true &&
      report.audits?.[TRAINING_AUDIT_ID]
      ? [TRAINING_AUDIT_ID]
      : [];
  }
  if (report.educationalFixture === true) return [];

  return Object.entries(report.audits ?? {})
    .filter(
      ([, audit]) =>
        audit?.scoreDisplayMode === "numeric" &&
        Number.isFinite(audit.score) &&
        audit.score < SCORE_THRESHOLD,
    )
    .map(([auditId]) => auditId);
}

export function makeFingerprint(requestedUrl, auditId) {
  const url = new globalThis.URL(requestedUrl);
  url.hash = "";
  url.search = "";
  const canonicalUrl = url.toString().replace(/\/+$/, "");
  return createHash("sha256")
    .update(`${canonicalUrl}|${auditId}`)
    .digest("hex");
}

export function readFingerprints(issues) {
  const found = new Map();
  for (const issue of issues) {
    for (const match of issue.body?.matchAll(FINGERPRINT_PATTERN) ?? []) {
      found.set(match[1], issue);
    }
  }
  return found;
}

export function findDuplicateIssue(finding, report, issueIndex) {
  const fingerprint = makeFingerprint(report.requestedUrl, finding.auditId);
  return issueIndex.get(fingerprint) ?? null;
}

export function createAgentContext(report, issues, mode = "live") {
  const allowedIds = new Set(getActionableAuditIds(report, mode));
  const audits = [...allowedIds].slice(0, 50).map((id) => {
    const audit = report.audits[id];
    const items = Array.isArray(audit.details?.items)
      ? audit.details.items
      : [];
    return {
      id,
      title: boundedText(audit.title, 500),
      description: boundedText(audit.description, 2000),
      score: audit.score,
      displayValue: boundedText(audit.displayValue, 500),
      details: {
        type: audit.details?.type,
        overallSavingsMs: audit.details?.overallSavingsMs,
        overallSavingsBytes: audit.details?.overallSavingsBytes,
        items: items.slice(0, 5).map((item) => ({
          url: boundedText(item.url ?? item.node?.url ?? "", 1000),
          snippet: boundedText(item.node?.snippet ?? item.snippet ?? "", 1000),
          reason: boundedText(item.reason ?? "", 500),
          totalBytes: item.totalBytes,
          wastedBytes: item.wastedBytes,
          wastedMs: item.wastedMs,
        })),
      },
    };
  });

  return {
    mode,
    requestedUrl: report.requestedUrl,
    lighthouseVersion: report.lighthouseVersion,
    educationalFixture: report.educationalFixture === true,
    categories: Object.entries(report.categories ?? {}).map(
      ([id, category]) => ({
        id,
        title: boundedText(category.title, 300),
        score: category.score,
      }),
    ),
    audits,
    existingIssues: issues.map(({ number, title, body, state, url }) => ({
      number,
      title,
      body: boundedText(body, 4000),
      state,
      url,
    })),
  };
}

export function parseAgentResponse(text) {
  const normalized = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  const result = JSON.parse(normalized);
  if (
    !result ||
    typeof result.summary !== "string" ||
    !result.summary.trim() ||
    !Array.isArray(result.findings)
  ) {
    throw new Error("OpenCode response must contain summary and findings");
  }
  return result;
}

function boundedText(value, maxLength) {
  if (typeof value !== "string") return "";
  return value
    .split("")
    .filter((character) => {
      const codePoint = character.codePointAt(0);
      return codePoint >= 32 && !(codePoint >= 127 && codePoint <= 159);
    })
    .join("")
    .trim()
    .slice(0, maxLength);
}

export function validateFinding(finding, report, mode = "live") {
  if (!finding || typeof finding !== "object") {
    throw new Error("Each finding must be an object");
  }
  if (
    typeof finding.auditId !== "string" ||
    !/^[a-z0-9-]+$/.test(finding.auditId)
  ) {
    throw new Error("Finding has an invalid auditId");
  }
  if (!getActionableAuditIds(report, mode).includes(finding.auditId)) {
    throw new Error(
      `Finding auditId is not an actionable report audit: ${finding.auditId}`,
    );
  }
  if (
    !boundedText(finding.title, 200) ||
    !boundedText(finding.explanation, 5000)
  ) {
    throw new Error(
      `Finding ${finding.auditId} is missing a title or explanation`,
    );
  }
  if (!boundedText(finding.recommendation, 5000)) {
    throw new Error(`Finding ${finding.auditId} is missing a recommendation`);
  }
  if (
    finding.duplicateOf !== undefined &&
    finding.duplicateOf !== null &&
    (!Number.isInteger(finding.duplicateOf) || finding.duplicateOf <= 0)
  ) {
    throw new Error(`Finding ${finding.auditId} has an invalid duplicateOf`);
  }
  return {
    auditId: finding.auditId,
    title: boundedText(finding.title, 200),
    explanation: boundedText(finding.explanation, 5000),
    recommendation: boundedText(finding.recommendation, 5000),
    duplicateOf: finding.duplicateOf ?? null,
  };
}

async function githubRequest(path, { method = "GET", body } = {}) {
  const token = process.env.GITHUB_TOKEN;
  const apiUrl = process.env.GITHUB_API_URL ?? "https://api.github.com";
  if (!token) throw new Error("GITHUB_TOKEN is required");

  const response = await globalThis.fetch(`${apiUrl}${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": API_VERSION,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) {
    throw new Error(
      `GitHub API ${method} ${path} returned HTTP ${response.status}`,
    );
  }
  return response.status === 204 ? undefined : response.json();
}

async function listIssues(repository) {
  const issues = [];
  for (let page = 1; ; page += 1) {
    const batch = await githubRequest(
      `/repos/${repository}/issues?state=all&per_page=100&page=${page}`,
    );
    if (!Array.isArray(batch))
      throw new Error("GitHub issue list response was invalid");
    issues.push(...batch.filter((issue) => !issue.pull_request));
    if (batch.length < 100) return issues;
  }
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function prepareContext() {
  const repository = process.env.GITHUB_REPOSITORY;
  const mode = process.env.AUDIT_MODE ?? "live";
  const reportPath =
    process.env.LIGHTHOUSE_REPORT_PATH ?? "reports/lighthouse.report.json";
  if (!repository) throw new Error("GITHUB_REPOSITORY is required");
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  const issues = await listIssues(repository);
  const recentIssues = issues.slice(0, 100);
  const lighthouseIssues = issues.filter(
    (issue) =>
      /lighthouse|performance|accessibility|seo/i.test(
        `${issue.title}\n${issue.body ?? ""}`,
      ) || (issue.body ?? "").includes("<!-- lighthouse-audit-fingerprint:"),
  );
  const issueContext = [
    ...new Map(
      [...recentIssues, ...lighthouseIssues].map((issue) => [
        issue.number,
        issue,
      ]),
    ).values(),
  ];
  const existingIssues = issueContext.map(
    ({ number, title, body, state, html_url: url }) => ({
      number,
      title,
      body: (body ?? "").slice(0, 1000),
      state,
      url,
    }),
  );
  writeJson("reports/existing-lighthouse-issues.json", existingIssues);
  writeJson(
    "reports/lighthouse-agent-context.json",
    createAgentContext(report, existingIssues, mode),
  );
}

function createIssueBody({ finding, report, mode, fingerprint, runUrl }) {
  const trainingNotice =
    mode === "training"
      ? "> Учебная находка: это синтетический пример, не подтверждённый дефект приложения.\n\n"
      : "";
  const audit = report.audits[finding.auditId];
  const measured =
    mode === "training"
      ? "Synthetic score: 0 (educational fixture)"
      : `Lighthouse score: ${audit.score}`;

  return [
    trainingNotice.trimEnd(),
    `**Audit:** \`${finding.auditId}\``,
    `**URL:** ${report.requestedUrl}`,
    `**Evidence:** ${measured}`,
    "",
    finding.explanation,
    "",
    `**Suggested action:** ${finding.recommendation}`,
    "",
    `**Report and run logs:** ${runUrl}`,
    "",
    `<!-- lighthouse-audit-fingerprint:${fingerprint} -->`,
  ]
    .filter((line) => line !== "")
    .join("\n");
}

function appendSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) appendFileSync(summaryPath, `${markdown.trim()}\n`);
}

async function publishFindings() {
  const repository = process.env.GITHUB_REPOSITORY;
  const reportPath =
    process.env.LIGHTHOUSE_REPORT_PATH ?? "reports/lighthouse.report.json";
  const responsePath =
    process.env.OPENCODE_RESPONSE_PATH ?? "reports/agent-response.json";
  const mode = process.env.AUDIT_MODE ?? "live";
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  const output = parseAgentResponse(readFileSync(responsePath, "utf8"));
  if (!repository) throw new Error("GITHUB_REPOSITORY is required");
  if (!["live", "training"].includes(mode))
    throw new Error(`Unsupported audit mode: ${mode}`);
  if (output.findings.length > 10)
    throw new Error("OpenCode returned more than 10 findings");

  const findings = output.findings.map((finding) =>
    validateFinding(finding, report, mode),
  );
  const auditIssues = await listIssues(repository);
  const byFingerprint = readFingerprints(auditIssues);
  const issueNumbers = new Set(auditIssues.map(({ number }) => number));
  const runUrl = `${process.env.GITHUB_SERVER_URL ?? "https://github.com"}/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  const results = [];

  for (const finding of findings) {
    const fingerprint = makeFingerprint(report.requestedUrl, finding.auditId);
    const existing = findDuplicateIssue(finding, report, byFingerprint);
    if (existing) {
      results.push(
        `- Duplicate skipped: [#${existing.number} ${existing.title}](${existing.html_url})`,
      );
      continue;
    }
    if (finding.duplicateOf !== null) {
      if (!issueNumbers.has(finding.duplicateOf)) {
        throw new Error(
          `OpenCode marked unknown issue #${finding.duplicateOf} as duplicate`,
        );
      }
      const duplicate = auditIssues.find(
        ({ number }) => number === finding.duplicateOf,
      );
      results.push(
        `- Duplicate skipped: [#${duplicate.number} ${duplicate.title}](${duplicate.html_url})`,
      );
      continue;
    }

    const titlePrefix =
      mode === "training" ? "[Учебная находка] " : "[Lighthouse] ";
    const issue = await githubRequest(`/repos/${repository}/issues`, {
      method: "POST",
      body: {
        title: `${titlePrefix}${finding.title}`.slice(0, 250),
        body: createIssueBody({ finding, report, mode, fingerprint, runUrl }),
      },
    });
    byFingerprint.set(fingerprint, issue);
    results.push(
      `- Created [#${issue.number} ${issue.title}](${issue.html_url})`,
    );
  }

  const findingsSummary = results.length
    ? results.join("\n")
    : "- No actionable findings; no issue was created.";
  appendSummary(
    [
      "## Lighthouse audit",
      `- Mode: ${mode}`,
      `- URL: ${report.requestedUrl}`,
      `- Agent summary: ${boundedText(output.summary, 5000)}`,
      `- Run and report artifact: ${runUrl}`,
      "",
      findingsSummary,
    ].join("\n"),
  );
}

function extractOpenCodeResponse(inputPath, outputPath) {
  const raw = readFileSync(inputPath, "utf8").trim();
  const events = raw.startsWith("[")
    ? JSON.parse(raw)
    : raw
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => JSON.parse(line));
  const finalText = events.filter((event) => event?.type === "text").at(-1);
  const text = finalText?.part?.text ?? finalText?.text;
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("OpenCode returned no final text response");
  }
  parseAgentResponse(text);
  writeFileSync(outputPath, `${text.trim()}\n`);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "training-report") {
    const [url, path] = args;
    if (!url || !path) throw new Error("Usage: training-report <url> <path>");
    writeJson(path, createTrainingReport(url));
  } else if (command === "prepare-context") {
    await prepareContext();
  } else if (command === "extract-response") {
    const [inputPath, outputPath] = args;
    if (!inputPath || !outputPath)
      throw new Error("Usage: extract-response <input> <output>");
    extractOpenCodeResponse(inputPath, outputPath);
  } else if (command === "publish") {
    await publishFindings();
  } else {
    throw new Error(
      "Expected training-report, prepare-context, extract-response, or publish",
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error) => {
    globalThis.console.error(
      error instanceof Error ? error.message : "Lighthouse audit failed",
    );
    process.exitCode = 1;
  });
}
