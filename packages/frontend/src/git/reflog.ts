/**
 * Reflog parsing and recovered-commit extraction.
 *
 * The reflog (`.git/logs/HEAD`, `.git/logs/refs/**`) is a local, append-only
 * journal of where a ref pointed over time. On an exposed `.git` it frequently
 * names commits that are unreachable from any current branch or tag — work that
 * was reset, rebased, amended or force-pushed away — which the ancestry walk
 * (`engine.log`, follows parent pointers from a tip) can never surface. Mining
 * it recovers those entry points.
 *
 * Input is untrusted: malformed lines are skipped, never thrown on.
 */
export const ZERO_OID = "0".repeat(40);

export type ReflogEntry = {
  oldOid: string;
  newOid: string;
  name: string;
  email: string;
  timestamp: number;
  timezone: string;
  message: string;
};

// "<40-hex old> <40-hex new> <name> <email> <unixtime> <tz>" (SHA-1 only).
const LINE =
  /^([0-9a-f]{40}) ([0-9a-f]{40}) (.*) <([^>]*)> (\d+) ([+-]\d{4})$/i;

/** Parse a reflog file, in file order (oldest first). Junk lines are dropped. */
export function parseReflog(text: string): ReflogEntry[] {
  const entries: ReflogEntry[] = [];
  for (const raw of text.split("\n")) {
    if (raw.trim() === "") continue;
    const tab = raw.indexOf("\t");
    const left = tab >= 0 ? raw.slice(0, tab) : raw;
    const message = tab >= 0 ? raw.slice(tab + 1) : "";
    const m = LINE.exec(left);
    if (!m) continue;
    entries.push({
      oldOid: m[1]!.toLowerCase(),
      newOid: m[2]!.toLowerCase(),
      name: m[3]!.trim(),
      email: m[4]!,
      timestamp: Number(m[5]),
      timezone: m[6]!,
      message,
    });
  }
  return entries;
}

export type RecoveredOid = { oid: string; live: boolean };

/**
 * Distinct non-zero oids mentioned by the reflog, newest-first, each labeled
 * `live` when it equals a current ref/HEAD tip (reachable now) or historical
 * otherwise (reflog-only — a likely-dangling recovery candidate). Full
 * ancestry reachability is deliberately NOT computed (it would read the whole
 * commit graph); tip membership is the cheap, lazy signal.
 */
export function collectRecovered(
  entries: ReflogEntry[],
  liveTips: Set<string>,
): RecoveredOid[] {
  const seen = new Set<string>();
  const out: RecoveredOid[] = [];
  // Reflog files are oldest-first; walk reversed so newest entries come first.
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i]!;
    for (const oid of [e.newOid, e.oldOid]) {
      if (oid === ZERO_OID || seen.has(oid)) continue;
      seen.add(oid);
      out.push({ oid, live: liveTips.has(oid) });
    }
  }
  return out;
}
