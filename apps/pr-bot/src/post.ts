/**
 * Post a BlastRadiusReport as a comment on a real GitHub PR — idempotently.
 * If the bot already commented on this PR (found via COMMENT_MARKER), the
 * existing comment is updated in place; otherwise a new one is created.
 * Never merges, approves, or closes the PR — comments only.
 */
import type { BlastRadiusReport } from "@blast-radius/change-spec";
import type { GitHubClient, PrTarget } from "./github.ts";
import { renderPrComment, COMMENT_MARKER, type RenderCommentOptions } from "./render-comment.ts";

export interface PostResult {
  commentId: number;
  action: "created" | "updated";
  url: string;
}

export async function postReportComment(
  report: BlastRadiusReport,
  client: GitHubClient,
  target: PrTarget,
  opts: RenderCommentOptions = {},
): Promise<PostResult> {
  const body = renderPrComment(report, opts);

  const existing = await client.listComments(target);
  const prior = existing.find((c) => c.body.includes(COMMENT_MARKER));

  const url = `https://github.com/${target.owner}/${target.repo}/pull/${target.prNumber}`;

  if (prior) {
    await client.updateComment(target, prior.id, body);
    return { commentId: prior.id, action: "updated", url };
  }
  const commentId = await client.createComment(target, body);
  return { commentId, action: "created", url };
}
