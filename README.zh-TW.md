# ARIQ

**Adaptive Research, Inquiry & Questioning**

*Discover what you didn't know to ask.*

ARIQ 是一個專為開發者與 AI 代理設計的**手動觸發、唯讀研究夥伴**，幫你在動手造輪子前先看清已經有哪些工具、可能漏掉了什麼路線，以及真正值得自己打造的部分。本專案原名 **Needle**，現正式更名為 **ARIQ**。

[English](./README.md) · [快速開始](#快速開始) · [相容性矩陣](#相容性矩陣) · [從舊版 Needle 安全遷移](#從舊版-needle-安全遷移) · [願景](#願景--為什麼我們做這個專案) · [目前限制](#目前限制) · [更新日誌](./CHANGELOG.md) · [Release Notes](./docs/RELEASE_NOTES_v0.2.0-alpha.5.md)

> **狀態：** `v0.2.0-alpha.5`（Public Alpha）· MIT 授權 · 執行環境 Node.js `>=20` · 唯讀且無強制 API 金鑰 · 單一主要 Skill（`ariq`）

```text
你：    /ariq quick 我想改善表單狀態管理，但不確定哪條路線適合
ARIQ：  [1] 先執行低成本公開搜尋（不先拋出制式問卷）
        [2] 提出 2–4 種附來源收據的技術路線（區分 lead 與 inspected）
        [3] 只有答案會改變下一步搜尋時，才問 1 個關鍵問題（也可跳過）
        [4] 誠實揭露缺口：未執行的後續搜尋、查詢偏離、重複或舊資料
        [5] 最終決定權永遠在你手中——唯讀、不安裝、不自動寫檔
```

---

## 為什麼需要 ARIQ？

直接問 AI 編程助手時，常見的問題包括：
- 仰賴訓練記憶與高 Star、常見的框架。
- 省略檢查實際檔案、Commit SHA、授權條款或維護狀態。
- 還沒確認是否已有現成能力、工作流或小型開源工具，就急著開始寫程式。

| | 直接問 AI | 使用 ARIQ（`/ariq`） |
|---|---|---|
| 觸發方式 | 每句提問都立即作答 | **僅手動觸發**（`/ariq` 或 `$ariq`） |
| 起手動作 | 常直接猜測或先丟一串問題 | **先搜尋**，每輪最多只問 1 個會改變搜尋方向的分支問題 |
| 證據紀律 | 記憶與未查證說法混雜 | 釘選 GitHub Commit SHA、`#Lstart-Lend` 永久連結、區分 `lead` 與 `inspected` |
| 低 Star 工具 | 容易被熱門專案淹沒 | **不設 Star 下限**，跨查詢輪詢合併（round-robin） |
| 缺漏與失敗 | 容易被寫成「找不到／沒有人做過」 | 明確區分 `empty`、`partial`、`rate_limited`、`failed`、`privacy_rejected`、`budget_capped` |
| 未完成研究 | 常含糊帶過當成完成 | 明確揭露（`incomplete`、`leads_only`、`queryDeviations`、`noGainSearches`） |

**什麼時候不要用 ARIQ：** 已知語法查詢、日常寫程式、閒聊發想，或一般助手已經能直接回答的事實問題，請繼續直接問 AI。

---

## 單一主要 Skill 入口與內部模組化能力

為了減少使用者選單污染，ARIQ 只安裝**一個主要 Skill（`ariq`）**，內部按需載入模組化參考文件：

| 指令 | 內部模組參考 | 用途 |
|---|---|---|
| `/ariq [主題]` | 內建探索流程 | 「先搜尋、必要時一問」的自適應探索流程 |
| `/ariq search [缺口]` | `mode-search.md` | 直接搜尋缺口，不做多餘訪談 |
| `/ariq discover [目標]` | `mode-discover.md` | 將目標拆解為底層能力、工作流、素材與 QA 方法 |
| `/ariq trace [repo] [功能]` | `mode-trace.md` | 釘選 SHA 追蹤入口 → 資料流 → 儲存 → 依賴 → 測試 → 授權 |
| `/ariq compare [領域]` | `mode-compare.md` | 僅明確要求時啟動，商業產品與開源程式碼嚴格分軌（亦支援 `competitors` 別名） |
| `/ariq compose` | `mode-compose.md` | 整理證據並提出 `USE` / `CONTRIBUTE` / `FORK` / `PARTIAL REUSE` / `BUILD` |

所有模式皆支援深度修飾詞（可加或不加 `--`）：`quick`、`standard`（預設）、`deep`。

---

## 快速開始

### 第一次接觸 MCP？先看懂 Skill 與 MCP Server 的差別

如果你從未用過 MCP，ARIQ 只由**兩個小型本機元件**組成，不需要雲端帳號或付費 API：

- **Skill（`skills/ariq/`）** — 寫給 AI 助手的 Markdown 工作流程說明，只有你手動輸入指令時才會啟動（Antigravity / Claude Code 用 `/ariq`，Codex CLI 用 `$ariq`）。
- **MCP Server（`dist/server.mjs`）** — 透過標準輸入／輸出（stdio）啟動的唯讀本機 Node.js 工具程式，提供預設 **7 個 `ariq_*` 工具**（GitHub 搜尋、釘選 SHA 讀檔、研究交接檢查與純記憶體 `ariq_explore` 筆記本）。

「Skill 已安裝」、「MCP 已註冊」、「本機 runtime 通過 `doctor` 握手」與「真實宿主對話確實遵守手動觸發」是**四個彼此獨立的狀態**。完整定義見 [docs/scoped-installation.md](./docs/scoped-installation.md)。

### 1. 方式 A — 從 GitHub Release Tarball 安裝（建議快速試用）

從 [`v0.2.0-alpha.5` GitHub Release](https://github.com/handsomepidian9527/ariq/releases/tag/v0.2.0-alpha.5) 下載 `ariq-0.2.0-alpha.5.tgz` 與 `SHA256SUMS.txt`：

```bash
# 驗證 SHA-256 雜湊（Linux 請改用 sha256sum -c SHA256SUMS.txt）
shasum -a 256 -c SHA256SUMS.txt

# 解壓後直接執行（內含已建置之 dist/server.mjs 與 dist/config-parsers.mjs）
tar -xzf ariq-0.2.0-alpha.5.tgz
cd package
node scripts/explore.mjs
# （或安裝進既有 Node.js 專案：npm install ./ariq-0.2.0-alpha.5.tgz）
```

> **請從 `v0.2.0-alpha.4` 或更早版本升級：** 如果你的 GitHub Token 讀得到私有 repo，舊版可能會回傳其中的內容。`v0.2.0-alpha.5` 只讀取公開 repo。升級前請設定 `ARIQ_ANONYMOUS=1`，或改用只能讀取公開 repo 的 Token。若你是用作用域管理器安裝，請從新套件執行 `update` 指令，然後重新啟動 AI 宿主。

### 2. 方式 B — Clone、安裝並從原始碼建置

**執行環境：** Node.js `>=20`（開發與測試 `npm ci` / `npm test` 需 Node.js `^20.19.0 || ^22.12.0 || >=24.0.0`）。
**選用授權：** 預設免登入即可匿名使用。若要探索多個專案或進行深度研究，請見下方 [選用 GitHub 授權](#4-選用-github-授權多專案或深度研究建議)。

```bash
git clone --branch v0.2.0-alpha.5 --depth 1 https://github.com/handsomepidian9527/ariq.git
cd ariq
npm ci && npm run check
```

### 3. 離線體驗（零宿主設定、零連網、零 API 金鑰）

```bash
npm run demo:explore
```

這會啟動方式 B 建置完成（或方式 A 內附）的**真實本機 stdio MCP 伺服器**（`dist/server.mjs`），以合成離線測試資料（[examples/explore-demo.json](./examples/explore-demo.json)）印出包含預設 **7 個 `ariq_*` 工具**、分支提問與後續追蹤的 JSONL 過程。**不會**呼叫模型、連網或驗證外部網址。

若要查看 GitHub Read Receipt 離線範例：

```bash
npm run demo
```

### 4. 選用 GitHub 授權（多專案或深度研究建議）

ARIQ **無須登入、不強制 API 金鑰、也不需要任何付費 GitHub 方案**——零設定即可匿名體驗（特別適合每個工作階段上限 4 次請求的 `quick` 短名單）。不過，若你需要探索多個專案、閱讀原始碼（`standard` 上限 40 次請求／工作階段、`deep` 上限 80 次請求／工作階段）或使用全文 `ariq_search_code`，建議事先完成 GitHub 授權，以降低研究途中因額度不足而中斷的機率（[GitHub REST API 速率限制文件](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)）：

| GitHub REST API 類型 | 匿名模式 | 一般免費帳號授權 |
|---|---|---|
| **一般 REST API**（中繼資料、目錄樹、讀檔、Commit、CI） | **每小時 60 次**（依 IP 計） | **每小時 5,000 次**（約 83 倍） |
| **Repository Search API**（`ariq_search_repos`） | **每分鐘 10 次** | **每分鐘 30 次** |
| **Code Search API**（`ariq_search_code`） | 不支援（自動退回釘選路徑比對） | **每分鐘 10 次**（全文程式碼搜尋） |

*注意：完成授權可大幅提高配額，但**不保證完全不會限流**——搜尋 API 另有每分鐘獨立限額，且觸發 GitHub 次級限流（secondary rate limit）時仍會回傳 `rate_limited`。*

- **優先推薦（最小權限）：** 建立僅勾選 **Public Repositories（read-only）** 的 GitHub **Fine-grained Personal Access Token**（無須授予私人儲存庫存取權，也無須寫入權限），透過 `ARIQ_GITHUB_TOKEN` 或 `$XDG_CONFIG_HOME/ariq/token`（`~/.config/ariq/token`）提供。
- **與 `gh auth login` 的差異：** 未顯式設定 Token 時會自動回退使用 `gh auth token`，但 `gh auth login` 預設 OAuth 授權範圍通常較廣（往往包含私人 `repo` 權限），並非僅公開唯讀。重視最小權限時建議優先採用僅公開唯讀的 Fine-grained PAT；若只想停用 `gh` 回退，可設定 `ARIQ_NO_GH_TOKEN=1`。
- **務必移除 `ARIQ_ANONYMOUS=1` 並重新啟動：** 預設安裝指令與範例設定檔都會寫入 `ARIQ_ANONYMOUS=1`，以確保初次試用維持零憑證。由於 `ARIQ_ANONYMOUS=1` 優先權最高且會跳過所有憑證讀取，啟用授權時**請務必從 MCP 設定移除 `ARIQ_ANONYMOUS=1`**（手動註冊時省略 `--env ARIQ_ANONYMOUS=1`），並**重新啟動 MCP 伺服器或 AI 宿主**——執行中的伺服器會在整個程序生命週期內快取已解析的 GitHub 來源。*（若你是透過 `scripts/cli.mjs` 安裝，手動編輯受管 MCP 項目會導致後續 `update` 與 `uninstall` 拒絕執行——Codex 會偵測區塊雜湊不符，JSON 宿主則會因不符合 `sameEntry` 而拒收；執行更新或卸載前須先還原或手動整合該項目。）*
- **實際憑證讀取順序**（`src/infrastructure/github/token.ts`）：`ARIQ_ANONYMOUS=1`（強制匿名，跳過所有環境變數與讀檔）→ `ARIQ_GITHUB_TOKEN` → `$XDG_CONFIG_HOME/ariq/token`（或 `$HOME/.config/ariq/token`）→ `GITHUB_TOKEN` → `gh auth token`（若設 `ARIQ_NO_GH_TOKEN=1` 則略過）→ 匿名公開 REST 模式。
- **`v0.2.0-alpha.5` 匿名優先讀取與 Token Fallback 機制：** 啟用 Token 後，搜尋請求（帶 `is:public` 的 `ariq_search_repos` 與全文 `ariq_search_code`）會直接使用 Token；但**讀取儲存庫內容**（中繼資料、Commit、目錄樹、檔案、README、Release、CI）會**優先以匿名方式發送**，由 GitHub 直接保證僅回傳公開內容。唯有匿名每小時額度（依 IP 計 60 次）耗盡後，ARIQ 才會改用你的 Token 直到額度重置，並在釋出內容前確認公開性（同一次工具呼叫內，讀取前可能重用先前的確認，而儲存庫中繼資料查詢則直接檢查該次回應的可見性欄位；額外確認會計入工作階段請求預算，且 Token 絕不用於繞過次級限流；詳見 [SECURITY.md](./SECURITY.md#public-repositories-only)）。

---

## 各宿主安裝說明

### 統一作用域管理器（推薦）

`node scripts/cli.mjs ...`（套件安裝後為 `ariq ...`）會一次安裝私有 runtime 副本、單一 `ariq` Skill 與宿主 MCP 設定，並內建 `doctor` 診斷、失敗回滾與所有權保護，**完全不需安裝 Python**。

```bash
# Antigravity（user scope — 以無損局部編輯合併 ~/.gemini/config/mcp_config.json，保留大整數與其他 MCP）
node scripts/cli.mjs install   --host antigravity --scope user
node scripts/cli.mjs doctor    --host antigravity --scope user --host-cli "$(command -v agy)"
node scripts/cli.mjs update    --host antigravity --scope user
node scripts/cli.mjs uninstall --host antigravity --scope user

# Codex CLI（project 或 user scope — 內建打包 smol-toml 驗證，零 Python 相依）
node scripts/cli.mjs install   --host codex --scope project --target /path/to/your-project
node scripts/cli.mjs doctor    --host codex --scope project --target /path/to/your-project

# Claude Code（project scope — 無損合併 .mcp.json 的 mcpServers.ariq，保留其他 server）
node scripts/cli.mjs install   --host claude --scope project --target /path/to/your-project
node scripts/cli.mjs doctor    --host claude --scope project --target /path/to/your-project
# 接著在該專案執行一次 `claude`，並在詢問時核准 "ariq" MCP server。
node scripts/cli.mjs doctor    --host claude --scope project --target /path/to/your-project --host-cli "$(command -v claude)"
```

> 不帶參數執行 `ariq` / `node scripts/cli.mjs` 仍會啟動 stdio MCP 伺服器。既有設定、遭修改檔案、符號連結與非 ARIQ 管理的同名 `ariq` 項目**絕不**覆寫。詳情與各宿主觸發方式見 [docs/scoped-installation.md](./docs/scoped-installation.md)。

### 手動／舊版安裝腳本

#### Antigravity

```bash
# 安裝單一手動觸發 `ariq` Skill 到指定專案（.agents/skills/ariq/）
npm run install:agy -- --target /path/to/your-project
# （省略 -- --target ... 則安裝至目前目錄）

# 以零憑證匿名模式註冊唯讀 MCP 伺服器
# （使用 "$(command -v node)" 避免 GUI 或背景宿主找不到 Node 20+）
agy mcp add --env ARIQ_ANONYMOUS=1 ariq "$(command -v node)" "$(pwd)/dist/server.mjs"
```

*（亦可驗證並載入完整插件包：`agy plugin validate integrations/antigravity/ariq --strict`。）*

#### Claude Code

```bash
# 安裝 .claude/skills/ariq/ 並在 .mcp.json 寫入 "ariq" MCP 設定
npm run install:claude -- --target /path/to/your-project
# （省略 -- --target ... 則安裝至目前目錄）
```

僅安裝 Skill、不修改 MCP 設定：

```bash
node scripts/install.mjs --host claude --scope project --target /path/to/your-project --manual-only
```

#### Codex CLI

```bash
# 安裝單一手動觸發 `ariq` Skill 到指定專案（.agents/skills/ariq/）
npm run install:codex -- --target /path/to/your-project
# （省略 -- --target ... 則安裝至目前目錄）

# 以零憑證匿名模式註冊唯讀 MCP 伺服器
codex mcp add ariq --env ARIQ_ANONYMOUS=1 -- "$(command -v node)" "$(pwd)/dist/server.mjs"
```

*（或參考 [configs/codex-config.toml.example](./configs/codex-config.toml.example) 複製到 `.codex/config.toml` 或 `~/.codex/config.toml`。）*

#### 卸載（舊版安裝器）

```bash
npm run uninstall:agy -- --target /path/to/your-project
npm run uninstall:claude -- --target /path/to/your-project
npm run uninstall:codex -- --target /path/to/your-project
```

舊版安裝器以 `.ariq-managed.json` 與 `.ariq-install.json` 記錄 SHA-256 所有權，卸載時**僅移除**未修改的 ARIQ 專屬檔案與空的 ARIQ 自建 `.mcp.json`；宿主共用的空父目錄（如 `.agents/skills`、`.claude/skills`）會保留。符號連結、未受管理目錄（含任何其他同名 `ariq` 工具）與使用者自訂 MCP 項目，即使加上 `--force` 也**絕不**覆寫或刪除。請勿在同一 skill 目錄混用舊版安裝器與 `scripts/cli.mjs`。

---

## 從舊版 Needle 安全遷移

如果你先前安裝過舊名 **Needle**：

- **預設安裝不破壞既有檔案：** 直接執行 `install:agy` / `install:claude` / `install:codex` 只會安裝 `ariq`，不會改動任何舊 `needle*` Skill 目錄、`.needle-install.json` 或 `"needle"` MCP 設定；若偵測到舊版安裝，會印出提示與預覽指令。
- **先預覽安全遷移：**
  ```bash
  node scripts/install.mjs --host claude --scope project --target /path/to/your-project --migrate-needle --dry-run
  ```
- **執行安全遷移：**
  ```bash
  node scripts/install.mjs --host claude --scope project --target /path/to/your-project --migrate-needle
  ```
  `--migrate-needle` **僅移除**：
  - 經驗證未修改之 Needle 專屬 Skill 目錄（`.needle-managed.json` 且 `managedBy: "needle-mcp"`，或完全符合 `v0.1.0` / `v0.1.1` / `v0.1.4` / `v0.2.0-alpha.1` 官方未修改 SHA-256 清單）。
  - 經所有權驗證之 Claude `"needle"` MCP 項目（符合 `.needle-install.json` 記錄，或無記錄但符合預設形狀且全部舊 Skills 均未修改）。
  - 符號連結、未受管理目錄、自訂或無關同名 `"needle"` MCP 項目一律**保留並提示警告**。
  - Antigravity 與 Codex 請在確認完成後手動移除舊 MCP：`agy mcp remove needle` / `codex mcp remove needle`。

注意：未設定 `ARIQ_ANONYMOUS=1` 時，ARIQ 依序讀取 `ARIQ_GITHUB_TOKEN` → `$XDG_CONFIG_HOME/ariq/token`（`~/.config/ariq/token`）→ `GITHUB_TOKEN` → `gh auth token`（除非設 `ARIQ_NO_GH_TOKEN=1`），且絕不會自動讀取舊版 `NEEDLE_GITHUB_TOKEN` 或 `~/.config/needle/token`。

---

## 相容性矩陣

各項檢查使用的宿主版本見 [docs/platform-compatibility.md](./docs/platform-compatibility.md)。

| 檢查項目 | Antigravity | Codex CLI | Claude Code |
|---|---|---|---|
| **Plugin / manifest 驗證** | **已於 `alpha.5` 驗證**（`agy plugin validate --strict`：`findings: []`、`skills: 1`、`mcpServers: 1`、`rules: 1`） | 部分（已備 `.codex-plugin/plugin.json`） | 部分（已備 `.claude-plugin/plugin.json`） |
| **作用域生命週期與遷移** | **已於 `alpha.5` 驗證**（user scope tarball 生命週期、`alpha.4` → `alpha.5` 升級） | **已於 `alpha.5` 驗證 tarball 生命週期與 `alpha.4` → `alpha.5` 升級**（未使用 Codex CLI）；CLI registry 已於 `alpha.3` 驗證（之後未重跑） | **已於 `alpha.5` 驗證**（`.mcp.json` 合併、`alpha.4` → `alpha.5` 升級、卸載、`doctor --host-cli` pending）；移除註冊後卸載與 rejected/preflight 狀態已於 `alpha.4` 驗證 |
| **MCP 工具探索（預設 7 個 `ariq_*` 工具）** | `alpha.3` 已實機驗證 ACP（**之後未重跑**） | 尚未驗證 | 部分（`4d5b42a` 上 `claude -p` 活體對話：`connected`＋7 工具，**`alpha.5` 未重測**；**互動核准提示尚未驗證**） |
| **閒聊不觸發** | `alpha.3` 已實機驗證 ACP（**之後未重跑**） | 尚未驗證 | 已於 `4d5b42a` 以 `claude -p` 驗證（**`alpha.5` 未重測**） |
| **明確 `/ariq search quick`** | `alpha.3` 已實機驗證 ACP（**之後未重跑**） | 尚未驗證 | 已於 `4d5b42a` 以 `claude -p` 驗證（**`alpha.5` 未重測**） |
| **多輪 `/ariq` 探索** | `alpha.2`（`agy 1.6.2`）已實機驗證 ACP（**之後未重跑**） | 尚未驗證 | 部分（`4d5b42a` 上以獨立 `claude -p` 程序搭配 `--resume`：`--resume` 恢復了聊天紀錄，但未恢復記憶體中的 `ariq_explore` Session；後續回合未呼叫 `ariq_*`；**`alpha.5` 未重測**） |
| **異常揭露（`ariq_explore`）** | 已透過真實 stdio JSON-RPC 驗證 | 尚未驗證 | 尚未驗證 |

詳見 [docs/platform-compatibility.md](./docs/platform-compatibility.md) 與 [docs/mcp-compatibility.md](./docs/mcp-compatibility.md)。

---

## 7 個預設唯讀 MCP 工具（`dist/server.mjs`）

1. `ariq_search_repos` — 併發 GitHub 搜尋（含隱私過濾、無 Star 下限、輪詢排序與明確狀態）。
2. `ariq_inspect_repo` — 釘選 SHA、SPDX 與授權檔摘要（缺漏或 `NOASSERTION` 時）、頂層目錄、90 天活動、SHA 範圍 CI，預設 `readmeMode="none"`。
3. `ariq_list_tree` — 列出釘選 SHA 下的檔案樹，支援 `pathPrefix` 與截斷揭露。
4. `ariq_read_file` — 有界且附行號的單檔讀取（含遮罩、不可信邊界、`#Lstart-Lend` 永久連結與自動回退的 `outputMode="receipt"`）。
5. `ariq_search_code` — 單一 repo 內搜尋程式碼（有憑證時回傳預設分支線索；匿名模式退回釘選路徑比對）。
6. `ariq_build_handoff` — 驗證證據紀律並選用輸出 `# ARIQ Research Handoff`（支援 `validateOnly: true`，不寫碟）。
7. `ariq_explore` — **預設啟用**（設 `ARIQ_DISABLE_EXPLORE=1` 可關閉）。純記憶體暫存研究筆記本：追蹤查詢計畫、`lead`／`inspected` 收據、單題分支提問與**誠實揭露**（未執行後續搜尋、查詢偏離、重複／無增益與僅有線索之狀態）。

*（另有 3 個舊實驗工具維持預設關閉，須顯式設定 `ARIQ_EXPERIMENT_DISCOVERY=1`、`ARIQ_EXPERIMENT_COVERAGE=1`、`ARIQ_EXPERIMENT_DECISION=1` 才會載入。）*

### 深度預設與成本控制

| 預設檔 | 候選上限 | 深度檢視 | 讀取檔案 | 讀取位元組 | 最大請求數 | 最長時間 | `perQuery` 預設 / 上限 |
|---|---:|---:|---:|---:|---:|---:|---|
| `quick` | 8 | 0 | 0 | 0 | 4 | 15s | 5 / 8 |
| `standard`（預設） | 15 | 5 | 20 | 256 KB | 40 | 45s | 10 / 20 |
| `deep` | 25 | 8 | 40 | 512 KB | 80 | 90s | 10 / 20 |

---

## 隱私、安全與 Token 成本

- **政策層手動觸發：** `ariq` Skill 透過 `disable-model-invocation: true`（Claude Code）、`allow_implicit_invocation: false`（Codex）與手動規則（Antigravity）約束。這屬於宿主政策而非身分驗證，請勿將 stdio 伺服器公開為共享網路服務。
- **唯讀與無持久紀錄：** 不 clone、不安裝、不執行、不 fork，亦不自動寫入歷史或快取。`ariq_explore` 僅在記憶體保存最多 24 個工作階段，30 分鐘閒置即清除。
- **只處理公開 repo：** 即使你的 Token 讀得到私有（private）或內部（internal）repo，ARIQ 也不會回傳；GitHub 沒有確認為公開的 repo 一律拒絕。讀取 repo 內容時先不使用 Token。若你有設定 Token 且未啟用 `ARIQ_ANONYMOUS=1`，搜尋會使用 Token；讀取內容則在 GitHub 匿名額度用完後才改用。多做的公開確認會計入工作階段預算。這項保護自 `v0.2.0-alpha.5` 起提供，更早的版本沒有。細節與限制請見 [SECURITY.md](./SECURITY.md#public-repositories-only)。
- **隱私過濾與 SSRF 白名單：** 阻擋本機路徑、Email、私有 IP／localhost、疑似密鑰與過長對話內容；網路請求僅限 `https://api.github.com`。
- **不可信外部內容：** 外部 README 與檔案內容皆包裹在 `<<<UNTRUSTED_EXTERNAL_DATA ...>>>` 邊界內，並執行 prompt injection 訊號偵測與保行號遮罩。
- **Token 成本誠實聲明：** `quick` 模式、`readmeMode="none"`、`outputMode="receipt"` 與精簡工具描述確實降低了不必要的傳輸負擔，**但 ARIQ 尚未證明相較原生 AI 宿主能節省端對端總 Token 用量**，請在你的實際宿主與任務上自行量測。

---

## 目前限制

- **內建搜尋僅支援 GitHub REST API：** 文件、論文、論壇、套件庫與桌面工具需搭配宿主的網頁搜尋。
- **不做語義評分：** `ariq_explore` 僅做詞彙正規化，無法可靠判斷語義相似、相關性或對使用者是否新穎（`semanticAssessment: "unknown_not_evaluated_by_tool"`）。
- **收據為宿主回報：** `ariq_explore` 本身不抓取網頁，僅忠實記錄宿主回報的觀察與檢查狀態。支援[選用需求追蹤](./skills/ariq/references/evidence-rules.md#tracking-requirements)的版本只會追蹤宿主列出的條件。例如，確認能讀出已儲存的頂點後，能否離線繪圖仍需另行查證。
- **URL 保守拒收：** 含 query string、編碼分隔符或疑似密鑰片段的 URL 會被 `ariq_explore` 拒收；必要的含參數連結請留在宿主筆記中。
- **跨宿主保護非硬性鎖：** 手動觸發仍依賴宿主遵守 skill frontmatter 與規則。
- **Public Alpha 階段僅提供 GitHub Release tarball 與原始碼安裝（npm 暫緩）：** 請從 `v0.2.0-alpha.5` GitHub Release 下載 `.tgz` 或透過 `git clone`＋`npm ci && npm run check` 安裝。經 2026-12-23 查核，npmjs.org 上首選名稱 `ariq` 與備選名稱 `ariq-mcp` 皆為可用（`E404`），npm 發布暫緩至 Public Alpha 審核完成後再議。
- **未驗證宿主與平台：** `v0.2.0-alpha.5` 尚未實測 Claude Code 互動核准提示、互動式對話與 `alpha.5` 活體重測（僅於 `4d5b42a` 測過非互動 `claude -p`）、Codex CLI 活體對話，亦未驗證 Windows 特殊權限情境。Windows 上的 [Codex 與 Antigravity CLI 隔離測試](docs/platform-compatibility.md#windows-run) 已通過，涵蓋空格與非 ASCII 字元路徑。Antigravity 活體 ACP 為 `v0.2.0-alpha.3` 實測，之後未重跑。
- **不宣稱已證明優勢或省 Token：** ARIQ **不**宣稱已證明相較原生 AI 節省總 Token 或提升整體回答品質。

---

## 常見錯誤與排除

| 錯誤／現象 | 原因 | 排除方式 |
|---|---|---|
| `Built runtime dist/server.mjs not found` | 從原始碼 clone 後尚未建置 | 先執行 `npm ci && npm run build`（或 `npm run check`）。 |
| `npm ci` / `vitest` 於舊版 Node 失敗 | Vitest 4 需要 Node `^20.19.0 \|\| ^22.12.0 \|\| >=24.0.0` | 升級 Node（執行 `dist/server.mjs` 本身只需 Node `>=20`）。 |
| `Existing ... is not ours: preserved` | 既有未受管 Skill、設定檔或其他同名 `ariq` 項目已存在 | 請手動檢視或用原安裝器移除；ARIQ 絕不覆寫使用者檔案。 |
| `Owned files or registration modified/missing` | 已手動修改過受管的 Skill、runtime 或 MCP 項目 | 還原修改或手動整合移除，避免遺失你的調整。 |
| Codex project `doctor --host-cli` 回傳 `2` | Codex 對未信任專案會忽略 `.codex/config.toml` | 請在 Codex CLI 內信任該專案，或改用 `--scope user`。 |
| `Antigravity MCP configuration is user-scoped` | 傳入 `--host antigravity --scope project` | MCP 註冊請明確改用 `--host antigravity --scope user`，或僅用 `npm run install:agy` 安裝專案 Skill。 |
| GitHub 回傳 `rate_limited` | 匿名每小時配額（依 IP 計 60 次）、Search API 每分鐘限額或 GitHub 次級限流 | 等待重置後重試，或改用僅公開唯讀的 Fine-grained PAT（`ARIQ_GITHUB_TOKEN` 或 `~/.config/ariq/token`）、**移除 `ARIQ_ANONYMOUS=1`**，並**重新啟動 MCP 伺服器或 AI 宿主**後再重試（授權後仍可能觸發搜尋或次級限流）。 |
| `Repository not available: it was not found, or GitHub did not confirm that it is public` | 名稱拼錯、該 repo 為私有或內部，或 GitHub 回傳的可見性資訊缺漏或矛盾 | 請檢查名稱。ARIQ 只讀取公開 repo，也不會說明是哪一種情況。 |
| 殘留 `.ariq-scoped-manager.lock` | 前次安裝／更新異常中斷或被 `SIGKILL` | 確認無執行中的 `ariq` 程序並檢查目標檔案後，手動移除 lock 檔。 |
| 直接對解壓 `.tgz` 跑 `node scripts/demo.mjs` 失敗 | `demo.mjs` 引用未隨 `.tgz` 打包的 `@modelcontextprotocol/sdk` | 改執行零相依的 `node scripts/explore.mjs`，或在原始碼 clone 執行 `npm ci` 後再跑 `npm run demo`。 |

---

## 願景 — 為什麼我們做這個專案

ARIQ 起源於（當時開發名稱為 **Needle**）一個很真實的開發困境：一位開發者可能花了數天研究某個問題，最後卻在偶然滑到的社群影片中，發現早已有一個開源工具可以大幅改善工作流。

為什麼我們的 AI Agent 沒有在一開始就主動幫我們找到它？

ARIQ 想解決三種截然不同的資訊缺口：
- **Unknown Unknowns（不知道自己不知道）** — 你連關鍵字都還沒想到的路線、工具與工作流。
- **Known Unknowns（知道自己不知道）** — 已知需要查證的權衡、實作細節或授權條件。
- **Unknown Knowns（忘了或低估了已知）** — 聽過名字卻不知道它有某項能力，或被舊記憶與偏誤誤導的假設。

### 已實現功能 vs. 長期願景

| 面向 | 目前已實現（`v0.2.0-alpha.5`） | 長期願景（尚未達成） |
|---|---|---|
| 探索發現 | 手動 GitHub 搜尋＋宿主輔助 `ariq_explore` 收據 | 主動發現使用者未想到的技術路線 |
| 低知名度工具 | 無 Star 下限＋跨查詢輪詢合併 | 穩定發掘低 Star 但真正有價值的開源工具 |
| 訪談節奏 | 每輪最多 1 個附證據分支問題＋自由回答／跳過 | 依真正資訊增益交替進行研究與訪談 |
| 偏誤與記憶 | 區分 `confirmed_now` / `past_preference` / `model_inference` | 降低長期歷史記憶與確認偏誤 |
| Token 效率 | 收緊 `quick` 預算、`readmeMode="none"`、`outputMode="receipt"`、精簡描述 | 實證減少重複研究與不必要 Token 消耗 |
| 模型門檻 | 支援純 Skill 降級＋簡潔 JSON stdio 協定 | 讓較小型及開源模型也能進行有品質的研究 |
| 人類主控 | 唯讀、手動觸發、每項決定交給人類 | 在代理能力增強的同時讓使用者保有最終決策權 |

我們**不會**宣稱 ARIQ 已經超越原生模型，也不宣稱已證明節省 Token。我們公開所有尚未解決的難題，歡迎社群一起實驗與改進——詳見 [英文 Issue 草稿清單](./docs/community/issue-drafts/README.md)。

---

## Roadmap — 我們正在嘗試解決的問題

主要開放研究與工程主軸（詳見 [docs/community/issue-drafts/](./docs/community/issue-drafts/README.md)）：
1. 超越同義詞擴展的 Unknown-Unknown 發現方法
2. 能實質改變後續檢索的自適應研究訪談
3. 低資源與開源權重模型的研究品質
4. 跨技術面向的搜尋多樣化
5. 低 Star 但具實用價值專案的發現機制
6. 可重現的端對端 Token 效率量測
7. 歷史記憶與確認偏誤防線
8. 多來源唯讀研究配接器（文件、論文、套件庫）
9. 貼近真實開發者的評估基準
10. Claude Code、Codex、Antigravity 真實宿主相容性矩陣

### 規劃中的工程 Backlog（尚未實作）
- **Deep 模式額度預檢：** 進入 `deep` 工作階段前，先檢查已快取的 `X-RateLimit-*` 回應標頭（必要時可選呼叫不計入主額度的 `GET /rate_limit`，但頻繁呼叫仍可能觸發次級限流，[GitHub Docs](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)），剩餘配額低於本輪預算時提前提醒，且不阻擋匿名體驗。
- **可操作之限流提示：** 發生限流時明確區分主額度耗盡與搜尋／次級限流，於 GitHub 有提供時顯示重置時間，並提示改用僅公開唯讀 Fine-grained PAT 及移除 `ARIQ_ANONYMOUS=1`。
- **中斷後斷點續查：** 在 `rate_limited` 或 `budget_capped` 中斷後支援銜接既有進度而不重跑已完成查詢，同時嚴守 ARIQ「預設零寫檔」原則（例如以顯式啟用的續查狀態或可複製交接檢查點承接）。

---

## 貢獻、授權與第三方聲明

- 歡迎貢獻：請參閱 [CONTRIBUTING.md](./CONTRIBUTING.md)、[SECURITY.md](./SECURITY.md) 與 [Issue 範本](./.github/ISSUE_TEMPLATE/)。
- 本專案採 [MIT 授權](./LICENSE)。
- 先前研究參考與依賴授權：[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
- `dist/server.mjs` 實際打包入位元組之相依授權全文：[RUNTIME_NOTICES.txt](./RUNTIME_NOTICES.txt)（可用 `npm run notices` 重新產生）。
