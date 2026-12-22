## Summary

<!-- Describe what changed and why. -->

## Related Issue

<!-- Link an issue if applicable. -->

## Safety & Honesty Checklist

- [ ] Preserves manual-only invocation (`disable-model-invocation: true`, `allow_implicit_invocation: false`, manual rules)
- [ ] Preserves read-only default (no automatic installs, clones, code execution, or disk writes)
- [ ] Zero private paths, tokens, personal data, or unredacted transcripts added
- [ ] Unknowns, incomplete searches, and unverified hosts are labeled honestly (no fabricated metrics or claims)
- [ ] Version strings and synced Antigravity skills updated if applicable (`npm run sync-skills`)
- [ ] If runtime dependencies changed, `RUNTIME_NOTICES.txt` was regenerated (`npm run notices`)

## Verification

<!-- Paste exact commands run and results observed. Mark anything not run as Not run. -->

- [ ] `npm run check`
- [ ] `node scripts/demo.mjs` and `node scripts/explore.mjs`
- [ ] `npm pack --dry-run`
- [ ] `agy plugin validate integrations/antigravity/ariq --strict` (if plugin/skills changed)
