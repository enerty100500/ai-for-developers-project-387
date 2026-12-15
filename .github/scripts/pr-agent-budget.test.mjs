import assert from "node:assert/strict";
import test from "node:test";
import { countAttempts, isCountedRun, isOverBudget } from "./pr-agent-budget.mjs";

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
