# ARIQ Maintenance Log

> 記錄原則：本檔案採逆時間序記錄（新紀錄置頂），不改寫既有歷史紀錄。驗證結果只寫實際執行過的結果；程式已寫但未實測的項目一律標明「未驗證」。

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
