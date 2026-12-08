import { describe, expect, it } from "vitest";

import { collectRecovered, parseReflog, ZERO_OID } from "../../../packages/frontend/src/git/reflog";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);

// Real git reflog lines: "<old> <new> <name> <email> <unixtime> <tz>\t<message>".
const LOG = [
  `${ZERO_OID} ${A} Alice Smith <alice@example.com> 1700000000 +0000\tcommit (initial): first`,
  `${A} ${B} Alice Smith <alice@example.com> 1700000100 +0200\tcommit: second`,
  `${B} ${C} Bob <bob@x> 1700000200 -0500\treset: moving to HEAD~1`,
].join("\n");

describe("parseReflog", () => {
  it("parses each entry's old/new oids, identity, time and message", () => {
    const entries = parseReflog(LOG + "\n");
    expect(entries).toHaveLength(3);
    expect(entries[0]).toEqual({
      oldOid: ZERO_OID,
      newOid: A,
      name: "Alice Smith",
      email: "alice@example.com",
      timestamp: 1700000000,
      timezone: "+0000",
      message: "commit (initial): first",
    });
    expect(entries[2]!.oldOid).toBe(B);
    expect(entries[2]!.newOid).toBe(C);
    expect(entries[2]!.message).toBe("reset: moving to HEAD~1");
  });

  it("tolerates blank and malformed lines (untrusted input)", () => {
    const entries = parseReflog(`\nnot a reflog line\n${A} ${B} N <e> 1 +0000\tx\n`);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.newOid).toBe(B);
  });
});

describe("collectRecovered", () => {
  it("returns distinct non-zero oids, newest-first, labeled live vs historical", () => {
    const entries = parseReflog(LOG);
    const recovered = collectRecovered(entries, new Set([C])); // C is the current tip
    // Newest entry first (reset B->C), then B, then A; zero oid excluded.
    expect(recovered.map((r) => r.oid)).toEqual([C, B, A]);
    expect(recovered.find((r) => r.oid === C)!.live).toBe(true);
    expect(recovered.find((r) => r.oid === A)!.live).toBe(false); // historical/dangling
  });
});
