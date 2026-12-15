import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const COMMENT_EVENTS = new Set(["issue_comment", "pull_request_review_comment"]);

export function isCountedRun(run, pullNumber) {
  return (
    COMMENT_EVENTS.has(run.event) &&
    run.display_title === `OpenCode PR #${pullNumber} request` &&
    Number.isInteger(run.run_attempt) &&
    run.run_attempt > 0
  );
}

export function countAttempts(runs, pullNumber) {
  return runs
    .filter((run) => isCountedRun(run, pullNumber))
    .reduce((total, run) => total + run.run_attempt, 0);
}

export function isOverBudget(attempts, limit) {
  return attempts > limit;
}

async function readAllRuns({ apiUrl, repository, token }) {
  const runs = [];
  let page = 1;
  let totalCount = Number.POSITIVE_INFINITY;

  while (runs.length < totalCount) {
    const url = new globalThis.URL(
      `${apiUrl}/repos/${repository}/actions/workflows/opencode.yml/runs`,
    );
    url.searchParams.set("per_page", "100");
    url.searchParams.set("page", String(page));

    const response = await globalThis.fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
    if (!response.ok) {
      throw new Error(`Actions run history returned HTTP ${response.status}`);
    }

    const result = await response.json();
    if (!Array.isArray(result.workflow_runs)) {
      throw new Error("Actions run history did not contain workflow_runs");
    }
    if (page === 1) {
      totalCount = result.total_count;
    }
    if (result.workflow_runs.length === 0) {
      break;
    }
    runs.push(...result.workflow_runs);
    page += 1;
  }

  return runs;
}

function writeOutput(path, values) {
  appendFileSync(
    path,
    `${Object.entries(values)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n")}\n`,
  );
}

export async function main() {
  const token = process.env.GITHUB_TOKEN;
  const apiUrl = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const repository = process.env.GITHUB_REPOSITORY;
  const pullNumber = Number(process.env.PR_NUMBER);
  const currentRunId = Number(process.env.GITHUB_RUN_ID);
  const currentRunAttempt = Number(process.env.GITHUB_RUN_ATTEMPT);
  const limit = Number(process.env.MAX_PR_AGENT_ATTEMPTS ?? 3);
  const outputPath = process.env.GITHUB_OUTPUT;

  if (
    !token ||
    !repository ||
    !Number.isInteger(pullNumber) ||
    pullNumber <= 0 ||
    !Number.isInteger(currentRunId) ||
    !Number.isInteger(currentRunAttempt) ||
    !Number.isInteger(limit) ||
    !outputPath
  ) {
    throw new Error("Missing or invalid PR agent budget environment");
  }

  const runs = await readAllRuns({ apiUrl, repository, token });
  let attempts = countAttempts(runs, pullNumber);
  const currentRunIsListed = runs.some(
    (run) =>
      Number(run.id) === currentRunId && isCountedRun(run, pullNumber),
  );

  // The run can start before it appears in the paginated Actions API response.
  if (!currentRunIsListed) {
    attempts += currentRunAttempt;
  }

  const exhausted = isOverBudget(attempts, limit);
  writeOutput(outputPath, {
    attempts,
    limit,
    exhausted,
  });
  globalThis.console.log(
    `PR #${pullNumber}: ${attempts}/${limit} agent request attempts; exhausted=${exhausted}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    globalThis.console.error(error instanceof Error ? error.message : "Budget check failed");
    process.exitCode = 1;
  });
}
