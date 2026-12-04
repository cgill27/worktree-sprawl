// Reading program output and deciding what is safe to act on. Pure: no Herdr imports.
// Paths may contain newlines, so every list of paths is read NUL-separated.

// Ignored entries that tools recreate; anything else ignored (.env, local config) is "local files".
export const REGENERABLE = new Set(["node_modules", "dist", "build", "out", "target", ".next", ".nuxt", ".turbo", ".cache",
  "coverage", ".terraform", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".gradle",
  "bin", "obj", ".DS_Store", ".idea", ".vscode", "tmp", ".parcel-cache", ".svelte-kit", ".angular", "vendor"]);

const firstLine = (s) => String(s ?? "").trim().split("\n")[0] ?? "";

/** Without the one newline a program ends its output with; other whitespace belongs to the path. */
export const chomp = (s) => { const v = String(s ?? ""); return v.endsWith("\n") ? v.slice(0, -1) : v; };

/** The NUL-terminated records of `stdout`. An unterminated tail (output cut short) is dropped. */
export const nulRecords = (stdout) => String(stdout ?? "").split("\0").slice(0, -1);

/**
 * What one root's `find … -name .git -type f -print0` gave: { paths, error }. `paths` are the worktree
 * folders it printed. `error` is null only when find exited 0: any other exit (an unreadable
 * subfolder, a timeout) means folders may be missing, whatever it printed before.
 */
export function readFind(result) {
  const paths = nulRecords(result?.stdout).filter((p) => p.endsWith("/.git")).map((p) => p.slice(0, -5));
  if (result?.code === 0) return { paths, error: null };
  const why = firstLine(result?.stderr) || "Not readable";
  return { paths, error: paths.length ? `Not fully read: ${why}` : why };
}

/**
 * path -> physical path, from the output of PHYSICAL_SCRIPT run on `paths`: per path, `pwd -P`'s
 * line (or nothing when it can't be entered) and then a NUL. Unresolved paths are left out.
 */
export function readPhysical(paths, stdout) {
  const records = nulRecords(stdout);
  const out = new Map();
  paths.forEach((p, i) => { const v = chomp(records[i]); if (v) out.set(p, v); });
  return out;
}
export const PHYSICAL_SCRIPT = 'for p in "$@"; do (cd -- "$p" 2>/dev/null && pwd -P); printf \'\\0\'; done';

/** Ignored entries that count as local files, from `git ls-files --others --ignored … -z`. */
export function localEntries(stdout) {
  return nulRecords(stdout).filter(Boolean).filter((entry) => {
    const name = entry.replace(/\/$/, "").split("/").pop();
    return !REGENERABLE.has(name) && !/\.(pyc|log)$/.test(name);
  });
}

/**
 * Branch and change counts from `git status --porcelain=v2 --branch`. Read by line, without -z:
 * only the entries are counted, and git quotes a newline inside a path there.
 */
export function readStatus(stdout) {
  let branch = null, upstream = null, ahead = 0, behind = 0, changed = 0, untracked = 0;
  for (const line of String(stdout ?? "").split("\n")) {
    if (line.startsWith("# branch.head ")) { const b = line.slice(14); branch = b === "(detached)" ? null : b; }
    else if (line.startsWith("# branch.upstream ")) upstream = line.slice(18);
    else if (line.startsWith("# branch.ab ")) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      if (m) { ahead = Number(m[1]); behind = Number(m[2]); }
    } else if (line.startsWith("? ")) untracked += 1;
    else if (/^[12u] /.test(line)) changed += 1;
  }
  return { branch, upstream, ahead, behind, changed, untracked };
}

/**
 * Locked and prunable records from `git worktree list --porcelain`. `sep` is "\0" for output made
 * with -z (git 2.36+), "\n" without.
 */
export function readWorktreeList(stdout, sep, repoRoot) {
  const locked = new Set();
  const stale = [];
  let current = null;
  for (const line of `${stdout ?? ""}${sep}`.split(sep)) {
    if (line.startsWith("worktree ")) current = { path: line.slice(9) };
    else if (line === "" && current) current = null;
    else if (current && line.startsWith("locked")) locked.add(current.path);
    else if (current && line.startsWith("prunable")) stale.push({ repoRoot, path: current.path, reason: line.slice(9) });
  }
  return { locked, stale, byLine: sep !== "\0" };
}

/**
 * Whether a worktree's lock state can't be told from `rec` (a readWorktreeList result): the by-line
 * form (git older than 2.36) can't represent a path containing a newline, so a lock on such a
 * worktree could be missed. `paths` are the worktree's path and its physical path.
 */
export const lockUnknown = (rec, ...paths) => Boolean(rec?.byLine) && paths.some((p) => String(p ?? "").includes("\n"));

/**
 * A worktree's state as read just now, from the results ({ code, stdout }) of git status and of the
 * ignored-files listing: { statusKnown, dirty, localKnown, localFiles }. A command that failed
 * leaves its part unknown; nothing is assumed clean.
 */
export function freshState(status, ignored) {
  const statusKnown = status?.code === 0;
  const localKnown = ignored?.code === 0;
  const counts = readStatus(statusKnown ? status.stdout : "");
  return {
    statusKnown,
    dirty: counts.changed + counts.untracked > 0,
    localKnown,
    localFiles: localKnown ? localEntries(ignored.stdout).length : 0,
  };
}

/**
 * Whether a worktree may be removed, given its fresh state and what the person chose to discard for
 * it: { skip, force }. `shown` is what the confirmation they clicked listed for this worktree,
 * { dirty, local }, when they chose to discard; null (or nothing listed) discards nothing.
 * The choice covers only what was shown: changes or local files that were not listed and exist now
 * skip it. `skip` is the reason to leave it alone, or null. `force` (git worktree remove --force)
 * only when it showed uncommitted changes and has them now.
 * Unknown state is never removed: both the changes and the ignored files must be readable right
 * now, whatever was shown. (A worktree is also shown "with local files" when its list could not be
 * read at scan time; discarding those must not delete files nobody could name.)
 */
export function removalDecision(fresh, shown) {
  const none = { skip: null, force: false };
  if (!fresh || !fresh.statusKnown) return { ...none, skip: "could not read its git state" };
  if (fresh.dirty && !shown?.dirty) return { ...none, skip: "it now has uncommitted changes" };
  if (!fresh.localKnown) return { ...none, skip: "could not list its ignored files" };
  if (fresh.localFiles > 0 && !shown?.local) return { ...none, skip: "it now has local files" };
  return { skip: null, force: fresh.dirty };
}
