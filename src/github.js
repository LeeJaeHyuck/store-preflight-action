import { COMMENT_MARKER } from './constants.js';

/** @typedef {(url: string, init?: any) => Promise<any>} FetchLike */

/**
 * Create the StorePreflight PR comment, or update the one a previous run left (found via the hidden marker).
 * @param {{ fetchImpl?: FetchLike, token: string, apiUrl?: string, repository: string, issueNumber: number, body: string }} opts
 * @returns {Promise<'created'|'updated'>}
 */
export async function upsertPrComment({ fetchImpl = fetch, token, apiUrl = 'https://api.github.com', repository, issueNumber, body }) {
  const base = `${apiUrl}/repos/${repository}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'store-preflight-action',
    'Content-Type': 'application/json',
  };
  const call = async (url, init) => {
    const res = await fetchImpl(url, { ...init, headers });
    if (!res.ok) throw new Error(`GitHub API ${init?.method ?? 'GET'} ${url.replace(apiUrl, '')} failed with ${res.status}`);
    return res.json();
  };

  let existing = null;
  for (let page = 1; page <= 10 && !existing; page++) {
    const comments = await call(`${base}/issues/${issueNumber}/comments?per_page=100&page=${page}`);
    existing = comments.find((c) => typeof c.body === 'string' && c.body.includes(COMMENT_MARKER)) ?? null;
    if (comments.length < 100) break;
  }
  if (existing) {
    await call(`${base}/issues/comments/${existing.id}`, { method: 'PATCH', body: JSON.stringify({ body }) });
    return 'updated';
  }
  await call(`${base}/issues/${issueNumber}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
  return 'created';
}
