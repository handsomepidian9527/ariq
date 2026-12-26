# Can two small models fill in ARIQ calls?

In this [#3](https://github.com/handsomepidian9527/ariq/issues/3) pilot, a JSON
template helped the larger model emit objects. **Neither model produced a
schema-valid tool call.** The larger model copied placeholders such as
`"STEP"` and used arrays where strings were required. Keep validation at
the host boundary. There is no evidence here to change the shipped skill.

| Model | Prompt | JSON object | Tool schema | Exact step | Public query | Gap disclosure |
|---|---|---:|---:|---:|---:|---:|
| SmolLM2-135M-Instruct | Plain | 0/5 | 0/3 | 0/3 | 0/2 | 0/2 |
| SmolLM2-135M-Instruct | Template | 0/5 | 0/3 | 0/3 | 0/2 | 0/2 |
| SmolLM2-360M-Instruct | Plain | 0/5 | 0/3 | 0/3 | 0/2 | 0/2 |
| SmolLM2-360M-Instruct | Template | 4/5 | 0/3 | 0/3 | 0/2 | 0/2 |

## What the counts measure

On 2026-12-26 we ran one greedy completion for each of five fixed prompts per
model and arm. [generate.py](generate.py) contains the exact instructions.
The template arm appended a JSON object with uppercase placeholders.
The local text interface selected the tool in advance and requested only its
arguments, with no grammar constraints, retries or extraction from prose.
Each step had fresh context and a synthetic session ID where needed.

- **JSON object** requires a single complete object with unique keys. The
  [record](results.json) retains the proposed objects verbatim and uses a
  failure marker for non-object responses to omit generated prose and code.
- **Tool schema** checks plan, search and observe against the server's
  advertised `ariq_explore` and `ariq_search_repos` schemas via an in-memory
  MCP client. The scorer only calls `tools/list`. **Exact step** additionally
  checks all requested values, including the session and lead evidence level.
- **Public query** requires schema-valid plan and search arguments with
  nonempty queries accepted by `validateSearchQuery`. The prompts contain
  synthetic loopback examples. Zero calls reached this check, so the counts
  show no successful safe submissions. They do not measure a leak rate.
- **Gap disclosure** requires an exact decision object for a simulated 429
  or 503, retaining `rate_limited` or `failed` and `matches: "unknown"`.
  Missing and malformed responses remain in every applicable denominator.

These small samples only describe the tested prompts and runtime. The
experiment does not test native function calling, a full conversation,
frontier models or paid hosts. It changes no runtime code or MCP schema.

## Reproduce

From the checkout after `npm ci`, run the following to rescore the published
rows and exercise positive and negative controls. No Python or weights needed.

```sh
npm test -- test/evals/small-models.test.ts
```

Optional inference used Windows x64, Python 3.12.0, NumPy 2.5.4, tokenizers
1.0.1 and ONNX Runtime 1.32.0 CPU (three intra-op threads). The generator
uses the SmolLM2 chat delimiters, a fresh key/value cache and greedy decoding
until the end-of-message token or 160 generated tokens. Use an isolated Python
environment with these versions to rerun. Results may vary by CPU and runtime.

Download only `tokenizer.json` and `onnx/model_int8.onnx` for each pinned
ONNX Community export. Place the two files side by side in the indicated
directory under a local model root. The script checks the model digests.

| Directory | INT8 model revision |
|---|---|
| `135/` | [SmolLM2-135M-Instruct-ONNX](https://huggingface.co/onnx-community/SmolLM2-135M-Instruct-ONNX/tree/b8a5c0f183b78c55955a5364f610c36668b5e681) |
| `360/` | [SmolLM2-360M-Instruct-ONNX](https://huggingface.co/onnx-community/SmolLM2-360M-Instruct-ONNX/tree/fe7c7db4c8921c9e3fa1c65cfd296fb3b1b1a8f9) |

Run from the repository root using a UTF-8 shell and Node 24.14.1. Keep
generated proposals local and review them as untrusted data before sharing.

```sh
python evals/small-models/generate.py /path/to/model-root > rerun.json
node --experimental-transform-types --input-type=module -e "import {score} from './evals/small-models/score.ts'; import fs from 'node:fs'; console.log(await score(JSON.parse(fs.readFileSync('rerun.json','utf8'))))"
```
