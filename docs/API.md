# Beer Game 後端 API

前端請透過 hooks（`src/hooks/`）或 `src/lib/api.js` 呼叫，不要直接寫 fetch。串接方式見 `FRONTEND_INTEGRATION.md`。

錯誤格式統一為 `{ "error": { "code": "ROLE_TAKEN", "message": "這個角色已經有人了" } }`，`message` 可以直接顯示給使用者。

角色代號：`retailer` 零售商、`wholesaler` 批發商、`distributor` 分銷商、`factory` 製造廠。

## 流程（預設：老師控節奏）

```
老師開班 ─→ 學生用班級代碼進大廳、點角色佔位
老師「開始」─→ 第 1 期 decision：學生送出（出貨＋訂貨）
老師「結算」─→ phase = result：學生看結算報告
老師「開啟下一期」─→ 第 2 期 decision … 直到最後一期 → status = finished
```

- 沒人坐的角色一律自動代下（訂貨 = 收到的訂單量、出貨 = 能出多少出多少）。
- 老師結算時有人沒送出：預設略過那一組，`force: true` 時用自動決策代替（紀錄標記為 `timeout`）。
- 開班時 `pacing: 'auto'` 可以改成「全組送出就自動結算」，適合之後的單人模式。

## 設定（開班時決定，`src/engine/config.js`）

| 參數 | 預設 | 說明 |
| --- | --- | --- |
| `totalWeeks` | 24 | 總期數（學生看不到） |
| `pacing` | `'teacher'` | `'teacher'` 老師控節奏、`'auto'` 全組送出就結算 |
| `manualShipping` | `true` | `false` = 經典規則，出貨自動出到最多，學生只需訂貨 |
| `holdingCost` / `backlogCost` | 1 / 2 | 每箱每期失分 |
| `orderDelay` / `shipDelay` | 2 / 2 | 訂單傳遞、運輸各需幾期 |
| `demand` | 4,4,4,4,8,8… | 顧客需求序列 |
| `agentStyle` | `'typical'` | AI 隊友風格：`rational` 理性型、`typical` 一般型（Sterman 實驗真人平均）、`panic` 恐慌型、`passThrough` 照單全收 |
| `coachMode` | `'on'` | AI 教練：`on` 全班、`off` 關閉、`ab` 單號組開／雙號組關（A/B 對照） |

AI 隊友用 Sterman（1989）錨定與調整模型決策：`訂貨 = 預期需求 + αS ×（庫存缺口 − β × 在途缺口）`，參數在 `src/engine/policies.js` 的 `AGENT_STYLES`，不需呼叫 LLM。

## 學生

| API | 說明 |
| --- | --- |
| `GET /api/class/lobby?code=班級代碼` | 列出各組與佔位暱稱 `seats: { retailer: '小明' }` |
| `POST /api/game/join` `{ gameId 或 code, nickname, role? }` | 佔位 → `{ token, gameId, classId, groupNo, role }` |
| `POST /api/game/leave`（token） | 放棄位置，只能在開始前 |
| `GET /api/game/state`（token） | 自己的畫面資料，見下方 |
| `POST /api/game/order`（token）`{ week, order, ship, decisionMs? }` | 送出本期決策，結算前可重送。`decisionMs` = 從畫面出現到送出的毫秒數 |
| `POST /api/coach`（token）`{ action: 'question' }` | 剛結算那一期的教練提問 → `{ enabled, week, question: { content, signal } \| null, answer }` |
| `POST /api/coach`（token）`{ action: 'answer', week, text }` | 回答提問（≤ 500 字，可修改） |
| `POST /api/coach`（token）`{ action: 'debrief' }` | 遊戲結束後的個人化回顧 → `{ enabled, debrief }` |

`GET /api/game/state` 主要欄位：

- `game`：`status`（waiting／playing／paused／finished）、`phase`（decision／result）、`week`、`submittedRoles`、`coachEnabled`
- `view`：`beginInventory` 期初存貨、`received` 本期到貨、`inventory` 可用存貨、`backlog` 上期欠貨、`incomingOrder` 下游新訂單、`totalDemand`、`maxShip`、`inTransit`、`totalCost`
- `rules`：`holdingCost`、`backlogCost`、`manualShipping`、`leadTime`
- `mySubmission`：本期已送出的 `{ order, ship }` 或 `null`
- `lastResult`：上一期結算（結果頁用）
- `history`：自己每期紀錄＋`groupWeekCost`／`groupTotalCost`（整組加總，看不到隊友個別數據）

錯誤碼：`NO_QUESTION`、`NOT_FINISHED`（教練）、`NOT_PLAYING`、`NOT_DECISION_PHASE`（已結算，等老師開下一期）、`WEEK_MISMATCH`（已進下一期）、`INVALID_ORDER`、`INVALID_SHIPMENT`、`ROLE_TAKEN`、`GAME_STARTED`

## 老師（header：`Authorization: Bearer <teacherToken>`）

| API | 說明 |
| --- | --- |
| `POST /api/class/create` `{ name, groups, totalWeeks?, pacing?, manualShipping?, agentStyle?, coachMode?, secret? }` | 開班 → `{ joinCode, teacherToken, groups }`（不需 token） |
| `GET /api/teacher/dashboard` | 全班即時數據：每組 `phase`、`allSubmitted`、四個角色的 `pendingOrder`、`view`、`records` |
| `GET /api/teacher/dashboard?format=csv` | 下載全班紀錄（含 `coachEnabled`、`decisionMs`） |
| `GET /api/teacher/dashboard?format=coach` | 下載 AI 教練提問、學生回答、回顧（含 `signal`、`promptVersion`、`model`） |
| `POST /api/teacher/action` `{ action, gameId?, force? }` | `start`／`pause`／`resolve`／`nextWeek`／`end`／`deleteClass`；不給 gameId = 全班 |
| `POST /api/teacher/action` `{ action: 'configure', agentStyle?, coachMode? }` | 改 AI 設定，只能在全班都還沒開始時 |
| `POST /api/teacher/action` `{ action: 'analyze', lang? }` | AI 分析助理產生新報告 → `{ report: { content, model, lang, week, createdAt }, metrics }` |
| `GET /api/teacher/dashboard?format=analysis` | 全班即時指標＋最近一次報告 → `{ metrics, report \| null }` |
| `GET /api/teacher/dashboard?format=metrics` | 下載每位玩家的指標 CSV（長鞭倍數、αS、β、R²、平均決策秒數、教練提問／回答數） |

`resolve` 回傳 `{ resolved: [組號], notReady: [{ groupNo, waitingFor: [角色] }] }`。

## AI 教練（Coach Agent）怎麼運作

1. **何時說話（程式判斷，不花錢）**：`src/engine/signals.js` 依序檢查四種行為訊號，沒有訊號就不問；上一期問過就休息一期。
   - `SUPPLY_LINE_IGNORED` 在途貨物已是正常量兩倍以上，還連續兩期多訂
   - `ORDER_SPIKE` 訂貨量突然超過前三期平均的兩倍
   - `SHORTAGE_NO_REORDER` 連續欠貨，卻沒有多訂
   - `TOO_FAST` 3 秒內就送出
2. **說什麼（Claude）**：把玩家自己的數字和訊號交給 Claude，prompt 在 `prompts/coach.js`（有版本號 `COACH_PROMPT_VERSION`，改 prompt 要 +1）。
3. **紅線（程式把關）**：`src/engine/redline.js` 擋掉給數字建議、「你應該」、「答案是」這類句子，且必須是問句。不合格重試一次，再不合格改用範本。
4. **沒有 API key、逾時、額度用完**：自動改用範本提問，遊戲不受影響。資料庫 `model` 欄會記成 `template`。
5. **回顧**：遊戲結束後引用學生自己寫過的回答，對照實際結果，最後一樣以問題收尾。

## AI 分析助理（Analyst Agent）怎麼運作

1. **計算（程式，不花錢）**：`src/engine/analytics.js` 用紀錄重播整局，還原每一期決策當下的畫面，算出：
   - 長鞭倍數 = 該角色訂單變異數 ÷ 顧客需求變異數（至少 6 期、需求有變化才算）
   - Sterman（1989）參數：`訂貨 − 預期需求 = c − αS × 淨存貨 − αS·β × 在途缺口`，最小平方法估 αS、β（至少 8 期；訂 0 的期數不納入）。用 AI 隊友驗證過能估回設定的參數。
2. **解讀（Claude）**：把指標交給 Claude 寫成給老師的報告，prompt 在 `prompts/analyst.js`（`ANALYST_PROMPT_VERSION`）。規定只能用給它的數字、不能自己算；**不傳學生暱稱**，只用「第 N 組的零售商」。
3. **沒有 API key 或格式不對兩次**：改用範本報告（只整理事實、不推論）。
4. 每份報告連同當下的指標快照存在 `analyst_reports`，事後重看時數字和文字對得起來。

## 本機開發

```bash
npm install
cp .env.example .env.local   # 填入 Supabase 的值
npm test                     # 引擎單元測試 + API 整合測試（不需 Supabase）
npx vercel dev               # 同時跑前端和 /api
```
