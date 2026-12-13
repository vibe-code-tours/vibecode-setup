#!/usr/bin/env node
// Ch-8 blog-post validator. Zero dependencies, Node 22+.
// Rules: channels/docs/CH8_RULES.md (C1-C15 blog post, B1-B6 builder card).
// Used by: vibecode-setup/doctor.sh (fetched by pinned SHA) and the channels bot
// (copy kept in sync by a CI diff check).
//
// stdin  : JSON { github, filename, blog, card, otherCardGithubs?, today? }
//          blog  = blog markdown text (required)
//          card  = builder card markdown text (optional; omit = missing card)
//          otherCardGithubs = lowercased github values of OTHER cards on main (B6)
//          prCreatedAt = PR createdAt, ISO UTC from GitHub (required for deadline)
// stdout : one failure per line. Empty when all rules pass.
// exit   : 0 = pass, 1 = failures, 2 = bad input.

// Deadline = end of 2026-12-13 in AOE (UTC-12) = 2026-12-14 11:59 UTC.
// Frontmatter date is self-written and only checked against DEADLINE (day).
// The real cutoff uses the PR createdAt (GitHub server time, UTC).
export const DEADLINE = "2026-12-13";
export const DEADLINE_UTC = "2026-12-14T11:59:00Z";
const MIN_CHARS = 800;
const HANDLE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const SECRETS = [
  [/ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/, "GitHub token"],
  [/sk-ant-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{20,}/, "API key (sk-…)"],
  [/AKIA[0-9A-Z]{16}/, "AWS access key"],
  [/PRIVATE KEY-----/, "private key block"],
  [/\b(api[_-]?key|token|password|secret|master[_-]?key)\s*[:=]\s*\S{8,}/i, "secret assignment"],
];
const PLACEHOLDER = /your name|your-/i;

// Split leading frontmatter. Returns { fm: string[] | null, body: string }.
// Strict: line 1 must be "---", a closing "---" line must exist.
export function splitFrontmatter(text) {
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  if (lines[0]?.trim() !== "---") return { fm: null, body: text ?? "" };
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end < 0) return { fm: null, body: text ?? "" };
  return { fm: lines.slice(1, end), body: lines.slice(end + 1).join("\n") };
}

// Parse simple `key: value` lines. Returns { map, bad } where bad = lines not key: value.
// Flat `key: value` lines, plus indented children of an empty-valued top-level
// key (e.g. `certs:` block). Children are opaque: not validated, not in map.
export function parseFm(fmLines) {
  const map = {};
  const bad = [];
  let parent = null;
  for (const raw of fmLines) {
    if (!raw.trim()) continue;
    if (/^\s/.test(raw)) {
      if (!parent) bad.push(raw);
      continue;
    }
    const m = raw.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
    if (!m) { parent = null; bad.push(raw); continue; }
    map[m[1]] = m[2].trim();
    parent = m[2].trim() === "" ? m[1] : null;
  }
  return { map, bad };
}

const unquote = (v) => (v.startsWith('"') && v.endsWith('"') && v.length >= 2 ? v.slice(1, -1) : v);

// Remove fenced code blocks.
const stripCode = (s) => s.replace(/```[\s\S]*?```/g, "");

// Calendar-valid YYYY-MM-DD.
export function validDate(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}

// PR submission time must be on or before DEADLINE_UTC. prCreatedAt is GitHub's
// createdAt (server UTC), never the student's local clock.
export function checkPrDeadline(prCreatedAt) {
  const t = Date.parse(String(prCreatedAt ?? ""));
  if (Number.isNaN(t)) return ["C6 PR createdAt missing or invalid"];
  if (t > Date.parse(DEADLINE_UTC)) return [`C6 PR submitted after deadline ${DEADLINE_UTC}`];
  return [];
}

// Blog post rules C1-C15. Returns failure strings.
export function checkBlog(text, github, filename) {
  const f = [];
  const gh = String(github ?? "").toLowerCase();

  const { fm, body } = splitFrontmatter(text);
  if (!fm) return [...f, "C2 frontmatter block missing (--- ... --- at top)"];
  const { map, bad } = parseFm(fm);
  if (bad.length) f.push(`C2 frontmatter line not key: value — ${bad[0].trim()}`);

  if (!/^"[^"]+"$/.test(map.title ?? "") || unquote(map.title).trim() === "") f.push('C4 title: required (quoted, non-empty)');
  const lang = unquote(map.language ?? "");
  if (lang !== "en" && lang !== "my") f.push("C5 language: en or my");
  const date = unquote(map.date ?? "");
  if (!validDate(date)) f.push("C6 date: valid YYYY-MM-DD required");
  else if (date > DEADLINE) f.push(`C6 date after deadline ${DEADLINE}`);
  if (unquote(map.cohort ?? "") !== "1") f.push("C7 cohort: 1");
  const tagsMatch = (map.tags ?? "").match(/^\[(.*)\]$/);
  const tags = tagsMatch ? tagsMatch[1].split(",").map((t) => t.trim()).filter(Boolean) : [];
  if (tags.length < 1 || tags.length > 5) f.push("C8 tags: 1-5 inline list required");
  for (const k of ["demo", "repo"]) {
    if (map[k] !== undefined && unquote(map[k]) !== "" && !/^https:\/\//.test(unquote(map[k])))
      f.push(`C9 ${k}: must be https://`);
  }

  const code = stripCode(body);
  if (!/^##\s/m.test(code)) f.push("C10 needs at least one ## section (outside code)");
  if (/<!--/.test(code)) f.push("C11 remove template <!-- --> comments");
  const noAuto = code.replace(/<(https?:\/\/[^>\s]+|mailto:[^>\s]+)>/g, "");
  if (/<\/?[a-zA-Z][^>\n]*>/.test(noAuto)) f.push("C12 raw HTML not allowed");
  if (/\]\(\s*(javascript|data):/i.test(code)) f.push("C13 unsafe link scheme");
  for (const [re, label] of SECRETS) if (re.test(body)) f.push(`C14 possible ${label} — remove and rotate if real`);
  const chars = code.replace(/\s+/g, "").length;
  if (chars < MIN_CHARS) f.push(`C15 post too short (${chars} non-space chars, need ${MIN_CHARS}+)`);
  return f;
}

// Builder card rules B1-B6. card = null means missing (B1).
export function checkCard(card, github, otherCardGithubs = []) {
  const gh = String(github ?? "").toLowerCase();
  if (card == null) return [`B1 no builder card src/content/builders/${gh}.md in your PR`];
  const f = [];
  const { fm, body } = splitFrontmatter(card);
  void body;
  if (!fm) return ["B2 builder card: frontmatter missing or invalid"];
  const { map, bad } = parseFm(fm);
  if (bad.length) f.push(`B2 builder card frontmatter line not key: value — ${bad[0].trim()}`);
  const name = unquote(map.name ?? "");
  if (!name || PLACEHOLDER.test(name)) f.push("B3 builder name: put your real name");
  const cgh = unquote(map.github ?? "");
  if (!HANDLE.test(cgh)) f.push("B4 builder github: not a valid handle");
  else if (cgh.toLowerCase() !== gh) f.push(`B4 builder github must be ${gh}`);
  if (unquote(map.cohort ?? "") !== "1") f.push("B5 builder cohort: 1 required");
  if (otherCardGithubs.map((g) => String(g).toLowerCase()).includes(gh))
    f.push("B6 github already has a builder card on main");
  return f;
}

// Entry: read JSON from stdin, run blog + card rules, print, exit.
async function main() {
  let input;
  try {
    const raw = await new Promise((resolve, reject) => {
      let d = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (c) => (d += c));
      process.stdin.on("end", () => resolve(d));
      process.stdin.on("error", reject);
    });
    input = JSON.parse(raw);
  } catch (e) {
    process.stderr.write(`bad input: ${e.message}\n`);
    process.exit(2);
  }
  if (typeof input?.github !== "string" || typeof input?.filename !== "string" || typeof input?.blog !== "string") {
    process.stderr.write("bad input: need github, filename, blog (strings)\n");
    process.exit(2);
  }
  const failures = [
    ...checkPrDeadline(input.prCreatedAt),
    ...checkBlog(input.blog, input.github, input.filename),
    ...checkCard(input.card ?? null, input.github, input.otherCardGithubs ?? []),
  ];
  for (const f of failures) process.stdout.write(`${f}\n`);
  process.exit(failures.length ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
