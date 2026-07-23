/**
 * @blast-radius/pr-bot — format a BlastRadiusReport as a GitHub PR comment and
 * post it to a real PR (idempotently — updates its own prior comment rather
 * than piling up duplicates). Comments only: never merges, approves, or closes.
 */
export {
  type GitHubClient,
  type GitHubRestOptions,
  type PrComment,
  type PrTarget,
  GitHubRestClient,
} from "./github.ts";
export { renderPrComment, COMMENT_MARKER, type RenderCommentOptions } from "./render-comment.ts";
export { postReportComment, type PostResult } from "./post.ts";
