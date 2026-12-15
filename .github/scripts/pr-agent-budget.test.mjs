import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import { countAttempts, isCountedRun, isOverBudget, main } from "./pr-agent-budget.mjs";

test("counts only command runs for the requested PR", () => {
  const runs = [
    { event: "issue_comment", display_title: "OpenCode PR #12 request", run_attempt: 1 },
    { event: "issue_comment", display_title: "OpenCode PR #12 comment", run_attempt: 1 },
    { event: "issue_comment", display_title: "OpenCode issue #12 request", run_attempt: 1 },
    { event: "issue_comment", display_title: "OpenCode PR #13 request", run_attempt: 1 },
    { event: "pull_request_review_comment", display_title: "OpenCode PR #12 request", run_attempt: 2 },
    { event: "issues", display_title: "OpenCode issue #12 auto-triage", run_attempt: 1 },
  ];

  assert.equal(countAttempts(runs, 12), 3);
});

test("does not count missing or invalid attempt metadata", () => {
  assert.equal(
    isCountedRun(
      { event: "issue_comment", display_title: "OpenCode PR #12 request" },
      12,
    ),
    false,
  );
});

test("a rerun consumes every recorded run attempt", () => {
  assert.equal(
    countAttempts(
      [{ event: "issue_comment", display_title: "OpenCode PR #12 request", run_attempt: 3 }],
      12,
    ),
    3,
  );
});

test("the configured limit allows the last attempt and blocks the next one", () => {
  assert.equal(isOverBudget(3, 3), false);
  assert.equal(isOverBudget(4, 3), true);
});

test("the budget check blocks the current request when three earlier attempts exist", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "pr-agent-budget-"));
  const outputPath = join(directory, "github-output");
  const environment = {
    GITHUB_TOKEN: process.env.GITHUB_TOKEN,
    GITHUB_API_URL: process.env.GITHUB_API_URL,
    GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY,
    PR_NUMBER: process.env.PR_NUMBER,
    GITHUB_RUN_ID: process.env.GITHUB_RUN_ID,
    GITHUB_RUN_ATTEMPT: process.env.GITHUB_RUN_ATTEMPT,
    MAX_PR_AGENT_ATTEMPTS: process.env.MAX_PR_AGENT_ATTEMPTS,
    GITHUB_OUTPUT: process.env.GITHUB_OUTPUT,
  };
  Object.assign(process.env, {
    GITHUB_TOKEN: "test-token",
    GITHUB_API_URL: "https://api.github.test",
    GITHUB_REPOSITORY: "owner/repo",
    PR_NUMBER: "12",
    GITHUB_RUN_ID: "99",
    GITHUB_RUN_ATTEMPT: "1",
    MAX_PR_AGENT_ATTEMPTS: "3",
    GITHUB_OUTPUT: outputPath,
  });
  t.mock.method(globalThis, "fetch", async () => new globalThis.Response(JSON.stringify({
    total_count: 3,
    workflow_runs: Array.from({ length: 3 }, () => ({
      event: "issue_comment",
      display_title: "OpenCode PR #12 request",
      run_attempt: 1,
    })),
  }), { status: 200 }));

  try {
    await main();
    assert.match(await readFile(outputPath, "utf8"), /attempts=4\nlimit=3\nexhausted=true/);
  } finally {
    for (const [key, value] of Object.entries(environment)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    await rm(directory, { recursive: true, force: true });
  }
});
