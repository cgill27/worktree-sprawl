// Unit tests for mods/worktree-sprawl/guards.js. Run from the package root: node tests/guards.test.mjs
// (Loads the module from source as a data: URL, so it works without a package.json "type": "module".)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const src = readFileSync(new URL("../mods/worktree-sprawl/guards.js", import.meta.url), "utf8");
const { chomp, nulRecords, readFind, readPhysical, PHYSICAL_SCRIPT, localEntries, readStatus, readWorktreeList, lockUnknown, freshState, removalDecision } =
  await import(`data:text/javascript,${encodeURIComponent(src)}`);

const ok = (stdout) => ({ code: 0, stdout, stderr: "" });
const failed = { code: 128, stdout: "", stderr: "fatal: not a git repository" };
const CLEAN = "# branch.oid abc\n# branch.head feature\n";

// NUL records: a newline stays inside its record; output cut short loses only the unfinished tail.
assert.deepEqual(nulRecords("a\0b\nc\0"), ["a", "b\nc"]);
assert.deepEqual(nulRecords("a\0b"), ["a"]);
assert.deepEqual(nulRecords(""), []);
assert.equal(chomp("/a \n"), "/a ");
assert.equal(chomp("/a\n\n"), "/a\n");

// find: a path containing a newline is one worktree, not two fragments.
assert.deepEqual(readFind(ok("/r/one/.git\0/r/two\nx/.git\0/r/three/.git\0")), { paths: ["/r/one", "/r/two\nx", "/r/three"], error: null });
assert.deepEqual(readFind(ok("")), { paths: [], error: null });
// find that prints paths and exits non-zero: the paths are kept and the root is still an error.
const partial = readFind({ code: 1, stdout: "/r/one/.git\0", stderr: "find: ‘/r/locked’: Permission denied\nmore" });
assert.deepEqual(partial.paths, ["/r/one"]);
assert.match(partial.error, /^Not fully read: find: ‘\/r\/locked’: Permission denied$/);
// Nothing printed: the error alone; a timeout or a find that couldn't start has no stderr.
assert.deepEqual(readFind({ code: 1, stdout: "", stderr: "find: ‘/gone’: No such file or directory" }), { paths: [], error: "find: ‘/gone’: No such file or directory" });
assert.deepEqual(readFind({ code: -1, stdout: "", stderr: "" }), { paths: [], error: "Not readable" });
assert.equal(readFind(null).error, "Not readable");

// Physical paths: one record per path, in order; an unresolved path is left out; a newline is kept.
assert.deepEqual([...readPhysical(["/a", "/gone", "/l\nk"], "/real/a\n\0\0/real/l\nk\n\0")], [["/a", "/real/a"], ["/l\nk", "/real/l\nk"]]);
assert.deepEqual([...readPhysical(["/a", "/b"], "/real/a\n\0/real")], [["/a", "/real/a"]]);
// The script itself, run by this machine's sh.
const out = execFileSync("/bin/sh", ["-c", PHYSICAL_SCRIPT, "sh", "/", "/nonexistent-worktree-sprawl", "/"], { encoding: "utf8" });
assert.deepEqual([...readPhysical(["/", "/nonexistent-worktree-sprawl", "/x"], out)], [["/", "/"], ["/x", "/"]]);

// Ignored files: build output doesn't count, anything else does; a newline in a name is one entry.
assert.deepEqual(localEntries("node_modules/\0.env\0sub/dist/\0a.log\0notes\nlocal.txt\0x.pyc\0"), [".env", "notes\nlocal.txt"]);
assert.deepEqual(localEntries(""), []);

// Status: git quotes a newline in a path, so entries are counted by line.
assert.deepEqual(readStatus('# branch.oid abc\n# branch.head feature\n# branch.upstream origin/feature\n# branch.ab +2 -1\n1 .M N... 100644 100644 100644 a b f.js\n? new.txt\n? "a\\nb"\n'),
  { branch: "feature", upstream: "origin/feature", ahead: 2, behind: 1, changed: 1, untracked: 2 });
assert.equal(readStatus("# branch.head (detached)\n").branch, null);

// git worktree list --porcelain: with -z a newline in a path stays in it; by line for an older git.
const z = readWorktreeList("worktree /repo\0HEAD abc\0branch refs/heads/main\0\0worktree /w\nt\0HEAD abc\0locked\0\0worktree /gone\0prunable gitdir file points to non-existent location\0\0", "\0", "/repo");
assert.deepEqual([...z.locked], ["/w\nt"]);
assert.deepEqual(z.stale, [{ repoRoot: "/repo", path: "/gone", reason: "gitdir file points to non-existent location" }]);
const nl = readWorktreeList("worktree /repo\nHEAD abc\n\nworktree /w\nHEAD abc\nlocked reason\n", "\n", "/repo");
assert.deepEqual([...nl.locked], ["/w"]);
assert.equal(z.byLine, false);
assert.equal(nl.byLine, true);
// Read by line, a worktree whose path (or physical path) has a newline has an unknown lock state:
// its record is split, so its lock is missed. Every other worktree, and every -z reading, is known.
const split = readWorktreeList("worktree /repo\nHEAD abc\n\nworktree /w\nt\nHEAD abc\nlocked\n", "\n", "/repo");
assert.equal(split.locked.has("/w\nt"), false);
assert.equal(lockUnknown(split, "/w\nt", "/w\nt"), true);
assert.equal(lockUnknown(split, "/link", "/real/w\nt"), true);
assert.equal(lockUnknown(split, "/w", "/w"), false);
assert.equal(lockUnknown(split, "/w", undefined), false);
assert.equal(lockUnknown(z, "/w\nt", "/w\nt"), false);
assert.equal(lockUnknown(null, "/w\nt"), false);

// Fresh state, then the decision. `shown` is what the confirmation listed for the worktree when the
// person chose to discard; without it nothing is discarded. Clean and readable: removed, never forced.
const NONE = { dirty: false, local: false }, DIRTY = { dirty: true, local: false }, LOCAL = { dirty: false, local: true }, BOTH = { dirty: true, local: true };
const cleanNow = freshState(ok(CLEAN), ok("node_modules/\0"));
for (const shown of [undefined, null, NONE, DIRTY, LOCAL, BOTH]) assert.deepEqual(removalDecision(cleanNow, shown), { skip: null, force: false });
// An ignored file that appeared after the confirmation: skipped unless local files were shown for it.
const gainedEnv = freshState(ok(CLEAN), ok("node_modules/\0.env\0"));
assert.deepEqual(gainedEnv, { statusKnown: true, dirty: false, localKnown: true, localFiles: 1 });
for (const shown of [undefined, NONE, DIRTY]) assert.deepEqual(removalDecision(gainedEnv, shown), { skip: "it now has local files", force: false });
for (const shown of [LOCAL, BOTH]) assert.deepEqual(removalDecision(gainedEnv, shown), { skip: null, force: false });
// Changes that appeared after the confirmation: skipped, also in a "discard" batch where this
// worktree was listed as clean or with local files only. Forced only when it showed changes.
const gainedChange = freshState(ok(`${CLEAN}? new.txt\n`), ok(""));
for (const shown of [undefined, null, NONE, LOCAL]) assert.deepEqual(removalDecision(gainedChange, shown), { skip: "it now has uncommitted changes", force: false });
for (const shown of [DIRTY, BOTH]) assert.deepEqual(removalDecision(gainedChange, shown), { skip: null, force: true });
// Showed changes, has changes and (new) local files now: the local files were never shown.
const changeAndEnv = freshState(ok(`${CLEAN}? new.txt\n`), ok(".env\0"));
assert.deepEqual(removalDecision(changeAndEnv, DIRTY), { skip: "it now has local files", force: false });
assert.deepEqual(removalDecision(changeAndEnv, BOTH), { skip: null, force: true });
// Showed changes, clean by now: no --force.
assert.equal(removalDecision(freshState(ok(CLEAN), ok("")), DIRTY).force, false);
// A failed fresh check is never a removal: status unreadable skips whatever was shown …
assert.deepEqual(removalDecision(freshState(failed, ok("")), undefined), { skip: "could not read its git state", force: false });
assert.deepEqual(removalDecision(freshState(failed, ok("")), BOTH), { skip: "could not read its git state", force: false });
assert.deepEqual(removalDecision(freshState({ code: -1, stdout: `${CLEAN}`, stderr: "timed out" }, ok("")), undefined).skip, "could not read its git state");
assert.equal(removalDecision(null, undefined).skip, "could not read its git state");
assert.equal(removalDecision(undefined, BOTH).skip, "could not read its git state");
// … and so does an unlistable ignored-file set, also when local files were shown and discarded
// (a list that was unreadable at scan time shows as "local files" too), and never with --force.
for (const shown of [undefined, NONE, DIRTY, LOCAL, BOTH]) assert.deepEqual(removalDecision(freshState(ok(CLEAN), failed), shown), { skip: "could not list its ignored files", force: false });
assert.deepEqual(removalDecision(freshState(ok(`${CLEAN}? new.txt\n`), failed), BOTH), { skip: "could not list its ignored files", force: false });

// The same two git reads main.js makes (worktreeState), against a throwaway worktree whose folder
// name has a newline: clean at first, then an ignored .env appears, then an untracked file.
const tmp = mkdtempSync(join(tmpdir(), "wts-guards-"));
try {
  const repo = join(tmp, "repo"), wt = join(tmp, "w\nt");
  const git = (cwd, ...args) => spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  const run = (cwd, ...args) => { const r = git(cwd, ...args); assert.equal(r.status, 0, r.stderr); return r; };
  run(tmp, "init", "-q", repo);
  writeFileSync(join(repo, ".gitignore"), ".env\nnode_modules/\n");
  run(repo, "add", ".gitignore");
  run(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "init");
  run(repo, "worktree", "add", "-q", wt, "-b", "side");
  const read = (path) => {
    const res = (r) => ({ code: r.status, stdout: r.stdout, stderr: r.stderr });
    return freshState(
      res(git(path, "status", "--porcelain=v2", "--branch", "--untracked-files=normal")),
      res(git(path, "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory", "--no-empty-directory")));
  };
  assert.deepEqual(removalDecision(read(wt)), { skip: null, force: false });
  writeFileSync(join(wt, ".env"), "SECRET=1\n");
  assert.deepEqual(removalDecision(read(wt)), { skip: "it now has local files", force: false });
  assert.deepEqual(removalDecision(read(wt), LOCAL), { skip: null, force: false });
  writeFileSync(join(wt, "new\nfile.txt"), "x");
  assert.deepEqual(removalDecision(read(wt)), { skip: "it now has uncommitted changes", force: false });
  // Listed with local files only when "discard" was clicked: the new change is not covered.
  assert.deepEqual(removalDecision(read(wt), LOCAL), { skip: "it now has uncommitted changes", force: false });
  assert.deepEqual(removalDecision(read(wt), BOTH), { skip: null, force: true });
  // A folder git can't read: unknown, so never removed.
  assert.equal(removalDecision(read(join(tmp, "missing")), BOTH).skip, "could not read its git state");
  // git's own list keeps the newline with -z, and find's with -print0.
  const list = readWorktreeList(run(repo, "worktree", "list", "--porcelain", "-z").stdout, "\0", repo);
  run(repo, "worktree", "lock", wt);
  assert.deepEqual([...readWorktreeList(run(repo, "worktree", "list", "--porcelain", "-z").stdout, "\0", repo).locked], [wt]);
  assert.equal(list.locked.size, 0);
  const found = spawnSync("find", ["-H", tmp, "-maxdepth", "5", "-name", ".git", "-type", "f", "-print0"], { encoding: "utf8" });
  assert.deepEqual(readFind({ code: found.status, stdout: found.stdout, stderr: found.stderr }), { paths: [wt], error: null });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log("all guards tests passed");
