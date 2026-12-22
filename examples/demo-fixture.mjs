// Offline demonstration only: cover exactly one synthetic repository's file at one revision.
// No real fetch fallback; an unexpected HTTP request fails the demo closed.
const pin = 'a'.repeat(40);
const body = '// SPDX-License-Identifier: MIT\nexport const supportsPng = true;\n';
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input));
  if (new Headers(init?.headers).has('Authorization')) throw Error('Offline demo must not resolve credentials');
  if (url.origin !== 'https://api.github.com' ||
      url.pathname !== '/repos/demo/offline/contents/src/formats.ts' ||
      url.searchParams.get('ref') !== pin) throw Error('Unexpected offline route');
  return Response.json({type:'file', size:Buffer.byteLength(body), path:'src/formats.ts', encoding:'base64', content:Buffer.from(body).toString('base64')});
};
