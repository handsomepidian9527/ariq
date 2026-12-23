# ARIQ Maintenance Log

> 記錄原則：本檔案採逆時間序記錄（新紀錄置頂），不改寫既有歷史紀錄。驗證結果只寫實際執行過的結果；程式已寫但未實測的項目一律標明「未驗證」。

---

## [2026-12-23] 發布後 CI 根因修復、移除 `npm install` 退路並修正 README Quick Start 順序（PR 驗證與外部模擬中）

### 摘要
針對公開版前兩次 GitHub Actions 失敗（`042f072` run `51116660136`、`a4b6b1f` run `51118301254`）完成完整日誌取證與根因修復：
- **根因（`042f072`）：** `package.json` 固定 `devDependencies.esbuild: "^0.25.0"`（鎖在 `0.25.12`），而 `vitest@4.1.12` 內巢狀的 `vite@8.4.5` 宣告 optional peer `esbuild: "^0.27.0 || ^0.28.0"`；本機 npm `11.21.3`（Node `v26.14.0`）未實體化巢狀 `esbuild@0.28.2`，但 GitHub Actions `ubuntu-latest` 的 npm `10.8.2`（Node `20.20.2`）與 `10.9.9`（Node `22.24.0`）於 `npm ci` 嚴格檢查鎖檔時報 `EUSAGE`（缺少 `esbuild@0.28.2` 及 26 個 `@esbuild/*@0.28.2` optional 套件）。
- **前次修復無效原因（`a4b6b1f`）：** 未調整 `esbuild` 版本，僅在 `.github/workflows/ci.yml` 加上 `|| (rm -f package-lock.json && npm install --no-audit --no-fund)`；`npm ci` 在 Node 20 與 22 依然失敗，且 Node 22 的 fallback `npm install` 觸發 Arborist crash（`Cannot read properties of null (reading 'edgesOut')`）。
- **實質修復：** 承接 `feb6379` 將 `esbuild` 對齊 `^0.28.0` 並重新產生一致鎖檔後，本 PR 將 `.github/workflows/ci.yml` 的 `Clean install` **恢復為嚴格 `run: npm ci`**（移除掩蓋錯誤之 fallback），並修正英文與繁體中文 README 的 `Quick Start` 順序（先 `git clone` + `npm ci && npm run check` 建置出 `dist/server.mjs`，再執行離線 demo）。

### 新增與變更
- `.github/workflows/ci.yml`：移除 `|| (rm -f package-lock.json && npm install --no-audit --no-fund)`，恢復嚴格 `run: npm ci`。
- `README.md` / `README.zh-TW.md`：`Quick Start` 步驟 1 與步驟 2 對調，避免全新 clone 使用者在無 `dist/server.mjs` 前直接執行 `npm run demo:explore` 失敗。

### 驗證結果
- 本機 `npm ci && npm run check`：於提交前執行確認。
- 遠端 PR CI、合併後 `main` CI 及全新 clone 外部使用者模擬：將於本輪完成後補記實測結果。

---

## [2026-12-23] 正式由 Needle 更名為 ARIQ（`v0.2.0-alpha.1` 乾淨公開版準備；已完成本地建置與實機驗證，待最終公開確認，未 push、未公開、未發布 npm）

### 摘要
以既有 `v0.2.0-alpha.1` 乾淨公開版為基礎，於全新獨立 Repository 初始化 **ARIQ**（*Adaptive Research, Inquiry & Questioning*），不繼承舊私人 Git 歷史。完成：
- 名稱撞名最終查核（npm `ariq` / `ariq-mcp` 雙皆 `E404` 可用、GitHub `handsomepidian9527/ariq` 可用且無同名研究 MCP、Official MCP Registry 0 個 `ariq` 伺服器、Skills 目錄 0 命中；註記商業行銷分析 SaaS `getariq.com` 為不同領域）。
- 完整品牌、程式碼、7 個預設 + 3 個選配實驗 `ariq_*` MCP 工具、環境變數（`ARIQ_*`）、設定範例、CI、Issue/PR 範本、英文與繁中 README、Release Notes 與 10 份英文 Issue 草稿重新命名。
- 單一主要 Skill 入口 `skills/ariq/` 收斂完成，保留內部 8 份模組化參考文件（支援 `search`、`discover`、`trace`、`compare`／`competitors` 別名、`compose`、`quick`、`standard`、`deep`）。
- 保留舊版 Needle 識別與安全遷移能力（`--migrate-needle` + `0.1.0`/`0.1.1`/`0.1.4`/`0.2.0-alpha.1` 官方未修改 SHA-256 清單）；修正原始 `0.1.4` `evidence-rules.md` 雜湊 1 字元缺漏（由 Git 歷史完整重算 4 版本）；預設安裝不覆寫既有設定或同名工具；歷史署名與第三方授權原文保留。

### 驗證結果（實際執行）
- **`npm ci` / `npm run notices` / `npm run check`：** `0` vulnerabilities；`RUNTIME_NOTICES.txt` 與 `bundled-notices.mjs` 及 plugin 副本完全一致；`tsc --noEmit` 0 錯誤；`dist/server.mjs`（`1.4mb`，SHA-256 `aee50eaa2a04aceccd16cecc26a7d8ba26f2475d09143477ad109ad99c88092b`）；**27/27 測試檔、189/189 測試通過**。
- **`npm audit` / `npm audit --omit=dev`：** 雙皆 **`0 vulnerabilities`**。
- **`npm pack --dry-run`：** **53 檔**（`594.6 kB` packed / `3.2 MB` unpacked），無測試檔／log／zip／舊 `needle` 路徑。
- **`agy plugin validate integrations/antigravity/ariq --strict --json`：** **`findings: []`**（`skills: 1`、`mcpServers: 1`、`rules: 1`）。
- **`tools/list` schema 大小：** **`9,000` bytes**（預設 7 個 `ariq_*` 工具，較舊版 `9,030` bytes 再減 30 bytes）。
- **離線體驗：** `npm run demo` 與 `npm run demo:explore` 皆通過。
- **從零乾淨安裝／遷移／卸載（已清除之暫存目錄）：** `antigravity`、`claude`、`codex` 皆零 ARIQ 殘留檔（保留宿主共用空 `.agents/skills`、`.claude/skills`）；真實 Needle `v0.2.0-alpha.1` 歸檔以 `--migrate-needle` 乾淨移除 6 個舊技能並僅留 `.claude/skills/ariq`。
- **隔離實機 `agy 1.6.2` ACP 驗證（`--process-per-session --sandbox --disable-telemetry --app-data-dir ariq-v020-e2e --include-default-customizations=false`）：**
  - 工具探索：隔離目錄 `mcp/ariq/` 發現全部 7 份 `ariq_*.json` schema。
  - Test 1（閒聊不觸發）：`end_turn`、`16.05s`、`0` 工具呼叫、`0` `ariq_*` 呼叫。
  - Test 2（`/ariq search quick`）：`end_turn`、`47.30s`，載入 `skills/ariq/SKILL.md`＋`mode-search.md`＋`depth-and-budgets.md`＋`evidence-rules.md`，呼叫 `ariq_search_repos`＋網頁搜尋。
  - Test 3 Turn 1（`/ariq quick`）：`end_turn`、`81.35s`，先執行 `ariq_search_repos`＋2 次網頁搜尋＋2 次 `ariq_explore`。
  - Test 3 Turn 2（解耦表單驗證＋釘選 SHA `LICENSE`）：`end_turn`、`78.65s`，執行 `ariq_search_repos`＋`ariq_inspect_repo`＋2 次釘選 SHA `ariq_read_file`（`ealush/vest` `LICENSE`）＋2 次 `ariq_explore`。
- **三項異常揭露（直接針對建置後 `dist/server.mjs` 執行 stdio JSON-RPC 驗證）：** `case6a`（`workflowCompleted: true`、`researchOutcome: "incomplete"`、`unperformedFollowup: true`）、`case6b`（`followedProposedQuery: false`、`queryDeviations`）、`case6c`（`queryExecuted: true`、`newInformationGained: false`、`duplicates: 1`、`researchOutcome: "leads_only"`）。本輪未另外透過 ACP LLM 逐題重問該 3 項異常情境。
- **隱私／殘留／連結掃描：** 無真實個人路徑、Email、使用者名稱或內部代號（8 筆命中皆為單元測試內合成假資料）；殘留 `needle` 皆屬遷移程式、清單、測試或歷史更名說明；相對 Markdown 連結 **59/59 通過（0 損毀）**。

### 已知限制與下一步
- **尚未公開／未發布：** 未建立遠端 GitHub Repository、未 push、未建立 tag／Pre-release、未開啟 Issues、未發布 npm（`ariq` / `ariq-mcp` 暫緩）。
- **未驗證宿主：** Codex CLI 與 Claude Code 尚未於 `v0.2.0-alpha.1` 執行活體對話驗證（本機未安裝 CLI）。
- **不宣稱未實測數據：** ARIQ 尚未證明相較原生 AI 宿主之端對端總 Token 節省。
