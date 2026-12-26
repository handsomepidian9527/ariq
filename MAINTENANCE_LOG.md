# ARIQ Maintenance Log

> 記錄原則：本檔案採逆時間序記錄（新紀錄置頂），不改寫既有歷史紀錄。驗證結果只寫實際執行過的結果；程式已寫但未實測的項目一律標明「未驗證」。

---

## [2026-12-26] 外部貢獻 PR #35–#40 審查、安全驗證、合併與維護修正（已完成且驗證；維持 0.2.0-alpha.5，不發布）

### 摘要
於獨立 clone 完整審查外部貢獻者 `Polalalabear` 提交之六項 PR（`#35`–`#40`），完成逐一隔離驗證、六 PR 整合驗證、六項反向變異驗證與遠端 GitHub Actions CI（Ubuntu Node 20/22/24＋Windows Node 22）全綠核准後，依序以鎖定 HEAD SHA 之 merge commit 合併至 `main`（`b23c0e0` → `600233e`），完整保留原作者所有提交與署名。合併前已將 `#36`–`#40` 內文之自動關閉關鍵字 `Closes` 改為 `Refs`，避免誤關尚未完整驗收之研究／原型 Issue。隨後透過維護分支補齊 PR `#35` Cubic P2 文件釐清與 `verify-windows` 五項新增跨平台測試。**版號維持 `0.2.0-alpha.5`，未建立 Tag、未發布 Release 或 npm。**

### 新增與變更
- **依序合併之 PR 與 Merge Commit（皆保留 `Polalalabear` 原始 commit）：**
  - PR `#35`（`docs/windows-host-verification`，HEAD `db97dd67d5fb42669812bda7cc1e83074fcd8339`）：`a5900a748c3c834975f1e2facf128b7b6869efca`（`Refs #10`）
  - PR `#36`（`feat/search-diversification`，HEAD `5be8b81184ba7954ad7b4c12ead1175289b3225a`）：`145364c1dbcee936c84484c5e276d15376985847`（內文 `Closes #4` → `Refs #4`）
  - PR `#37`（`eval/interview-impact`，HEAD `39375d4f083866efe1b2538f66188397349e6f76`）：`7b92576b8f2b135f74f1786d62d31d33e2a9936b`（內文 `Closes #2` → `Refs #2`）
  - PR `#38`（`feat/pypi-project-source`，HEAD `4f431bc5457aa9bf6596c1d90e37c8abc9dba344`）：`90e7768c279f82997c22c8353c549a6581f6e0ab`（內文 `Closes #8` → `Refs #8`）
  - PR `#39`（`eval/developer-study`，HEAD `3ea25798cf610da5626c1735c002e259cc00eb91`）：`afc85717044a45b97172f549abdb7f40cac2dfea`（內文 `Closes #9` → `Refs #9`）
  - PR `#40`（`eval/small-model-templates`，HEAD `f773aab0042108f1bffb1ab10de8195676ed6e99`）：`600233e78c7fd553edb1641997ec57bf4e302ed1`（內文 `Closes #3` → `Refs #3`）
- **維護分支後補修正（未修改外部 fork）：**
  - `docs/platform-compatibility.md`：修正 PR `#35` Cubic P2 意見，明確標示以暫存 home 作為 `cwd` 呼叫 `skills/list` 僅驗證 `scope: repo`，從獨立專案目錄驗證 `scope: user` 仍為 **Not tested**。
  - `.github/workflows/ci.yml`：將五項新增測試檔（`test/evals/developer-report.test.ts`、`test/evals/interviews.test.ts`、`test/evals/small-models.test.ts`、`test/infrastructure/pypi-project-source.test.ts`、`test/regressions/issue-4-diversification.test.ts`）納入 `verify-windows` 工作。
- **關聯 Issue 狀態：** 合併完成後核實 Issues `#1`、`#2`、`#3`、`#4`、`#5`、`#6`、`#7`、`#8`、`#9`、`#10`、`#14` 皆維持 `OPEN`，無誤關情事。
- **未變更邊界：** `package.json`、`package-lock.json`、各 plugin manifest、`src/main.ts`、`RUNTIME_NOTICES.txt` 與 `dist/server.mjs` 未新增 `pypi.org` 或外部依賴；未新增 AI 共同作者署名。

### 驗證結果（本機 macOS arm64 / Node `v26.14.0` 與 GitHub Actions 實際執行）
- **基準 `main`（`b23c0e0`）：** 清除憑證環境變數後 `npm ci`（147 套件、`0 vulnerabilities`）、`npm run check`（`40/40` 檔、`507/507` 測試通過）、Skill 同步、`RUNTIME_NOTICES.txt` 比對、離線 demo、`npm pack --dry-run`（60 檔）與 `agy plugin validate --strict`（`findings: []`）皆通過。
- **六 PR 逐一隔離驗證：** `#35`（`40/40`、`508/508`）、`#36`（`41/41`、`511/511`、`tools/list` 7 工具 `8,989` bytes）、`#37`（`41/41`、`512/512`、`findings: []`）、`#38`（`41/41`、`522/522`、`dist/server.mjs` 含 `pypi.org` 計數 `0` 且未打包）、`#39`（`41/41`、`515/515`、`--template 3` 輸出 54 筆、`--template 4` exit 1）、`#40`（`41/41`、`512/512`、無 Python／權重離線重算 5/5 通過）。
- **整合分支與六項反向變異驗證：** 暫存整合分支（六 PR 無衝突合併）`npm run check` 達 **`45/45` 測試檔、`545/545` 測試通過**、`tools/list` `8,989` bytes、`npm pack --dry-run` 60 檔（`669.0 kB` / `3.5 MB`）、`npm audit --audit-level=high` `0 vulnerabilities`；六項針對性故障注入（`symlink_protected`、停用 `diversify`、跳過組 URL 重疊、`EMBEDDED_TOKEN` 移除、移除 `.multipleOf(3)`、繞過 `validateSearchQuery`）全數觸發對應測試失敗（exit 1）後還原。
- **六 PR 遠端 GitHub Actions CI（核准最新 HEAD 執行）：** `#35`（`51958782661`）、`#36`（`51957248672`）、`#37`（`51957260604`）、`#38`（`51958410017`）、`#39`（`51958691683`）、`#40`（`51957636422`）共 24/24 jobs（`verify (20/22/24)`＋`verify-windows (22)`）皆 `completed / success`。
- **維護分支本機驗證：** `npm run check`（`45/45` 檔、`545/545` 測試通過）、Skill 同步、`RUNTIME_NOTICES.txt` 比對、離線 demo、`npm audit --audit-level=high` `0 vulnerabilities`、`npm pack --dry-run`（60 檔）、`agy plugin validate --strict`（`findings: []`）與 `git diff --check` 皆通過。

### 已知限制與未驗證缺口
- **未驗證：** 本機為 macOS arm64，未實機重跑 Windows 路徑／junction／Codex CLI／Antigravity CLI 生命週期（僅依貢獻者報告與 GitHub Windows CI 涵蓋）；未實測真實 PyPI 線上查詢、真人開發者盲測研究（`#39`）、其他小模型或原生 function calling（`#40`）；未進行各 AI 宿主活體對話驗收（含 `#35` 所記 Codex `scope: user` 技能探索與 `#37` 提問提示詞）；`#38` 僅為原始碼原型，未接線至 MCP server。
- **研究與效能聲明：** `#36` 多樣化與 `#37` URL 異動率皆不直接代表探索品質提升或端對端省 Token；`#40` 結果僅限兩款 SmolLM2 INT8 純文字介面，不可推論至其他模型或執行環境。
- **版本狀態：** 維持 `0.2.0-alpha.5`，待後續發布評估與遠端 `main` CI 確認。

---

## [2026-12-26] 外部貢獻 PR #16 與 #20 審核修正、致謝回覆與合併至 main（已完成且驗證；維持 0.2.0-alpha.5，不發布）

### 摘要
依 Jarvis 最終驗收授權，完成外部貢獻者 `rich7420` 兩項 PR（`#16`、`#20`）之致謝回覆、必要最小文件修正與 merge commit 合併，完整保留原作者署名與原始 commit。**未修改正式產品邏輯、版號維持 `0.2.0-alpha.5`、未建立新 Tag、未發布 npm，亦未觸及 Claude 的 `evals/` 或其他未授權 Issue。**

### 新增與變更
- **PR `#16`（`docs: record Claude Code live verification results`）：**
  - 合併 commit：`72b89d0`（保留 `rich7420` 原始 commit `e08a8af`；衝突整合 commit `0242195`；版本與 `--resume` 限制修正 commit `bd39fc1`）。
  - 致謝留言：<https://github.com/handsomepidian9527/ariq/pull/16#issuecomment-8090524851>
  - 修改檔案（僅 3 個文件）：`README.md`、`README.zh-TW.md`、`docs/platform-compatibility.md`（標明 `claude -p` 結果來自 `4d5b42a` 且 `alpha.5` 未重測；補充獨立 `claude -p` 程序 `--resume` 未恢復記憶體 `ariq_explore` Session；維持 Multi-turn 為 `Partial` 且不將第二輪未呼叫工具歸因於 Session 消失）。
- **PR `#20`（`fix(skill): explain how to ask a question from lead-only receipts`）：**
  - 合併 commit：`bf12c77`（保留 `rich7420` 原始 commit `494283d`、`d4bb4fd`、`384cf81`）。
  - 獨立核實 `src/application/exploration.ts:40-42` 確實在閒置達 30 分鐘後刪除 Session 並回傳 `unknown_or_expired_session`，採納 CodeRabbit Minor 意見與後續 Cubic P2／CodeRabbit Minor 精確度意見，補齊兩個最小文字修正 commit（僅改動 `skills/ariq/SKILL.md` 與同步的 `integrations/antigravity/ariq/skills/ariq/SKILL.md`）：
    - `8c6ceb2`：新增 `unknown_or_expired_session` 處置指引（不假裝原 Session 有效、保留已知結果並標示 leads 未驗證、揭露無法取得完整 `ariq_explore` disclosures）。
    - `ab93833`：區分 follow-up `observe` 與 `finish` 遭遇 `unknown_or_expired_session` 之狀態，於 `finish` 過期時依實回報後續搜尋為已記錄、已略過或未執行（Cubic 討論 `PRRT_kwDOWdoDzc7JFK7O`、`PRRT_kwDOWdoDzc7JFNP5` 均已 resolved）。
  - 致謝留言：<https://github.com/handsomepidian9527/ariq/pull/20#issuecomment-8091130651>
- **關聯 Issue：** `Issue #18` 已隨 PR `#20`（`Fixes #18`）於 `2026-12-26T10:47:51Z` 自動關閉（`CLOSED` / `COMPLETED`）；未手動關閉其他 Issue。

### 驗證結果（本機 macOS arm64 / Node `v26.14.0` 與 GitHub Actions 實際執行）
- **祖先檢查（`bf12c77`）：** `e08a8af`、`494283d`、`384cf81` 均確認為 `origin/main` 祖先。
- **`npm ci && npm run check`（`bf12c77` 乾淨 worktree）：** `npm ci` exit 0（`147` 套件、`0 vulnerabilities`）；`tsc --noEmit` 0 錯誤；build 完成；**`40/40` 測試檔、`507/507` 測試通過**（`5.01s`）。
- **技能／授權聲明一致性、離線腳本與打包：** `diff -ru skills integrations/antigravity/ariq/skills` 與 `RUNTIME_NOTICES.txt`（對比 `scripts/bundled-notices.mjs .` 及 Antigravity 副本）皆無差異；`node scripts/demo.mjs` 與 `node scripts/explore.mjs` exit 0；`npm pack --dry-run` 回報 `ariq-0.2.0-alpha.5.tgz`（`60` 檔，`666.5 kB` / `3.5 MB`）。
- **遠端 GitHub Actions CI：**
  - PR `#16`（`bd39fc1`，run `51923688462`）與 `main` push（`72b89d0`，run `51933115753`）：`verify (20/22/24)`、`verify-windows (22)` 全數 `completed / success`；PR `#16` `cubic` `success`、`CodeRabbit` 因每小時額度上限為 `neutral`。
  - PR `#20`（`ab93833`，run `51936647382`）與 `main` push（`bf12c77`，run `51936816085`）：`verify (20/22/24)`、`verify-windows (22)` 全數 `completed / success`；PR `#20` `cubic` `success`、`CodeRabbit` 因每小時額度上限為 `neutral`（前次 `8c6ceb2` 審查意見已於 `ab93833` 修復）。

### 已知限制與未驗證缺口
- **未驗證：** 本輪未執行額外真實模型對話測試，故新增之 `unknown_or_expired_session` Skill 導引尚未經活體宿主實測；Claude Code 互動核准提示、互動式對話與 `alpha.5` 活體重測（原實測為 `4d5b42a`）、Codex CLI 活體對話與 Windows 權限／提權 symlink 分支仍待後續驗證。
- **版本狀態：** `package.json` 維持 `0.2.0-alpha.5`，未建立新 Tag 或發布新版本。

---

## [2026-12-25] Engineering & Reliability 依序合併 #28–#33、Jarvis 合併前兩項補強與最終 main 驗收（已完成且驗證；維持 0.2.0-alpha.5，不發布）

### 摘要
依 Jarvis 條件式驗收指示，完成兩項合併前離線重現與修正後，依序以 merge commit 將 `#28` → `#29` → `#30` → `#31` → `#32` → `#33` 合併至 `main`（`d684d5b`），並將 Draft PR `#34`（`a9612e9`）獨有改進完整帶入正式 `main`（未直接合併 `#34`）。**版號維持 `0.2.0-alpha.5`，未建立新 Tag、未發布 npm，亦未觸及 Claude 的 `evals/`、研究／排名／正式 Skill 行為或外部 PR `#16`、`#20`。**

### 新增與變更
- **依序合併至 `main` 之 PR 與 Merge Commit：**
  - PR `#28`（`ci/node24-actions-and-windows-matrix`）：`59fe4fe`（Node 20/22/24 與 Windows Node 22 CI 矩陣）
  - PR `#29`（`fix/alpha5-readme-404-codesearch`）：`eb7e3bd`（含 CodeRabbit 架構發現修正：匿名 404 retry 最終回應仍確認可見性，避免誤報檔案不存在）
  - PR `#30`（`fix/issue14-relaxed-gap-and-json-editor-rename`）：`4102e23`（確認先前 `mergeable: false` 為 `#28` 合併後 GitHub 非同步重算的暫態，更新前 API 已恢復 `mergeable: true` / `clean`）
  - PR `#31`（`fix/cross-host-cli-parsing-and-win-compat`）：`1b24ef7`（含 `test/regressions/cli-format-drift.test.ts` 加入 Windows CI 矩陣）
  - PR `#32`（`feat/github-quota-telemetry-and-doctor-auth`）：`fd7bbc5`（含 `github-quota.test.ts`、`doctor-auth.test.ts` 加入 Windows CI 矩陣及 `test/regressions/doctor-auth.test.ts` `win32` `EPERM` symlink 保護）
  - PR `#33`（`feat/interrupt-continuation-checkpoint`）：`d684d5b`（因複雜 merge commit `8943efd` 遭 GitHub 快取為 `CONFLICTING/DIRTY`——但 `merge-tree` 驗證樹物件完全相同且零衝突標記——改以基於 `fd7bbc5` 之單一父節點線性 commit `2eddfc2` 推進，樹物件同為 `c4df3d392c7a23ec081721db4f841e87caf919df`；合併前已確認 `MERGEABLE` 與 0 未解決討論）
- **Jarvis 合併前兩項補強（已先離線重現再修正，隨 `#33` 進入 `main`）：**
  1. **`continuation` 保留 `relaxEmpty` 策略與來源資訊（`src/domain/continuation.ts`、`src/application/search-repos.ts`）：** 新增 `PendingRelaxedRetry`、`pendingOriginalQueries`、`pendingRelaxedRetries` 與 `relaxEmpty` 欄位，區分尚未執行的原始查詢與中斷的 relaxed retry（保留 `originalQuery`、`droppedTerms`）；僅剩 relaxed retry 時設 `relaxEmpty: false`，避免重複縮短或重跑已完成查詢。
  2. **並行 primary 與 secondary 限流合併（`src/domain/continuation.ts`、`src/application/search-repos.ts`、`src/application/inspect-repo.ts`）：** 新增 `RateLimitEvent` 與 `mergeRateLimitInterruptions()`，任一事件為 secondary 即升級為 `github_secondary_rate_limit`（不建議切換 PAT），且取所有有效限流中**最晚**的 `resetAt` 作為 `retryAfter`，避免建議早於仍有效限流時間重試。
- **Draft PR `#34`（`a9612e9`）差異核對：** `git diff --stat a9612e9..origin/main` 僅 4 個檔案有預期差異（`src/application/inspect-repo.ts`、`src/application/search-repos.ts`、`src/domain/continuation.ts`、`test/application/integration-reliability.test.ts`，共 +286/-52 行），內容全數為上述兩項補強與對應測試；`#34` 獨有的 typed primary/secondary rate-limit 傳遞、`test/application/integration-reliability.test.ts`（447 行）及 Windows CI 矩陣擴充與 `win32` `EPERM` 保護均已完整保留於 `main`。

### 驗證結果（本機 macOS arm64 / Node `v26.14.0` 與 GitHub Actions 實際執行）
- **`npm ci && npm run check`（`d684d5b` 乾淨 worktree）：** `npm ci` exit 0（147 套件，0 vulnerabilities）；`tsc --noEmit` 0 錯誤；build 完成；**`40/40` 測試檔、`507/507` 測試通過**（`4.63s`）。
- **技能與授權聲明一致性：** `diff -ru skills integrations/antigravity/ariq/skills` 無差異；`RUNTIME_NOTICES.txt` 與 `scripts/bundled-notices.mjs .` 及 Antigravity 副本皆無差異。
- **離線腳本與安全稽核：** `node scripts/demo.mjs` 與 `node scripts/explore.mjs` exit 0；`npm audit --audit-level=high` 回報 `0 vulnerabilities`。
- **打包與 tarball 執行期探測（`/tmp/ariq-final-pack` 為暫存目錄，驗證後已刪除）：** `npm pack` 產生 `ariq-0.2.0-alpha.5.tgz`（`60` 檔，壓縮 `665.2 kB` / 解壓 `3.5 MB`，`shasum: a89ea468219ef3fd4658afdcb1ad8389b8ceaa52`）；解壓後 `scripts/cli.mjs --version` 輸出 `0.2.0-alpha.5`；`probeRuntime` 回報 `serverVersion: "0.2.0-alpha.5"`、`7` 個 MCP 工具、`smoke: "offline plan"`、`networkRequestsBySmoke: 0`。
- **遠端 GitHub Actions CI：**
  - PR `#33`（`2eddfc2`，run `51798680861`）：`verify (20)` / `verify (22)` / `verify (24)` / `verify-windows (22)` 皆 `completed / success`；`cubic · AI code reviewer` 因 force-push 後無法啟動增量審查而回 `neutral`（同一樹物件 `c4df3d392c7a23ec081721db4f841e87caf919df` 已於前次 `8943efd` 通過 `cubic` `SUCCESS` 且 0 未解決討論）；`CodeRabbit` 當時處於 `queued`。
  - `main` push（`d684d5b`，run `51798862752`）：`verify (20)` / `verify (22)` / `verify (24)` / `verify-windows (22)` 皆 `completed / success`。

### 已知限制與未驗證缺口
- **未驗證：** 本輪未實測真實 GitHub 限流／Token 切換／私有 repo 轉態整合情境、未進行活體互動式 AI 宿主對話驗收、未於 Windows 提權環境實測 symlink 建立分支（`win32` `EPERM` 情境由保護分支跳過）。
- **版本狀態：** `package.json` 維持 `0.2.0-alpha.5`，未建立 `v0.2.0-alpha.6` Tag 或發布新版本。

---

## [2026-12-25] 補充 GitHub 授權說明、alpha.5 匿名優先讀取與 Backlog 紀錄（PR #27 已修正審查意見並驗證，待遠端 CI 全綠後合併；不升版、不發布）

### 摘要
基於 `origin/main`（`8ef948dd1ca27d64cfd4e4ee7f0c2b4dcfe1c30b`）於獨立 worktree（分支 `docs/github-auth-guidance`）進行純文件更新，**未修改任何執行邏輯、版號（維持 `0.2.0-alpha.5`）或相依套件**，亦未干擾其他 Agent 進行中的 Issue #1 研究工作目錄。因 ARIQ 倉庫未設獨立 `docs/backlog.md`（與舊版 Needle 不同），3 項未來待辦統一記入既有 `MAINTENANCE_LOG.md`（本筆）與雙語 README 的 Roadmap 區塊。後續已採納 PR #27 上 Cubic（P2/P3）與 CodeRabbit（2 項 Minor）共 4 項文件精確度修正。

### 新增與變更
- **`README.md` / `README.zh-TW.md`（未觸及 `Compatibility Matrix` / `Current Limitations` 以避開開放中 PR #16 衝突）：**
  1. Quick Start 方式 B 改為精簡指向下方新節，維持匿名免登入可用、不強制登入。
  2. Quick Start 新增第 4 節（`#4-optional-github-auth-recommended-for-multi-repo-or-deep-research` / `#4-選用-github-授權多專案或深度研究建議`）：列出 GitHub 官方 REST API 限額表（Core `60/hr` per IP vs `5,000/hr`；Repo Search `10/min` vs `30/min`；Code Search 需驗證且 `10/min`），明示授權後仍可能因搜尋每分鐘限額或次級限流回傳 `rate_limited`；繁中版已依 Cubic P3 將「每輪」對齊為「每個工作階段」。
  3. 優先推薦僅勾選 Public Repositories（read-only）之 Fine-grained PAT，並區分 `gh auth login` 預設通常包含較廣 OAuth 範圍（往往含私人 `repo` 權限），以及說明 `ARIQ_NO_GH_TOKEN=1` 僅停用 `gh` 回退。
  4. 明確提醒啟用授權時須從 MCP 設定移除 `ARIQ_ANONYMOUS=1` 並**重新啟動 MCP 伺服器或 AI 宿主**（CodeRabbit #1：執行中的程序會快取已解析的 GitHub 來源），且透過 `scripts/cli.mjs` 安裝後手動編輯受管 MCP 項目會導致後續 `update`/`uninstall` 拒絕執行（CodeRabbit #2：Codex 雜湊不符、JSON 宿主 `sameEntry` 不符；執行前須還原或手動整合）。
  5. 完整對齊 `src/infrastructure/github/token.ts` 憑證讀取順序：`ARIQ_ANONYMOUS=1` → `ARIQ_GITHUB_TOKEN` → `$XDG_CONFIG_HOME/ariq/token`（或 `$HOME/.config/ariq/token`）→ `GITHUB_TOKEN` → `gh auth token`（除非設 `ARIQ_NO_GH_TOKEN=1`）→ 匿名公開 REST。
  6. 說明 `v0.2.0-alpha.5` 匿名優先讀取與 Token Fallback 機制，並依 Cubic P2 精確描述實際可見性檢查：於釋出內容前確認公開性（同一次工具呼叫內，讀取前可能重用先前的確認，而儲存庫中繼資料查詢直接檢查該次回應的可見性欄位；額外確認計入工作階段預算、不繞過次級限流，連結至 `SECURITY.md#public-repositories-only`）。
  7. 修正 Migrating from Needle 節之憑證說明（原「僅讀取」表述不完整），並對齊 Troubleshooting 的 `rate_limited` 列（補上重新啟動提示）。
- **`MAINTENANCE_LOG.md`：** 置頂新增本筆紀錄與下方 3 項 Backlog。

### 規劃中／暫不實作之 Backlog 紀錄（僅記錄，尚未實作）
1. **Deep 模式額度預檢：** 進入 `deep` 工作階段前檢查快取的 `X-RateLimit-*` 標頭（必要時可選呼叫不計入主額度的 `GET /rate_limit`，頻繁呼叫仍可能觸發次級限流），剩餘配額低於本輪預算時提前提醒且不阻擋匿名體驗。
2. **可操作之限流提示：** 發生限流時明確區分主額度耗盡與搜尋／次級限流，於 GitHub 有提供時顯示重置時間，並提示設定僅公開唯讀 Fine-grained PAT 及移除 `ARIQ_ANONYMOUS=1`。
3. **中斷後斷點續查：** 於 `rate_limited` 或 `budget_capped` 中斷後銜接既有進度而不重跑已完成查詢，並嚴守 ARIQ「預設零寫檔」原則（例如顯式啟用的續查狀態或可複製交接檢查點）。

### 驗證結果（本機 macOS arm64 / Node `v26.14.0` 實際執行）
- **初版 PR #27（commit `a8a3e5c`）：** `npm ci` exit 0（`147` 套件，`0 vulnerabilities`）；`npm run check` exit 0（`34/34` 檔、`454/454` 測試，`13.50s`）；`diff -ru skills ...` 與 `RUNTIME_NOTICES.txt` 無差異；`demo.mjs`/`explore.mjs` exit 0；`npm audit --audit-level=high` `0 vulnerabilities`；`npm pack --dry-run` `60` 檔（`650.0 kB` / `3.4 MB`）；遠端 CI `verify (20)` / `verify (22)` 皆 SUCCESS。
- **採納 4 項審查修正後重驗：** `npm run check` exit 0（`tsc --noEmit` 0 錯誤、**`34/34` 測試檔、`454/454` 測試通過**，`4.39s`）；`git diff --check` exit 0；相對 Markdown 連結與錨點檢查 **`52/52` OK（`0` broken）**；README diff 隱私／機密掃描 `0` 命中。

### 已知限制與下一步
- **未驗證：** 本輪未實測真實 GitHub 限流／Token 切換或活體宿主對話。
- **下一步：** 推送 PR #27 審查修正，待遠端 CI 全綠且無新增阻擋問題後以 merge commit 合併 #27；不升版、不發布。

---

## [2026-12-25] 準備 v0.2.0-alpha.5 安全修正候選版（未建立 Tag、未發布，待 Jarvis 最終確認）

### 摘要
PR #24 以 merge commit `8967672` 合併至 `main`：ARIQ 只讀取 GitHub 確認為公開的 repo。`v0.2.0-alpha.4` 與更早版本沒有這項保護，Token 讀得到的私有或內部 repo 內容可能會回傳。候選版另含已合併的 PR #15（`relaxed` 重試診斷）與 PR #22（回想的偏好不得當成目前需求）。PR #21 的研究資料不在打包內容中；PR #23 未包含。

### 驗證結果（本機 macOS arm64 / Node `v26.14.0` 實際執行）
- **`npm run check`：** exit 0，`434/434` 測試通過。
- **打包後的伺服器，合成 GitHub 對照：** `alpha.4` 的 5 個 GitHub 工具都會回傳私有、內部與標示不明 repo 的內容；`alpha.5` 全部拒絕，公開 repo 仍可正常使用。同一次呼叫中途轉為私有的每個時點也沒有洩漏。
- **安裝流程（隔離 HOME）：** Codex、Claude Code、Antigravity 的安裝、`alpha.4` → `alpha.5` 升級、`doctor` 與卸載皆成功。

### 未驗證
- 真實私有或內部 repo（依指示不測）；真實 GitHub 上匿名額度用完後切換 Token，以及次級限流。
- Claude Code 核准後連線、各宿主活體對話、Codex CLI registry、Windows。

### 後續修正清單（皆不會洩漏私有內容，不阻擋 `alpha.5`）
1. **README 提示原因不正確：** `src/application/inspect-repo.ts` 在沒有取得 README 時，一律提示是 `readmeMode="none"`。repo 沒有 README、README 被擋下或讀取失敗時，應說明實際原因。
2. **檔案可能誤報不存在：** 匿名讀檔得到 404 後、確認公開之前，repo 剛好轉為公開，會回報 `File not found`。可在確認公開後重讀一次，並計入請求預算。
3. **程式碼搜尋結果未核對 repo：** `searchCode()` 只確認每筆結果為公開，沒有確認它屬於指定的 repo。應比對 `repository.full_name`，不符時拒絕或標示為 `partial`；改名轉址的 repo 需一併處理。

---

## [2026-12-25] PR #15 採納 CodeRabbit 建議 #1、#3（本地驗證 `302/302` 通過，待遠端 CI 全綠後合併；建議 #2 暫緩於 Issue #14 追蹤，不升版發布、不關閉 #14）

### 摘要
依 Jarvis 複查結論，於 `fix/relaxed-retry-diagnostics` 僅採納 CodeRabbit #1 與 #3，**未改變任何計算邏輯**、未升版（維持 `0.2.0-alpha.4`）、未新增依賴。CodeRabbit #2（因請求預算略過 relaxed retry 時補記 gap，實際位於 `src/application/search-repos.ts` 第 266 行）暫緩並留於 Issue #14 追蹤。

### 新增與變更
- **`src/application/search-repos.ts`（僅文件與提示文字，零邏輯變更）：** 更新 `QueryOutcome['relaxed'].unmatchedTerms`、`unmatchedTermsBasis` JSDoc 與重試 `gaps` 訊息，明示比對範圍為**每次 retry 的 `per-query` 結果（於最終 `candidate cap` 之前）**。
- **`skills/ariq/SKILL.md`（已透過 `npm run sync-skills` 同步至 `integrations/antigravity/ariq/skills/ariq/SKILL.md`）：** 同步補述 `unmatchedTerms` 之 `per-query results before the final candidate cap` 範圍說明。
- **`test/application/relaxed-search.test.ts`：** 新增成功重試但 `droppedTerms: []`（`alpha beta gamma the` → `alpha beta gamma`）之回歸測試，確認 `unmatchedTerms: []`、`unmatchedTermsBasis` 為 `undefined`、`budget.sessionGaps` 為 `undefined`；並於既有恢復測試補斷言 `gaps` 包含 `'per-query results before the final candidate cap'`。

### 驗證結果（本機 macOS arm64 / Node `v26.14.0` 實際執行）
- **`npm ci`：** exit 0，`added 147 packages`，`found 0 vulnerabilities`。
- **`npm run check`：** exit 0，`sync-skills` 完成，`tsc --noEmit` 0 錯誤，建置 `dist/server.mjs`（`1.4mb`）與 `dist/config-parsers.mjs`（`78.0kb`），**`30/30` 測試檔、`302/302` 測試通過**。
- **CI 對齊與驗證：** `git diff --check` exit 0；`diff -ru skills integrations/antigravity/ariq/skills` 無差異；`RUNTIME_NOTICES.txt` 與 `bundled-notices.mjs` 及 plugin 副本無差異；`demo.mjs` / `explore.mjs` exit 0；`npm audit --audit-level=high` `0 vulnerabilities`；`npm pack --dry-run` `60` 檔（`637.7 kB` packed / `3.4 MB` unpacked）；`agy plugin validate integrations/antigravity/ariq --strict --json` `findings: []`。

### 已知限制與下一步
- 推送至 PR #15 等待遠端 CI（Node 20 / 22）全綠且無新增重大問題後合併；不升版、不發布、不關閉 Issue #14。

---

## [2026-12-25] 修正 Issue #14 第 1、2 項：`relaxed` 重試診斷與詞彙處理（已完成本地驗證，待建立 PR、CI、CodeRabbit 與 Jarvis 獨立複查；未合併、未升版、未發布、未關閉 Issue #14）

### 摘要
從最新 `main`（`3b09028ab517c72f461a8054ed3cd917ea84a910`）建立獨立分支 `fix/relaxed-retry-diagnostics`，僅修正 Issue #14 第 1、2 項，未改變既有搜尋策略（`RELAXED_WORDS`、`MAX_RELAXED_QUERIES`、`RELAXED_FETCH`、`relaxQuery`）與請求預算，未新增依賴，未修改版號（維持 `0.2.0-alpha.4`）或無關功能。

### 新增與變更
- **`src/application/search-repos.ts`：**
  1. 抑制不實的通用零結果提示：`allSearchesCompletedEmpty` 僅於所有 `completedOutcomes` 之原始狀態與（若有）`relaxed.status` 皆為 `'empty'` 時，才附加 `"No GitHub matches across N query(ies)..."`；當 `relaxed` 重試發生 `rate_limited`、`failed`、`budget_capped` 或 `partial` 時不再緊接輸出通用零結果提示。
  2. `hasFailureOrCap` 納入 `relaxed?.status`：抽出 `isFailureOrCapStatus()` 共用判斷（`'partial' | 'failed' | 'rate_limited' | 'budget_capped' | 'privacy_rejected'`），同時檢查 `q.status` 與 `q.relaxed?.status`，確保 `relaxed` 失敗或受限時回傳 `budget.sessionGaps`。
  3. `droppedTerms` 去重並維持穩定順序：抽出 `extractDroppedTerms()` 與 `dedupeTerms()`，排除已保留的前 `RELAXED_WORDS` 詞與 `FILLER_WORDS`，並以不分大小寫去重、保留首次出現之大小寫與順序；`rankByDroppedTerms()` 亦改以去重後詞彙計分，避免重複詞彙灌水排序。
  4. 釐清 `unmatchedTerms` 僅為 metadata 子字串比對：於 `QueryOutcome['relaxed']` 新增選配 `unmatchedTermsBasis?: 'metadata_substring_only'`（僅於 `resultCount > 0 && droppedTerms.length > 0` 時輸出），更新 JSDoc 與 `gaps` 揭露文字，明示未提及不代表缺少功能、有提及亦不代表確實支援。
- **`skills/ariq/SKILL.md`（已透過 `npm run sync-skills` 同步至 `integrations/antigravity/ariq/skills/ariq/SKILL.md`）：** 同步補充 `unmatchedTerms` 僅檢查 `name`/`description`/`topics` 子字串之提醒。
- **`test/application/relaxed-search.test.ts`：** 新增 8 組回歸測試（含正常 `ok`、恢復 `ok`、全詞命中仍標示 `metadata_substring_only`、真零結果 `empty`、限流 `rate_limited`、網路失敗 `failed`、預算耗盡 `budget_capped`、部分結果 `partial`（0 筆／1 筆）、3 組混合查詢情境，以及 `extractDroppedTerms`／`rankByDroppedTerms` 去重穩定排序）。
- **未變更邊界：** 未修改 `scripts/scoped-manager.mjs`、`parseClaudeMcpGet`、`editAntigravityJsonConfig`、`.github/workflows/ci.yml`、`package.json` 或 `package-lock.json`。

### 驗證結果（本機 macOS arm64 / Node `v26.14.0` 實際執行）
- **Red check（套用修正前先跑新測試）：** `npm test -- test/application/relaxed-search.test.ts` → **`7 failed | 9 passed (16)`**，明確捕捉缺失 `unmatchedTermsBasis`、`rate_limited`/`failed`/`budget_capped`/`partial`/mixed 洩漏 `"No GitHub matches across"`，以及 `droppedTerms`/`unmatchedTerms` 含重複詞彙（`photo`, `ocr`, `PHOTO`, `recipe`）。
- **`npm ci`：** exit 0，`added 147 packages`，`found 0 vulnerabilities`。
- **`npm run check`：** exit 0，`sync-skills` 完成，`tsc --noEmit` 0 錯誤，建置 `dist/server.mjs`（`1.4mb`）與 `dist/config-parsers.mjs`（`78.0kb`），**`30/30` 測試檔、`301/301` 測試通過**（原 `293` + 新增 `8`）。
- **CI 對齊與驗證：** `git diff --check` exit 0；`diff -ru skills integrations/antigravity/ariq/skills` 無差異；`RUNTIME_NOTICES.txt` 與 `bundled-notices.mjs` 及 plugin 副本無差異；`node scripts/demo.mjs` 與 `node scripts/explore.mjs` exit 0；`npm audit --audit-level=high` `0 vulnerabilities`；`npm pack --dry-run` `60` 檔（`637.6 kB` packed / `3.4 MB` unpacked）；`agy plugin validate integrations/antigravity/ariq --strict --json` `findings: []`。

### 已知限制與下一步
- **待執行：** 推送分支、建立正式 PR（`Refs #14`）、等待 Node 20 / 22 遠端 CI 與 CodeRabbit 審查，交由 Jarvis 獨立複查；本輪不自行合併、不採納審查修改、不升版發布、不關閉 Issue #14。
- **未於本輪處理之項目：** Issue #14 第 3、4 項維持原狀未動；活體宿主對話與跨 OS 相容性仍依 Issue #10 追蹤。

---

## [2026-12-25] ARIQ v0.2.0-alpha.4 最終工程驗收與發布準備（本地驗證全通過，待 PR、遠端 CI、合併與公開下載驗收）

### 摘要
完成 Claude Phase 2.1 交付包（`e4435fb` 基準）之五項工程驗收且無阻擋性問題，套用已審核之整合 patch（`b061428`，`git write-tree` `f50d36de332b9428597c02de54e6dd192ac9f7bd`），並於 `fix/claude-merge-doctor-search-alpha4` 升版準備 **`0.2.0-alpha.4`**。未混入任何實驗性 patch（`MULTISOURCE_PROTOTYPE`、`ADAPTIVE_DISCOVERY`、`DISCOVERY_RANKING_EXPERIMENT`），不發布 npm，不關閉任何既有 Issue，亦不宣稱節省 Token 或提升整體回答品質。

### 新增與變更
- **三項產品修正（`b061428`）：**
  1. Claude Code `.mcp.json` 無損合併（共用打包 `jsonc-parser` 編輯器）：保留其他 server、未知頂層鍵、CRLF/Tab 與超出 `Number.MAX_SAFE_INTEGER` 之整數（含 `1e400`）；維持拒收無效 JSON 與重複鍵且不改原檔；支援 `alpha.3` receipt 升級及 `claude mcp remove ariq` 移除註冊後之卸載清理（`update` 仍拒絕）。
  2. 分層 `doctor` 與 Claude Code `--host-cli` 狀態誠實揭露：新增 `stages`（`installed` / `registered` / `userApproval` / `hostConnected` / `hostToolsUsable`）、`verifiedUpTo`、`localBundleProbe`、`registeredCommand` 靜態檢查（絕不執行專案設定檔／receipt 指定之任意命令）與 fail-closed `parseClaudeMcpGet()`。
  3. 零結果搜尋有界備援與 `SKILL.md` 查詢指引：對已完成且 `empty` 之純文字查詢（>3 詞）最多重試 3 條（各 1 次、計入既有請求預算、重新通過隱私過濾），取回單頁 20 筆並依被捨棄詞於 metadata 出現數本機重排（不看星數），保留原查詢 `status: "empty"` 與 `relaxed.droppedTerms` / `unmatchedTerms`；修正連字號結尾舊帳號名稱（`bk201-`）及單筆無法解析項目導致整頁失敗問題（改略過並標 `partial`）。
- **版本同步（`0.2.0-alpha.3` → `0.2.0-alpha.4`）：** `package.json`、`package-lock.json`（僅同步根層與 `packages[""]`）、`plugin.json`、`.claude-plugin/plugin.json`、`.codex-plugin/plugin.json`、`integrations/antigravity/ariq/plugin.json`、`src/main.ts`、`skills/ariq/SKILL.md`（同步至 `integrations/antigravity/ariq/skills/ariq/SKILL.md`）、`scripts/explore.mjs`、`.github/ISSUE_TEMPLATE/bug_report.yml` 及 4 份版本一致性測試檔。保留舊版 Needle 遷移清單與歷史文件未動。
- **文件更新：** 更新 `CHANGELOG.md`、新增 `docs/RELEASE_NOTES_v0.2.0-alpha.4.md`、更新 `README.md` / `README.zh-TW.md` 與 `docs/platform-compatibility.md`（如實區分已驗證與未驗證宿主狀態）。

### 驗證結果（本機 macOS arm64 / Node `v26.14.0` 實際執行）
- **Phase 2.1 交付包稽核（套用前）：** `SHA256SUMS.txt` 全數 OK；驗證器離線測試 **`23/23`** 通過（含缺 `tool_result` 反例 → `UNVERIFIED`, exit `2`）；變異檢查 **`31/31`** 防線全數捕捉；隔離真實 Claude Code `2.1.355` `--preflight` → `UNVERIFIED` exit `2`（`setup: PASS`、`userApproval: pending`、`stoppedAt: before_login`）；搜尋研究 `SEAL.sha256` 全 OK、`production-order.mjs` 對正式 `searchRepos()` 重放與 `prod-saved.json` / `prod-full.json` 零位元組差異、`consistency-check.py` `17/17`、`score.py` 確認 D(20)=`1.62` vs B=`0.94`（`+0.68 >= +0.30`，敏感度 `+0.71`）。
- **`npm ci` / `npm run check`（`0.2.0-alpha.4`）：** `npm ci` `added 147 packages`、`0 vulnerabilities`；`tsc --noEmit` `0` 錯誤；**`30/30` 測試檔、`293/293` 測試通過**；`dist/server.mjs`（SHA-256 `2301876f2b4bbd412a9744e3402e931b5ee8d1033a28c03120af64418ae0d44b`）、`dist/config-parsers.mjs`（`78.0kb`，SHA-256 `eeb1d4ac864d7e3ea27bd695dc5e0aaeeec73d89a315f9ed8fbec5cfea0d320e`）。
- **同步／授權／稽核／Plugin／連結／隱私：** `skills/` 同步無差異；`RUNTIME_NOTICES.txt` 與 `bundled-notices.mjs` 及 plugin 副本無差異；離線 demo 通過；`npm audit --audit-level=high` / `npm audit` / `npm audit --omit=dev` 三皆 `0 vulnerabilities`；`agy plugin validate integrations/antigravity/ariq --strict --json` `findings: []`；相對 Markdown 連結 `35/35` OK；`git diff --check e4435fb` 0 錯誤；隱私掃描 `0` 命中。
- **`npm pack` 與安裝生命週期（`/tmp` 隔離環境）：** `ariq-0.2.0-alpha.4.tgz` 共 **60 檔**（`636.8 kB` packed / `3.4 MB` unpacked）；真實公開 `v0.2.0-alpha.3` tarball 升級至 `alpha.4` 通過（含保留其他 server 與大整數 `9007199254740993`、隔離 `CLAUDE_CONFIG_DIR` 呼叫真實 Claude CLI `2.1.355` 正確回報 `pending_approval` exit `2`、卸載無殘留）；全新 `alpha.4` Claude（CRLF/Tab/大整數）、Codex project（無 Python）與 Antigravity user（隔離 `HOME`）生命週期全數通過零殘留。

### 已知限制與未驗證項目
- **待執行（於本筆 commit 時）：** 遠端 PR Node 20 / 22 CI、合併 `main`、最終 `main` CI、tag `v0.2.0-alpha.4` / GitHub Pre-release 發布、公開下載 checksum 與解壓驗收、以及非阻擋性 Issue 記錄與既有 Issue 進度更新。
- **尚未驗證之宿主能力：** Claude Code 互動核准後連線、明確 `/ariq` 活體對話與閒聊不觸發；Codex CLI 活體模型對話；Windows 全部；Antigravity 活體 ACP 為 `v0.2.0-alpha.3` 實測，`v0.2.0-alpha.4` 未重跑。
- **研究與效能聲明：** 無證據顯示 ARIQ 節省端對端總 Token 或提升整體回答品質；非阻擋性程式改善項目將另開 Issue 追蹤。

---

## [2026-12-24] 發布 ARIQ v0.2.0-alpha.3 準備與最後 P3 修正（本地驗證全通過，待 PR、CI、合併與公開下載驗收）

### 摘要
Jarvis 完成第二輪 Linux Node.js `24.24.0` + Codex CLI `0.172.0-alpha.2` 獨立驗收（Conditional GO），本輪先完成最後一項 P3 修正（`19c564b`），再於 `fix/installation-reliability` 準備升版 **`0.2.0-alpha.3`**。未混入其他三份實驗 patch，不發布 npm，不關閉任何 Issue。

### 新增與變更
- **P3 修正（`19c564b`）：** `scripts/scoped-manager.mjs` 之 `parseAgyMcpListMatch()` 將任何首欄為 `ariq` 但格式不完整／無法解析之列（例如 `ariq stdio disabled`）一律 fail-closed 回傳 `false`；於 `test/regressions/scoped-manager.test.ts` 補齊 4 組回歸斷言。
- **版本同步（`0.2.0-alpha.2` → `0.2.0-alpha.3`）：** `package.json`（保留 `dist/config-parsers.mjs` 於 `files`）、`package-lock.json`（僅同步根層與 `packages[""]` 版本號）、`plugin.json`、`.claude-plugin/plugin.json`、`.codex-plugin/plugin.json`、`integrations/antigravity/ariq/plugin.json`、`src/main.ts`、`skills/ariq/SKILL.md`（同步至 `integrations/antigravity/ariq/skills/ariq/SKILL.md`）、`scripts/explore.mjs`、`.github/ISSUE_TEMPLATE/bug_report.yml` 及 4 份版本一致性測試檔。保留舊版 Needle `0.2.0-alpha.1` 遷移清單與歷史文件未動。
- **文件更新：** 更新 `CHANGELOG.md`、新增 `docs/RELEASE_NOTES_v0.2.0-alpha.3.md`、更新 `README.md` / `README.zh-TW.md` 與 `docs/platform-compatibility.md`（如實區分 Antigravity 活體、Codex CLI registry/lifecycle、Claude Code 與 Windows 狀態）。

### 驗證結果（本機實際執行）
- **`npm ci` / `npm run check`：** `29/29` 測試檔、**`264/264` 測試通過**；`tsc --noEmit` 0 錯誤；`dist/server.mjs`（SHA-256 `666f8da6c2873ffae23e349e3ba4087f74a0bd5e770c5cc0b8059c7fc84552f5`）、`dist/config-parsers.mjs`（`78.0kb`，SHA-256 `eeb1d4ac864d7e3ea27bd695dc5e0aaeeec73d89a315f9ed8fbec5cfea0d320e`）。
- **同步／授權／稽核／Lint／隱私：** `skills/` 同步無差異；`RUNTIME_NOTICES.txt` 與 `bundled-notices.mjs` 及 plugin 副本無差異；`npm audit` / `npm audit --omit=dev` 雙皆 `0 vulnerabilities`；`agy plugin validate integrations/antigravity/ariq --strict --json` `findings: []`；`git diff --check 941dbc1..HEAD` 0 錯誤；隱私掃描 `0` 命中。
- **`npm pack --dry-run`：** `ariq-0.2.0-alpha.3.tgz`，**60 檔**（`631.2 kB` packed / `3.4 MB` unpacked），確認含 `dist/config-parsers.mjs` 與 `dist/server.mjs`。
- **相對 Markdown 連結：** `35/35` 通過（0 損毀）。

### 待執行與未驗證項目（於本筆 commit 時）
- 遠端 PR Node 20 / 22 CI、合併 `main`、最終 `main` CI、tag / GitHub Pre-release 發布、公開下載驗收（含隔離 AGY 活體測試）與 Issue #10 留言皆待下一步執行驗證。
- Codex CLI 活體模型對話、Claude Code 活體模型對話與 Windows 仍**未驗證**；端對端 Token 節省仍**未證明**。

---

## [2026-12-23] 修正 Jarvis 獨立複查問題（P1-1、P1-2、P2-1、P2-2）於 `fix/installation-reliability`（本地分支完成且驗證，未合併、未推送、未升版、未發布）

### 摘要
針對 Jarvis 於 Linux Node.js `24.24.0` + Codex CLI `0.172.0-alpha.2` 複查回報之四項問題，於既有本地分支 `fix/installation-reliability` 完成最小且成熟的根本修正。未擴充其他產品功能，未合併 `main`，未推送，未升版（維持 `0.2.0-alpha.2`），未關閉 Issues `#1`–`#10`。

### 新增與變更（Commit `f223a00`）
- **P1-1（Antigravity JSON 精度損失與重複鍵）：** 新增零傳遞依賴之 `jsonc-parser@^3.3.1`（MIT）打包進 `dist/config-parsers.mjs`（共 `42.5 KB`）。`inspectJsonConfig()` 執行嚴格 RFC 8259 檢查並透過 streaming visitor 偵測任一層級重複鍵（拒絕模糊設定且不改動原檔）；`editAntigravityJsonConfig()` 透過 `modify` + `applyEdits` 局部編輯 `mcpServers.ariq`，並於寫入前對無關頂層鍵執行原文 slice 相等驗證、對無關 `mcpServers.*` 鍵執行 scanner raw token 相等驗證（涵蓋 `9007199254740993` 等大整數，杜絕 `JSON.parse` / `JSON.stringify` 精度損失）。`receipt.json` 新增記錄 `mcpServersCreated`，卸載時可恢復原本無 `mcpServers` 鍵的設定檔。
- **P1-2（既有無效／falsy `ariq` 鍵所有權）：** `scripts/scoped-manager.mjs` 在 Codex、Claude、Antigravity 三宿主全面改用顯式 `hasAriqKey`（取代 `oldEntry !== null` / `if (oldEntry)`）。既有 `ariq: null`、`false`、`""`、`0`、`[]`、`{}` 或其他物件一律判為 `configured_other` / `conflict_or_other_entry`，`install` 拒絕接管、`update`/`uninstall` 拒絕修改並逐位元保留原檔。
- **P2-1（移除自製 TOML 解析器）：** 移除 `scripts/toml-parse.mjs`，改以成熟且零傳遞依賴之 `smol-toml@^1.9.1`（BSD-3-Clause，`integersAsBigInt: 'asNeeded'`、`maxDepth: 64`）打包進 `dist/config-parsers.mjs`，避免自製日期／整數解析風險（含 `0001-01-01`、`0099-12-31` 與 64-bit 整數精度）。`scripts/build.mjs` 新增第二個 `esbuild` 入口（`mainFields: ['module', 'main']` 以選用 `jsonc-parser` ESM 入口），`scripts/bundled-notices.mjs` 同步掃描並更新 `RUNTIME_NOTICES.txt` 與 `THIRD_PARTY_NOTICES.md`（及 Antigravity plugin 副本）；`package.json` `files` 以 `dist/config-parsers.mjs` 取代 `scripts/toml-parse.mjs`。
- **P2-2（`parseAgyMcpListMatch` 重複／矛盾列與 ACP 證據蒐集）：** `parseAgyMcpListMatch()` 改為收集全部 `ariq` 列，僅在 `ariqRows.length === 1` 且符合 `stdio`、`enabled` 與完整命令字串時回傳 `true`（重複或矛盾列一律 fail-closed）。另修正隔離 ACP 腳本，分離紀錄 `filesystemSchemaDiscovery`（session 建立後 5 秒）、`filesystemSchemaDiscoveryPostTurn`（對話後）與 `conversationObservedSchemaReads`（對話實際讀取）。
- **文件更新：** 同步更新 `docs/scoped-installation.md`、`README.md`、`README.zh-TW.md` 說明 bundled `smol-toml` + `jsonc-parser`、無損 JSON 局部編輯、重複鍵拒收與 `conflict_or_other_entry` 狀態。

### 驗證結果（本機 macOS arm64 / Node `v26.14.0` / `agy 1.6.3` 實際執行）
- **`npm ci` / `npm run check`：** `29/29` 測試檔、**`264/264` 測試通過**（較上輪 `256` 再增 `8` 組回歸，含 `9007199254740993`/`9007199254740995` 無損、`ariq: null/false/""/0/[]/{}` 全宿主拒接、重複 JSON 鍵拒收、`d = 0001-01-01` 與 `parseAgyMcpListMatch` 重複／矛盾列測試）。
- **同步／授權／稽核／Lint／隱私：** `skills/` 同步無差異；`RUNTIME_NOTICES.txt`（含 `jsonc-parser@3.3.1`、`smol-toml@1.9.1`）與 `bundled-notices.mjs` 及 plugin 副本無差異；`npm audit` / `npm audit --omit=dev` 雙皆 `0 vulnerabilities`；`agy plugin validate integrations/antigravity/ariq --strict --json` **`findings: []`**；`git diff --check 941dbc1..HEAD` 0 錯誤；隱私與機密掃描 `0` 命中。
- **隔離解壓 `.tgz` 實測（免 `npm install`）：** Antigravity user-scope 完整生命週期通過（`homeRemaining: []`）；Jarvis P1-1 原題（`9007199254740993`）安裝與卸載後均完整保留且 `other` 保留；Jarvis P1-2 原題（`"ariq": null`）`doctor` exit `2`（`conflict_or_other_entry`）、`install` exit `1`、原檔不變；Jarvis P2-1 原題（`d = 0001-01-01`，`PATH=/nonexistent-no-python`）安裝／診斷／卸載還原原位元組；`npm install <tgz>` bin `--version` 回傳 `0.2.0-alpha.2`。
- **隔離 `agy 1.6.3 acp` 活體驗證（`--app-data-dir ariq-alpha3-review-e2e-r2 --include-default-customizations=false`，真實 `~/.gemini/config/mcp_config.json` SHA-256 `d32e4a1b...` 未變動）：**
  - `filesystemSchemaDiscovery`（session 建立後 5s 內）：plugin MCP 尚未惰性落地，僅見全域 `needle/`。
  - `filesystemSchemaDiscoveryPostTurn`（對話後）：`ariq_ariq/` 完整出現全部 **7** 份 `ariq_*.json` schema。
  - `conversationObservedSchemaReads`：本輪對話實際讀取 `ariq_explore.json`、`ariq_inspect_repo.json`、`ariq_search_repos.json`（3 份）。
  - 一般對話不誤觸發：`end_turn`（`4,232 ms`、`0` 工具呼叫）。
  - 明示 `/ariq search quick lightweight zero-dependency TypeScript TOML parser`：`end_turn`（`45,421 ms`、`9` 工具呼叫，載入 `SKILL.md`＋3 份參考檔並執行真實 `ariq_search_repos`＋網頁搜尋）。

### 已知限制與未驗證項目
- **`smol-toml` legacy Date 特性（Node 20 相容取捨）：** `smol-toml` 預設 `useLegacyDate: true` 會將 `2026-02-30` 依 JS `Date` 規則進位為 `2026-03-02`（使用 `useLegacyDate: false` 則會拋出 `Temporal error`，但 Node 20/22 無原生 `Temporal`）。為維持 Node 20+ 相容且不自製日期解析器，本輪保留預設並於測試註記此行為。
- **尚未合併／未推送／未升版／未發布：** 停於本地 `fix/installation-reliability`；Codex CLI 與 Claude Code 活體對話（本機無 CLI）與 Windows 仍未驗證；不宣稱節省 Token 或優於原生 AI。

---

## [2026-12-23] 獨立審查 Friday 交付包並準備 `fix/installation-reliability`（本地分支完成且驗證，未合併、未推送、未升版、未發布）

### 摘要
以公開 `main`（`941dbc165b6354895d39442e54fb0f7a49acaefb`，`v0.2.0-alpha.2`）為基準，驗證 Friday 交付包 `SHA256SUMS`（`132/132` OK，0 不符／遺漏／未列），建立獨立分支 `fix/installation-reliability` 優先整合 `INSTALLATION_FIX.patch`，修正多項缺陷、移除 Python 3.11+ 相依、補齊 Antigravity user-scope 安全註冊與 `agy` doctor 檢查，並升級雙語新手文件。另三份 patch 僅於隔離暫存 worktree 審查測試，未混入本分支。

### 新增與變更（Commit 1–4）
- **`3f55b32`：** 套用 `INSTALLATION_FIX.patch` 並修正 `docs/scoped-installation.md` 第 28 行 trailing whitespace（`28/28` 檔、`202/202` 測試通過）。
- **`2afaa0b`：** 新增零相依 fail-closed 純 Node.js TOML 1.0 解析器 `scripts/toml-parse.mjs`（加入 `package.json` `files`），取代 `scripts/scoped-manager.mjs` 內 `python3` `tomllib` 呼叫；強化 `receipt.json` / `.mcp.json` 損毀容錯、`dist/server.mjs` 缺檔提示、`doctor` `runtimeStatus` 診斷（`current`/`outdated`/`modified`/`missing`/`unverified`）、`scripts/cli.mjs` `--version`、以及 `scripts/install.mjs` 完整祖先目錄 symlink 防護（涵蓋 `destRoot`、receipt、legacy receipt、Claude `.mcp.json` 與寫入前檢查）；新增 `test/regressions/toml-parse.test.ts`（含對 Python `tomllib` 差分測試）與 scoped-manager 邊界測試（`29/29` 檔、`253/253` 測試通過）。
- **`1ece0d1`：** 新增 `--host antigravity --scope user` 明示註冊（局部合併 `~/.gemini/config/mcp_config.json`，保留既有與後續新增之其他伺服器與頂層鍵）、明確拒絕 `--host antigravity --scope project`（不靜默升格全域），以及 `doctor --host antigravity --scope user --host-cli <abs-agy>`（讀取 `agy mcp list` 驗證註冊）；補齊 3 組測試（`29/29` 檔、`256/256` 測試通過）。
- **`8f2fa83`：** 重寫 `docs/scoped-installation.md` 並更新 `README.md`、`README.zh-TW.md`，補上 MCP 新手說明（Skill vs MCP Server）、各宿主觸發方式、支援搜尋來源、未驗證項目與常見錯誤排除表；不宣稱省 Token 或優於原生 AI（相對連結 `34/34` 通過）。

### 驗證結果（本機 macOS arm64 / Node `v26.14.0` / `agy 1.6.3` 實際執行）
- **`npm ci` / `npm run check`：** `29/29` 測試檔、**`256/256` 測試通過**（基準 `189` 項未刪減，淨增 `67` 項）；`tsc --noEmit` 0 錯誤。
- **同步／授權／稽核／Lint：** `diff -ru skills integrations/antigravity/ariq/skills` 無差異；`RUNTIME_NOTICES.txt` 與 `bundled-notices.mjs` 及 plugin 副本無差異；`npm audit` 與 `npm audit --omit=dev` 雙皆 `0 vulnerabilities`；`agy plugin validate integrations/antigravity/ariq --strict --json` **`findings: []`**；`git diff --check 941dbc1..HEAD` 0 錯誤；隱私與機密掃描 `0` 命中。
- **隔離 tarball 生命週期（免 `npm install`）：** Antigravity user scope（安裝 → `agy mcp list` 驗證 `stdio enabled` → `doctor` 含/不含 `--host-cli` → 竄改 Skill → 刪除 config → 過期 runtime → 更新 → 卸載零殘留）與 Codex project scope（`PATH=/nonexistent-no-python` 無 Python 驗證安裝／診斷／卸載零殘留）全數通過；`npm install` 匯入 `.tgz` 後 `./node_modules/.bin/ariq --version` 回傳 `0.2.0-alpha.2`。
- **隔離 `agy 1.6.3 acp` 真實對話驗證（`--app-data-dir ariq-alpha3-review-e2e --include-default-customizations=false`，真實 `~/.gemini/config/mcp_config.json` SHA-256 未變動）：**
  - 7 份 `ariq_*.json` schema 皆於隔離 `mcp/ariq_ariq/` 被發現。
  - 一般對話不誤觸發：`end_turn`（`4,157 ms`、`0` 工具呼叫）。
  - 明示 `/ariq search quick lightweight zero-dependency TypeScript TOML parser`：`end_turn`（`42,068 ms`、`13` 工具呼叫，載入 `SKILL.md`＋`mode-search.md`＋`depth-and-budgets.md`＋`evidence-rules.md`，執行真實 `ariq_search_repos`＋網頁搜尋，誠實標示 `Incomplete (quick mode)`）。
- **另三份 patch 隔離 worktree 獨立審查（已清除暫存 worktree，未混入本分支）：**
  - `MULTISOURCE_PROTOTYPE.patch`：`29/29` 檔、`229/229` 通過；`crates toml` HTTP 200 回傳 3 筆 metadata（已包不可信邊界）；重現 `C++`/`C#`/`node.js`/`3D` 遭保守 regex 阻擋（`gltf` 通過）。
  - `ADAPTIVE_DISCOVERY.patch`：`28/28` 檔、`190/190` Vitest + `30/30` `controller.test.mjs` 通過；`fork.ndjson` 重播與 skill 同步通過。
  - `DISCOVERY_RANKING_EXPERIMENT.patch`：`29/29` 檔、`194/194` 通過（預設關閉，旗標 `ARIQ_EXPERIMENT_DIVERSIFY=1`）。

### 已知限制與未驗證項目
- **未合併／未推送／未升版／未發布：** 停於本地 `fix/installation-reliability`，`main` 維持 `941dbc165b6354895d39442e54fb0f7a49acaefb`，`package.json` 維持 `0.2.0-alpha.2`，未關閉 Issues `#1`–`#10`，待本人與 Jarvis 最終複查。
- **未驗證宿主／平台：** 本機無 `codex` 與 `claude` CLI，其活體對話仍**未驗證**；Windows 權限／路徑與 POSIX ACL／xattrs 亦**未驗證**。
- **TOML 1.0 vs 1.1：** `scripts/toml-parse.mjs` 嚴格採 TOML 1.0（拒絕 inline table 尾隨逗號），較 Python 3.15 `tomllib`（TOML 1.1）更保守 fail-closed。
- **不宣稱未實測數據：** 尚未證明相較原生 AI 節省端對端總 Token 或整體優於原生 AI。

---

## [2026-12-23] 發布 ARIQ v0.2.0-alpha.2 準備（本地全套驗證通過，待推送、遠端 CI 與 Release 驗收）

### 摘要
從已確認 CI 全綠之 `main`（`a84703597711c648aa0cfb37ebf1ea095c587185`，GitHub Actions run `51222771564`）準備正式修復版 Pre-release **`v0.2.0-alpha.2`**。本版不含新產品功能，不發布 npm，不修改舊 `v0.2.0-alpha.1` tag 或既有歷史紀錄。

### 新增與變更
- **版本同步（`0.2.0-alpha.1` → `0.2.0-alpha.2`）：** `package.json`（並將 `CHANGELOG.md` 加入 `files`）、`package-lock.json`（僅同步根層與 `packages[""]` 版本號，保留已於 Node 20/22 嚴格 `npm ci` 驗證之相依樹）、`plugin.json`、`.claude-plugin/plugin.json`、`.codex-plugin/plugin.json`、`integrations/antigravity/ariq/plugin.json`、`src/main.ts`、`skills/ariq/SKILL.md`（已同步至 `integrations/antigravity/ariq/skills/ariq/SKILL.md`）、`scripts/explore.mjs`、`.github/ISSUE_TEMPLATE/bug_report.yml`，以及版本一致性測試（`test/regressions/v0.2.0-public-alpha.test.ts`、`test/regressions/v0.1.3-regressions.test.ts`、`test/regressions/v0.1.4-regressions.test.ts`、`test/infrastructure/mcp-stdio.e2e.test.ts`）。
- **保留未動邊界：** 舊版 Needle SHA-256 遷移清單與測試（`scripts/legacy-manifests.mjs`、`scripts/install.mjs`、`test/regressions/ariq-migration.test.ts`、`test/regressions/v0.1.3-regressions.test.ts` 之 `LEGACY_VERSION_ORDER`）、既有 `alpha.1` 歷史文件（`docs/RELEASE_NOTES_v0.2.0-alpha.md`、`docs/PRE_PUBLIC_CHECKLIST.md`、`docs/community/issue-drafts/README.md`）。
- **新增與更新文件：** 新增 `CHANGELOG.md` 與 `docs/RELEASE_NOTES_v0.2.0-alpha.2.md`；更新 `README.md`、`README.zh-TW.md`（新增 GitHub Release tarball 安裝選項、一致化版本與指令）及 `docs/platform-compatibility.md`（明確註記隔離 `agy 1.6.2` ACP 實機走查於 `v0.2.0-alpha.1` 執行）。

### 驗證結果（本機實際執行）
- **`npm ci`：** `added 145 packages, and audited 146 packages in 1s`，`0 vulnerabilities`。
- **`npm run check`：** `sync-skills`、`tsc --noEmit`（0 錯誤）、`build`（`dist/server.mjs` `1.4mb`，SHA-256 `3b090b712ad63e030362517e8c15cb0221e857b1293c6a270d3ed951e5faccaf`）、`vitest run`（**27/27 測試檔、189/189 測試通過**）。
- **同步與授權清單比對：** `diff -ru skills integrations/antigravity/ariq/skills` 無差異；`bundled-notices.mjs` 與 `RUNTIME_NOTICES.txt` 及 plugin 副本無差異。
- **`npm audit --audit-level=high` / `npm audit --omit=dev`：** 雙皆 **`0 vulnerabilities`**。
- **`agy plugin validate integrations/antigravity/ariq --strict --json`：** **`findings: []`**（`mcpServers: 1`、`rules: 1`、`skills: 1`）。
- **`npm run demo` / `npm run demo:explore`：** 雙皆正常退出（exit 0）。
- **`npm pack --dry-run`：** `ariq-0.2.0-alpha.2.tgz`，共 **54 檔**（`597.7 kB` packed / `3.3 MB` unpacked），含 `CHANGELOG.md`，無測試或私有檔。
- **相對 Markdown 連結檢查（`README.md`、`README.zh-TW.md`、`CHANGELOG.md`、`docs/RELEASE_NOTES_v0.2.0-alpha.2.md`）：** **32/32 通過（0 損毀）**。

### 已知限制與未驗證項目（於本筆 commit 時）
- **尚未推送／未驗收：** 遠端 `main` CI、annotated tag `v0.2.0-alpha.2`、GitHub Pre-release 上傳、舊 `v0.2.0-alpha.1` Release 說明置頂警語，以及從公開 Release 重新下載之乾淨環境驗收，皆待下一步執行驗證。
- **未驗證宿主：** Codex CLI 與 Claude Code 活體對話仍**未驗證**；本版亦未重跑隔離 ACP LLM 走查。
- **未證明項目：** 相較原生 AI 宿主之端對端 Token 節省仍**未證明**。
- **npm 暫緩：** `ariq` / `ariq-mcp` 尚未發布至 npmjs.org。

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
