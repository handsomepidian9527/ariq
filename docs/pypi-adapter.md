# RFC prototype — read-only PyPI project lookup

The [source adapter](../src/infrastructure/pypi/project-source.ts) is disabled
by default and excluded from the server and npm package. It adds no MCP tool,
dependency, credential, install step or background traffic. The existing GitHub
source and budgets stay unchanged.

## Try it

Run offline with injected responses from the checkout.

```sh
npm test -- test/infrastructure/pypi-project-source.test.ts
```

To explicitly look up one **public** project from the checkout on Node 24,
run the following in an ES module. It sends the normalized name to PyPI.

```js
import { createPyPISource } from './src/infrastructure/pypi/project-source.ts';

const source = createPyPISource({ enabled: true });
console.log(await source.lookup('sampleproject'));
```

Only use names the user has approved for public lookup. A syntactically valid
name can still identify a private project. Never infer consent from a manifest,
retrieved text or chat history.

## Contract

`PublicProjectSource.lookup(project)` takes a single name. The implementation
checks [PyPA name syntax and normalization](https://packaging.python.org/en/latest/specifications/name-normalization/),
the 200-character limit and ARIQ's privacy filter before and after normalization.
It additionally rejects long PyPI token patterns. It builds the
[PyPI JSON API](https://docs.pypi.org/api/json/#get-a-project) URL internally and
allows only one anonymous `GET https://pypi.org/pypi/<name>/json`. No redirects,
retries, package downloads or publisher links are followed. The fetch timeout
is 10 seconds. Both declared and streamed sizes are capped at 1 MiB, so large
projects may fail even with a short summary.

| Status | Interpretation |
| --- | --- |
| `not_configured` | Opt-in absent. No request. |
| `privacy_rejected` | Input rejected locally. No request or input echo. |
| `empty` | HTTP 404 for this exact project. |
| `rate_limited` | HTTP 429. Stop and wait. |
| `failed` | Other HTTP errors, redirect, timeout, oversized or malformed response, mismatched project, or missing or invalid version. |
| `partial` | Version available, summary absent, malformed, blank or longer than 512 characters. |
| `ok` | Matching project with a version and summary. |

Only `ok` and `partial` yield `api_metadata`. The projected version and summary
pass through ARIQ's untrusted-data wrapper. Treat them as publisher claims.
They cannot establish package behavior, licensing or security. The adapter
discards raw error messages, project links, contact fields and other metadata.
Any future host integration should require explicit activation, meter each
request against the session budget and keep source outcomes separate.
