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

test("PR in late window passes checkPrDeadline", () => {
  assert.deepEqual(checkPrDeadline("2026-12-14T12:00:00Z"), []);
  assert.deepEqual(checkPrDeadline("2026-12-21T11:59:00Z"), []);
});

test("PR after late window fails C6 closed", () => {
  assert.deepEqual(checkPrDeadline("2026-12-21T11:59:01Z"), ["C6 submissions closed 2026-12-21T11:59:00Z"]);
});

test("missing or invalid PR timestamp is a failure", () => {
  assert.ok(checkPrDeadline(undefined).length > 0);
  assert.ok(checkPrDeadline("not-a-date").length > 0);
});

import { spawnSync } from "node:child_process";
import { ch8Timing, checkBlog, LATE_DEADLINE, LATE_DEADLINE_UTC } from "../lib/ch8-validate.mjs";

test("late constants", () => {
  assert.equal(LATE_DEADLINE, "2026-12-20");
  assert.equal(LATE_DEADLINE_UTC, "2026-12-21T11:59:00Z");
});

test("ch8Timing boundaries", () => {
  assert.equal(ch8Timing("2026-12-14T11:59:00Z"), "ontime");
  assert.equal(ch8Timing("2026-12-14T11:59:01Z"), "late");
  assert.equal(ch8Timing("2026-12-21T11:59:00Z"), "late");
  assert.equal(ch8Timing("2026-12-21T11:59:01Z"), "closed");
  assert.equal(ch8Timing(undefined), "invalid");
  assert.equal(ch8Timing("x"), "invalid");
});

const post = (date) => [
  "---", 'title: "T"', "language: en", `date: ${date}`, "cohort: 1", "tags: [a]", "---",
  "## Section", "word ".repeat(400),
].join("\n");

test("checkBlog late accepts 2026-12-20, rejects 2026-12-21", () => {
  assert.deepEqual(checkBlog(post("2026-12-20"), "x", "x-a.md", { late: true }), []);
  const f = checkBlog(post("2026-12-21"), "x", "x-a.md", { late: true });
  assert.ok(f.includes("C6 date after deadline 2026-12-20"), JSON.stringify(f));
});

test("checkBlog on time keeps 2026-12-13 limit", () => {
  assert.deepEqual(checkBlog(post("2026-12-13"), "x", "x-a.md"), []);
  assert.deepEqual(checkBlog(post("2026-12-14"), "x", "x-a.md"), ["C6 date after deadline 2026-12-13"]);
});

const cli = (date, prCreatedAt) => spawnSync("node", [new URL("../lib/ch8-validate.mjs", import.meta.url).pathname], {
  input: JSON.stringify({ github: "x", filename: "x-a.md", blog: post(date), prCreatedAt }),
  encoding: "utf8",
});

test("CLI: late PR + valid post prints LATE, exit 0", () => {
  const r = cli("2026-12-20", "2026-12-15T00:00:00Z");
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "LATE\n");
});

test("CLI: on-time prints nothing, exit 0", () => {
  const r = cli("2026-12-13", "2026-12-14T11:59:00Z");
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

test("CLI: closed PR fails", () => {
  const r = cli("2026-12-20", "2026-12-22T00:00:00Z");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /C6 submissions closed 2026-12-21T11:59:00Z/);
});

test("CLI: late PR with bad post prints failures, not LATE", () => {
  const r = cli("2026-12-21", "2026-12-15T00:00:00Z");
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stdout, /LATE\n/);
});
