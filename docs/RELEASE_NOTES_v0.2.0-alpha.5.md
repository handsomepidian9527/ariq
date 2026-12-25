# Release Notes — ARIQ v0.2.0-alpha.5 (Public Alpha)

> **Security release.** Upgrade if you use ARIQ with a GitHub token that can read private or internal repositories.

## The Problem

In `v0.2.0-alpha.4` and earlier, ARIQ did not check whether a repository was public. If your GitHub token could read private or internal repositories, they could appear in search results, and ARIQ could inspect them and return their contents to your AI host. ARIQ also uses the token from `gh auth login` when you do not set one yourself.

You are not affected if you use `ARIQ_ANONYMOUS=1`, have no token, or use a token that can only read public repositories.

## The Fix

- ARIQ now returns nothing from a repository unless GitHub confirms that it is public. There is no setting that turns this off.
- Repository contents are requested without your token first. The token is used for searches, and for contents only once GitHub's anonymous quota (60 requests an hour) is used up. In that case the repository is checked again after the read, before anything is returned.
- Private, internal, and nonexistent repositories all give the same message.
- `ariq_search_code` rejects unquoted `repo:`, `org:`, `user:`, and `enterprise:` in the query, which could widen the search to other repositories.
- ARIQ never uses the token to get around GitHub's secondary rate limits.

Full policy: [SECURITY.md](../SECURITY.md#public-repositories-only).

## Also Fixed

- `ariq_explore` flags a preference that is reported both as recalled from earlier and as confirmed now without a recorded answer.
- Zero-hit search retries report failures and dropped words more accurately.

## What Costs More

With a token, code search needs more GitHub requests than before, and so do repository reads once the anonymous quota is used up. For example, an inspection then takes 11 requests instead of 6. Session budgets are unchanged, so heavy users may reach them sooner.

## How to Upgrade

Download `ariq-0.2.0-alpha.5.tgz` and `SHA256SUMS.txt` from this release:

```bash
# Verify the checksum (Linux: sha256sum -c SHA256SUMS.txt)
shasum -a 256 -c SHA256SUMS.txt
tar -xzf ariq-0.2.0-alpha.5.tgz
cd package
node scripts/cli.mjs --version
```

If you installed with the scoped manager, run `update` with the same host, scope, and target as before, then restart your AI host:

```bash
# Claude Code
node scripts/cli.mjs update --host claude --scope project --target /path/to/your-project
# Codex CLI
node scripts/cli.mjs update --host codex --scope project --target /path/to/your-project
# Antigravity
node scripts/cli.mjs update --host antigravity --scope user
```

If you registered the server by hand, point your host at the new `dist/server.mjs` and restart it.

From source (running ARIQ needs Node.js `>=20`; `npm run check` needs `^20.19.0 || ^22.12.0 || >=24.0.0`):

```bash
git clone --branch v0.2.0-alpha.5 --depth 1 https://github.com/handsomepidian9527/ariq.git
cd ariq
npm ci && npm run check
```

ARIQ is not published on npmjs.org during Public Alpha.

## If You Cannot Upgrade Yet

Set `ARIQ_ANONYMOUS=1`, or use a token that can only read public repositories.

## Known Limits

- **Tested with synthetic data only.** Refusing a real private or internal repository, the switch to the token after the anonymous quota runs out, and the handling of secondary rate limits have not been tried against real GitHub.
- **Races that cannot be ruled out:** content can still be returned if a repository becomes private just after GitHub served it or passed the last check, if GitHub answers from briefly outdated data, or if a repository turns private and public again between the two checks.
- **The policy covers ARIQ's own tools only,** not other tools your AI host may have.
- **Misleading messages in rare cases:** an inspection can blame `readmeMode="none"` for a README that is missing or was withheld, and a file read can say "File not found" if the repository became public during the call. Neither reveals private content.

## Host Verification Status

| Host / Platform | Status |
|---|---|
| **Claude Code (`2.1.358`, macOS arm64)** | Install, upgrade from `alpha.4`, uninstall, and `doctor --host-cli` before approval verified. **Approved connection and live conversation not yet verified.** |
| **Antigravity (`agy 1.6.4`, macOS arm64)** | Install, upgrade from `alpha.4`, uninstall, `doctor --host-cli`, and `agy plugin validate --strict` verified. Live conversation verified on `alpha.3` and **not re-run since**. |
| **Codex CLI** | Install, upgrade from `alpha.4`, and uninstall verified without Codex CLI present. CLI registry verified on `alpha.3` and not re-run since. **Live conversation not yet verified.** |
| **Windows** | **Not yet verified.** |

ARIQ does not claim to save tokens or to improve answer quality compared to native AI hosts.
