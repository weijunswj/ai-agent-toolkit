'use strict';

// GitHub reads shared by the source-watch notifier (SOURCE-LOCK locks) and its advisory targets:
// the latest commit on a ref, and the latest commit on a ref that touched one path.
// Read-only GET requests; nothing here writes to GitHub.

const http = require('node:http');
const https = require('node:https');

const githubApiBaseUrl = 'https://api.github.com';
const fullCommitShaPattern = /^[0-9a-f]{40}$/i;

class SourceWatchHttpRequest {
  #url; #headers; #chunks = [];
  constructor(url, headers = {}) { this.#url = url; this.#headers = headers; }
  run() {
    const url = this.#url;
    const client = url.protocol === 'http:' ? http : https;
    return new Promise((resolve, reject) => {
      const request = client.request(url, {
        method: 'GET',
        headers: {
          accept: 'application/vnd.github+json',
          'user-agent': 'ai-agent-toolkit-source-watch',
          ...this.#headers
        }
      }, (response) => {
        response.on('data', (chunk) => this.#chunks.push(chunk));
        response.on('end', () => {
          const body = Buffer.concat(this.#chunks).toString('utf8');
          if (response.statusCode < 200 || response.statusCode >= 300) {
            reject(new Error(`GitHub API request failed (${response.statusCode}): ${body.slice(0, 500)}`));
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch (error) {
            reject(new Error(`GitHub API returned invalid JSON: ${error.message}`));
          }
        });
      });
      request.on('error', reject);
      request.end();
    });
  }
}

function requestJson(url, headers = {}) { return new SourceWatchHttpRequest(url, headers).run(); }

function parseGitHubRepo(sourceRepo) {
  if (typeof sourceRepo !== 'string' || !sourceRepo.trim()) {
    throw new Error('source_repo must be a non-empty GitHub owner/repo value');
  }
  let value = sourceRepo.trim();
  value = value.replace(/^https:\/\/github\.com\//i, '').replace(/^git@github\.com:/i, '');
  // Trailing slashes come off before the .git suffix, so `name.git/` is the plain name, as GitHub reads it.
  value = value.replace(/\/+$/, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  const parts = value.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`Unsupported GitHub source_repo: ${sourceRepo}`);
  }
  return { owner: parts[0], repo: parts[1] };
}

function githubApiBase(env = process.env) {
  return (env.SOURCE_WATCH_GITHUB_API_BASE_URL || env.GITHUB_API_URL || githubApiBaseUrl).replace(/\/+$/, '');
}

function requestHeaders(env, userAgent) {
  const headers = {};
  if (userAgent) headers['user-agent'] = userAgent;
  if (env.GITHUB_TOKEN) headers.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  return headers;
}

function repoUrl(env, repo, suffix) {
  const { owner, repo: name } = parseGitHubRepo(repo);
  return new URL(`${githubApiBase(env)}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${suffix}`);
}

// The commit at the tip of `ref` (a branch, tag or SHA).
async function latestCommitOnRef({ repo, ref, label, userAgent }, env = process.env) {
  const url = repoUrl(env, repo, `commits/${encodeURIComponent(ref)}`);
  const response = await requestJson(url, requestHeaders(env, userAgent));
  if (!response || typeof response.sha !== 'string' || !fullCommitShaPattern.test(response.sha)) {
    throw new Error(`GitHub API response for ${label} did not include a full commit SHA`);
  }
  return response.sha;
}

// The newest commit reachable from `ref` that touched `path`. A path with no history on the
// ref (never there, or a typo) fails the run. A moved or deleted folder keeps its history, so
// its removal commit comes back as the newest change and raises a notice.
async function latestCommitForPath(query, env = process.env) {
  const sha = await latestCommitForPathIfAny(query, env);
  if (sha === null) throw new Error(`GitHub API response for ${query.label} returned no commits for ${query.path}`);
  return sha;
}

// The same read, but null when `path` has no history on `ref` (it did not exist there yet).
async function latestCommitForPathIfAny({ repo, ref, path, label, userAgent }, env = process.env) {
  const url = repoUrl(env, repo, 'commits');
  url.searchParams.set('sha', ref);
  url.searchParams.set('path', path);
  url.searchParams.set('per_page', '1');
  const response = await requestJson(url, requestHeaders(env, userAgent));
  if (!Array.isArray(response)) {
    throw new Error(`GitHub API response for ${label} path history was not an array`);
  }
  if (response.length === 0) return null;
  const sha = response[0] && response[0].sha;
  if (typeof sha !== 'string' || !fullCommitShaPattern.test(sha)) {
    throw new Error(`GitHub API response for ${label} did not include a full commit SHA`);
  }
  return sha;
}

module.exports = {
  latestCommitForPath,
  latestCommitForPathIfAny,
  latestCommitOnRef,
  parseGitHubRepo
};
