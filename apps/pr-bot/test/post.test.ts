import { describe, expect, test } from "bun:test";
import type { BlastRadiusReport } from "@blast-radius/change-spec";
import type { GitHubClient, PrComment, PrTarget } from "../src/github.ts";
import { postReportComment } from "../src/post.ts";
import { renderPrComment, COMMENT_MARKER } from "../src/render-comment.ts";

class FakeGitHubClient implements GitHubClient {
  comments: PrComment[] = [];
  private nextId = 1;
  createCalls = 0;
  updateCalls = 0;

  async listComments(_target: PrTarget): Promise<PrComment[]> {
    return this.comments;
  }
  async createComment(_target: PrTarget, body: string): Promise<number> {
    this.createCalls++;
    const id = this.nextId++;
    this.comments.push({ id, body });
    return id;
  }
  async updateComment(_target: PrTarget, commentId: number, body: string): Promise<void> {
    this.updateCalls++;
    const c = this.comments.find((c) => c.id === commentId);
    if (c) c.body = body;
  }
}

function makeReport(overrides: Partial<BlastRadiusReport> = {}): BlastRadiusReport {
  return {
    id: "blast-1",
    createdAt: "2026-07-24T00:00:00.000Z",
    changeSpec: {
      dataset: { platform: "snowflake", name: "order_entry_db.order_entry.orders", env: "PROD" },
      operations: [{ op: "rename_column", column: "order_total", newName: "order_amount" }],
      input: { kind: "sql", raw: "..." },
      warnings: [],
    },
    summary: { breaking: 1, needsReview: 1, safe: 1, totalDownstream: 3 },
    affected: [
      {
        urn: "urn:li:dataset:(tableau,ordermode,PROD)",
        name: "Order Mode",
        platform: "tableau",
        type: "DATASET",
        hops: 2,
        severity: "breaking",
        evidence: [{ kind: "stored-query", detail: "SUM(order_total)", sql: "SELECT SUM(order_total) FROM t" }],
        generatedFix: { strategy: "rewrite-sql", description: "rewrite it", patch: "SELECT SUM(order_amount) FROM t" },
      },
      {
        urn: "urn:li:dataset:(tableau,topcat,PROD)",
        name: "Top Product Category",
        platform: "tableau",
        type: "DATASET",
        hops: 2,
        severity: "needs-review",
        evidence: [],
      },
      {
        urn: "urn:li:dataset:(s3,archive,PROD)",
        name: "Archive",
        platform: "s3",
        type: "DATASET",
        hops: 3,
        severity: "safe",
        evidence: [],
      },
    ],
    status: "pending",
    ...overrides,
  };
}

const target: PrTarget = { owner: "acme", repo: "warehouse", prNumber: 42 };

describe("renderPrComment", () => {
  test("includes the marker, headline, summary, and per-asset evidence/fix", () => {
    const md = renderPrComment(makeReport());
    expect(md.startsWith(COMMENT_MARKER)).toBe(true);
    expect(md).toContain("1 breaking, 1 needs-review across 3 downstream");
    expect(md).toContain("| 1 | 1 | 1 | 3 |");
    expect(md).toContain("Order Mode");
    expect(md).toContain("SELECT SUM(order_total) FROM t");
    expect(md).toContain("SELECT SUM(order_amount) FROM t");
    expect(md).toContain("generated, not applied");
  });

  test("excludes safe assets from the detailed sections", () => {
    const md = renderPrComment(makeReport());
    expect(md).not.toContain("Archive");
  });

  test("caps detailed assets and notes the remainder", () => {
    const many = makeReport({
      summary: { breaking: 3, needsReview: 0, safe: 0, totalDownstream: 3 },
      affected: [1, 2, 3].map((n) => ({
        urn: `urn:li:dataset:(x,${n})`,
        name: `Asset ${n}`,
        platform: "tableau",
        type: "DATASET",
        hops: 1,
        severity: "breaking" as const,
        evidence: [{ kind: "lineage-path" as const, detail: "d" }],
      })),
    });
    const md = renderPrComment(many, { maxDetailed: 2 });
    expect(md).toContain("Asset 1");
    expect(md).toContain("Asset 2");
    expect(md).not.toContain("Asset 3");
    expect(md).toContain("...and 1 more affected asset");
  });

  test("reports a clean bill when nothing is breaking or needs-review", () => {
    const clean = makeReport({
      summary: { breaking: 0, needsReview: 0, safe: 1, totalDownstream: 1 },
      affected: [
        { urn: "x", name: "x", platform: "s3", type: "DATASET", hops: 1, severity: "safe", evidence: [] },
      ],
    });
    expect(renderPrComment(clean)).toContain("No breaking or needs-review consumers found");
  });
});

describe("postReportComment", () => {
  test("creates a new comment when the bot hasn't commented before", async () => {
    const gh = new FakeGitHubClient();
    const res = await postReportComment(makeReport(), gh, target);
    expect(res.action).toBe("created");
    expect(gh.createCalls).toBe(1);
    expect(gh.updateCalls).toBe(0);
    expect(res.url).toBe("https://github.com/acme/warehouse/pull/42");
  });

  test("updates the bot's own prior comment instead of creating a duplicate", async () => {
    const gh = new FakeGitHubClient();
    gh.comments.push({ id: 99, body: `${COMMENT_MARKER}\nold report body` });
    const res = await postReportComment(makeReport(), gh, target);
    expect(res.action).toBe("updated");
    expect(res.commentId).toBe(99);
    expect(gh.createCalls).toBe(0);
    expect(gh.updateCalls).toBe(1);
    expect(gh.comments[0]!.body).toContain("Order Mode");
  });

  test("ignores other comments without the marker (e.g. human comments)", async () => {
    const gh = new FakeGitHubClient();
    gh.comments.push({ id: 1, body: "LGTM, ship it!" });
    const res = await postReportComment(makeReport(), gh, target);
    expect(res.action).toBe("created");
    expect(gh.comments).toHaveLength(2);
  });
});
