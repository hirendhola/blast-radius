/**
 * GitHubClient — the mutation surface the PR bot depends on. Real impl calls
 * the GitHub REST API directly (plain fetch, no SDK dependency); tests inject
 * a fake so posting logic is verified offline.
 *
 * Scope is deliberately narrow: read + write PR (issue) comments only. Never
 * merges, approves, or closes anything.
 */

export interface PrComment {
  id: number;
  body: string;
}

export interface PrTarget {
  owner: string;
  repo: string;
  /** The PR number (GitHub treats PR comments as issue comments on this number). */
  prNumber: number;
}

export interface GitHubClient {
  /** All comments on the PR (single page is fine for a bot's own comments). */
  listComments(target: PrTarget): Promise<PrComment[]>;
  /** Create a new comment; returns its id. */
  createComment(target: PrTarget, body: string): Promise<number>;
  /** Overwrite an existing comment's body. */
  updateComment(target: PrTarget, commentId: number, body: string): Promise<void>;
}

export interface GitHubRestOptions {
  /** Personal Access Token / installation token. Falls back to GITHUB_TOKEN. */
  token?: string;
  /** API base, override for GitHub Enterprise. Default https://api.github.com. */
  apiUrl?: string;
  fetchImpl?: typeof fetch;
}

/** Real GitHub REST implementation. Comments live under the Issues API for PRs. */
export class GitHubRestClient implements GitHubClient {
  private readonly token: string | undefined;
  private readonly apiUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: GitHubRestOptions = {}) {
    this.token = opts.token ?? process.env.GITHUB_TOKEN;
    this.apiUrl = (opts.apiUrl ?? "https://api.github.com").replace(/\/$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!this.token) throw new Error("GITHUB_TOKEN is not set and no token was provided.");
    const res = await this.fetchImpl(`${this.apiUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        ...init.headers,
      },
    });
    if (!res.ok) {
      throw new Error(`GitHub API ${init.method ?? "GET"} ${path} -> ${res.status}: ${await res.text()}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  async listComments(target: PrTarget): Promise<PrComment[]> {
    type Raw = { id: number; body: string | null };
    const all: PrComment[] = [];
    for (let page = 1; ; page++) {
      const batch = await this.req<Raw[]>(
        `/repos/${target.owner}/${target.repo}/issues/${target.prNumber}/comments?per_page=100&page=${page}`,
      );
      all.push(...batch.map((c) => ({ id: c.id, body: c.body ?? "" })));
      if (batch.length < 100) break;
    }
    return all;
  }

  async createComment(target: PrTarget, body: string): Promise<number> {
    type Raw = { id: number };
    const res = await this.req<Raw>(
      `/repos/${target.owner}/${target.repo}/issues/${target.prNumber}/comments`,
      { method: "POST", body: JSON.stringify({ body }) },
    );
    return res.id;
  }

  async updateComment(target: PrTarget, commentId: number, body: string): Promise<void> {
    await this.req<unknown>(`/repos/${target.owner}/${target.repo}/issues/comments/${commentId}`, {
      method: "PATCH",
      body: JSON.stringify({ body }),
    });
  }
}
