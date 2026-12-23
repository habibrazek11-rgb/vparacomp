import { describe, expect, it } from "vitest";
import { explainDbError } from "@/lib/db/diagnose";

describe("explainDbError", () => {
  it("names a local DATABASE_URL", () => expect(explainDbError("connect ECONNREFUSED 127.0.0.1:5433")).toMatch(/127\.0\.0\.1/));
  it("names a refused password without echoing it", () => expect(explainDbError("password authentication failed for user \"neondb_owner\"")).not.toMatch(/neondb_owner/));
  it("names a missing database", () => expect(explainDbError('database "x" does not exist')).toMatch(/vparacomp/));
  it("stays silent on unknown errors", () => expect(explainDbError("something else")).toBeNull());
});
