/**
 * @blast-radius/dashboard — Hono API + static frontend for browsing
 * BlastRadiusReports. Read-only against DataHub (via ReportSearchClient).
 */
import { join } from "node:path";
import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import type { Severity, BlastRadiusReport } from "@blast-radius/change-spec";
import { GmsReportSearchClient } from "./datahub-search.ts";
import { listReports, filterReports, getReportDetail, sortedAffected } from "./reports.ts";

const client = new GmsReportSearchClient();

const app = new Hono();

app.get("/api/reports", async (c) => {
  const severity = c.req.query("severity") as Severity | undefined;
  const status = c.req.query("status") as BlastRadiusReport["status"] | undefined;
  const all = await listReports(client);
  const filtered = filterReports(all, {
    severity: severity || undefined,
    status: status || undefined,
  });
  return c.json({ reports: filtered });
});

app.get("/api/reports/:urn", async (c) => {
  const urn = decodeURIComponent(c.req.param("urn"));
  const report = await getReportDetail(client, urn);
  if (!report) return c.json({ error: "Report not found" }, 404);
  return c.json({ report, affected: sortedAffected(report) });
});

// Resolve relative to this module, not process.cwd() — the workspace root
// scripts (and `bun test`) don't run from apps/dashboard.
const publicDir = join(import.meta.dir, "..", "public");
app.use("/*", serveStatic({ root: publicDir }));

const port = Number(process.env.PORT ?? 4300);

if (import.meta.main) {
  console.log(`Blast Radius dashboard: http://localhost:${port}`);
}

// Bun's runtime auto-serves a default export with a `.fetch` method when this
// file is the entrypoint — no explicit Bun.serve() call needed (and calling
// one alongside this default export would double-bind the port).
export default { fetch: app.fetch, port };
