import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseFm, checkCard, splitFrontmatter } from "../lib/ch8-validate.mjs";

const fm = (s) => splitFrontmatter(s).fm;

test("nested certs block is accepted and children not in map", () => {
  const { map, bad } = parseFm([
    "name: A",
    "certs:",
    "  claude_101: abc",
    "  mcp_intro: def",
    "cohort: 1",
  ]);
  assert.deepEqual(bad, []);
  assert.equal(map.certs, "");
  assert.equal(map.cohort, "1");
});

test("malformed top-level line still rejected", () => {
  const { bad } = parseFm(["name: A", "bad line", "cohort: 1"]);
  assert.deepEqual(bad, ["bad line"]);
});

test("malformed top-level line after nested block still rejected", () => {
  const { bad } = parseFm(["certs:", "  a: b", "- item"]);
  assert.deepEqual(bad, ["- item"]);
});

test("indented line without empty parent is rejected", () => {
  const { bad } = parseFm(["name: A", "  stray: x"]);
  assert.deepEqual(bad, ["  stray: x"]);
});

test("non-empty parent value does not allow children", () => {
  const { bad } = parseFm(["name: A", "skills: [x]", "  child: y"]);
  assert.deepEqual(bad, ["  child: y"]);
});

test("checkCard accepts card with nested certs", () => {
  const card = [
    "---",
    "name: Jane Doe",
    "github: jane-doe",
    "cohort: 1",
    "role: builder",
    "certs:",
    "  claude_101: abc123",
    "---",
    "",
  ].join("\n");
  assert.deepEqual(checkCard(card, "jane-doe", []), []);
});

test("checkCard still rejects bad github with nested certs", () => {
  const card = [
    "---",
    "name: Jane Doe",
    "github: someone-else",
    "cohort: 1",
    "certs:",
    "  claude_101: abc",
    "---",
  ].join("\n");
  const f = checkCard(card, "jane-doe", []);
  assert.ok(f.some((x) => x.startsWith("B4")), JSON.stringify(f));
});

test("real PR 434 card fixture passes", () => {
  const txt = readFileSync(new URL("./fixtures/wint-card.md", import.meta.url), "utf8");
  assert.ok(fm(txt));
  assert.deepEqual(checkCard(txt, "wint-theingi-aung", []), []);
});

import { checkPrDeadline, DEADLINE_UTC } from "../lib/ch8-validate.mjs";

test("deadline is end of 2026-12-13 AOE (UTC-12) = 2026-12-14T11:59Z", () => {
  assert.equal(DEADLINE_UTC, "2026-12-14T11:59:00Z");
});

test("PR created before deadline passes", () => {
  assert.deepEqual(checkPrDeadline("2026-12-14T11:58:59Z"), []);
});

test("PR created after deadline fails C6", () => {
  const f = checkPrDeadline("2026-12-14T12:00:00Z");
  assert.ok(f.some((x) => x.startsWith("C6")), JSON.stringify(f));
});

test("missing or invalid PR timestamp is a failure", () => {
  assert.ok(checkPrDeadline(undefined).length > 0);
  assert.ok(checkPrDeadline("not-a-date").length > 0);
});
