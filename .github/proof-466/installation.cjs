'use strict';

// Read-only proof step: the governance App installation's granted permissions and repository
// selection for each repository named, read with the App's own JWT. Prints the installation id,
// repository selection and permissions only; never the key or the JWT. Exits 1 when a repository
// is not on the installation or the first one's installation lacks Actions read.
// Usage: CLIENT_ID=... PRIVATE_KEY=... node installation.cjs <owner/governed> [<owner/scratch> ...]
const crypto = require('node:crypto');

const repos = process.argv.slice(2);
const id = process.env.CLIENT_ID;
const key = process.env.PRIVATE_KEY;
if (!id || !key || !repos.length) { console.log('missing App variable, secret or repository'); process.exit(1); }
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iat: now - 60, exp: now + 540, iss: id })}`;
const jwt = `${unsigned}.${crypto.sign('RSA-SHA256', Buffer.from(unsigned), key).toString('base64url')}`;

(async () => {
  let ok = true;
  for (const [index, repo] of repos.entries()) {
    const response = await fetch(`https://api.github.com/repos/${repo}/installation`, {
      headers: { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'toolkit-actions-read-proof' },
    });
    const body = response.ok ? await response.json() : null;
    console.log(JSON.stringify({ repository: repo, status: response.status, installation: body ? body.id : null, repository_selection: body ? body.repository_selection : null, permissions: body ? body.permissions : null }));
    if (!response.ok) ok = false;
    if (index === 0 && (!body || !body.permissions || body.permissions.actions !== 'read')) { console.log('the installation has not granted Actions read'); ok = false; }
  }
  process.exit(ok ? 0 : 1);
})().catch(error => { console.log(`read failed: ${error.name}`); process.exit(1); });
