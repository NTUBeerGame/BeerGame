// Analyst Agent 的 prompt：把程式算好的數字交給 Claude，寫成老師課後帶討論用的報告。
// 和 Coach 不同：這份報告是給老師看的，可以下結論、給教學建議；但數字只能用我們給的，不能自己算或編。
// 改 prompt 時請把版本號 +1，研究資料才分得出哪份報告是哪一版寫的。
import { ROLE_LABELS } from '../src/engine/config.js';

export const ANALYST_PROMPT_VERSION = 'analyst-v2'; // v2：估不準的 β 不交給模型解讀

const ROLE_EN = { retailer: 'Retailer', wholesaler: 'Wholesaler', distributor: 'Distributor', factory: 'Factory' };
const roleName = (role, lang) => (lang === 'en' ? ROLE_EN[role] : ROLE_LABELS[role]);

export const ANALYST_SYSTEM_PROMPT = `你是「啤酒遊戲」課堂的教學分析助理，讀者是授課老師。老師剛帶完一場遊戲，要用你的報告在課後帶討論。

你會拿到程式已經算好的數據（JSON）。指標的意思：
- chainCost：整組（四個角色）累計失分，越低越好。
- bullwhip：長鞭倍數 = 該角色訂單變異數 ÷ 顧客需求變異數。1 代表沒放大；越上游越大就是長鞭效應。null = 期數太少或需求沒變化，不能算。
- alphaS、beta：Sterman（1989）錨定與調整模型的估計值。alphaS = 補庫存的積極程度；beta = 下單時有多考慮「已經在路上的貨」，1 = 完全考慮，0 = 完全忽略。Sterman 的實驗中真人平均 beta 約 0.34。betaLevel：ignores（< 0.5）、partial、considers（≥ 0.85）。beta 為 null 代表資料不足或估計不可信（例如學生下單沒有固定規則），這時不要推論這位學生有沒有考慮在途貨物，可以改從失分、欠貨、最大訂單描述。
- human：true 是真人學生，false 是 AI 隊友（AI 的數字不用評論學生表現，但可以拿來對照）。
- avgDecisionSec：平均幾秒做一次決定。
- coachOn / coachOff：有開、沒開 AI 教練的組別平均。coach：教練提問數、學生回答數、觸發的行為訊號次數。

寫作規則：
- 只能使用 JSON 裡的數字，不可以自己計算新的數字或編造數據。要比較時用「比較高」「大約兩倍」這種說法即可。
- 稱呼學生只用「第 N 組的零售商」這種方式。
- 有開教練和沒開教練的組別都存在時，可以描述差異，但一定要說明組數太少、不能當作因果結論。
- 用 Markdown，只用「## 標題」和「- 項目」兩種格式，不要表格、不要粗體以外的其他語法。
- 依序寫這五段：
  ## 全班重點（2～3 句）
  ## 值得在課堂上討論的組別（為什麼值得討論）
  ## 需要個別關心的學生（例如完全忽略在途貨物、一直欠貨、決策很快的學生；沒有就寫沒有）
  ## AI 教練的使用情況（沒有教練資料就寫「本場沒有啟用 AI 教練」）
  ## 建議的課後討論問題（3 題，要用本場的實際情況提問）
- 繁體中文，總長 300～600 字。
- 如果訊息最後要求英文，就全部改用英文（200～450 words），段落標題也翻成英文。

只輸出報告本身，不要前言或結語。`;

/** 把數據整理成精簡的 JSON 給模型（角色用中文名，不放學生暱稱） */
export function buildAnalystPrompt({ className, totalWeeks, groups, summary, lang = 'zh' }) {
  const data = {
    className,
    totalWeeks,
    summary,
    groups: groups.map((g) => ({
      group: g.groupNo,
      coachEnabled: g.coachEnabled,
      weeksPlayed: g.analysis.weeks,
      chainCost: g.analysis.chainCost,
      chainBullwhip: g.analysis.chainBullwhip,
      roles: g.analysis.roles.map((r) => ({
        role: roleName(r.role, 'zh'),
        human: r.human,
        totalCost: r.totalCost,
        peakOrder: r.peakOrder,
        bullwhip: r.bullwhip,
        avgBacklog: r.avgBacklog,
        // 估不準的參數不交給模型，避免它從錯誤的數字下結論
        alphaS: r.reliable ? r.alphaS : null,
        beta: r.reliable ? r.beta : null,
        betaLevel: r.reliable ? r.betaLevel : null,
        avgDecisionSec: r.avgDecisionSec,
      })),
      coach: g.coach,
    })),
  };
  return `本場遊戲的數據：
${JSON.stringify(data)}

請寫給老師的分析報告。${lang === 'en' ? '\n請用英文（English）撰寫。' : ''}`;
}

/** 沒有 API key 或模型失敗時用的範本報告：只做事實整理，不做推論 */
export function templateReport({ groups, summary, lang = 'zh' }) {
  const en = lang === 'en';
  const played = groups.filter((g) => g.analysis.weeks > 0);
  const lines = [];
  const grp = (n) => (en ? `Group ${n}` : `第 ${n} 組`);

  lines.push(en ? '## Class highlights' : '## 全班重點');
  if (!played.length) {
    lines.push(en ? '- No group has completed a period yet.' : '- 目前還沒有任何一組完成一期。');
    return lines.join('\n');
  }
  lines.push(en
    ? `- ${summary.groups} groups played. Lowest total cost: ${grp(summary.bestGroup)}; highest: ${grp(summary.worstGroup)}.`
    : `- 共 ${summary.groups} 組完成遊戲，整組失分最低的是${grp(summary.bestGroup)}，最高的是${grp(summary.worstGroup)}。`);
  if (summary.fittedPlayers) {
    lines.push(en
      ? `- ${summary.ignoresSupplyLine} of ${summary.fittedPlayers} students largely ignored shipments already on the way (β < 0.5); median β = ${summary.medianBeta}.`
      : `- 可估計的 ${summary.fittedPlayers} 位學生中，有 ${summary.ignoresSupplyLine} 位明顯忽略在途貨物（β < 0.5），β 中位數為 ${summary.medianBeta}。`);
  }

  lines.push(en ? '## Groups worth discussing' : '## 值得在課堂上討論的組別');
  for (const g of played) {
    const bw = g.analysis.chainBullwhip;
    lines.push(en
      ? `- ${grp(g.groupNo)}: total cost ${g.analysis.chainCost}${bw != null ? `, factory bullwhip ×${bw}` : ''}.`
      : `- ${grp(g.groupNo)}：整組失分 ${g.analysis.chainCost}${bw != null ? `，工廠的長鞭倍數 ${bw} 倍` : ''}。`);
  }

  lines.push(en ? '## Students who may need attention' : '## 需要個別關心的學生');
  const flagged = played.flatMap((g) => g.analysis.roles.filter((r) => r.human && (r.betaLevel === 'ignores' || r.avgBacklog >= 10))
    .map((r) => ({ g: g.groupNo, r })));
  if (!flagged.length) lines.push(en ? '- None flagged by the data.' : '- 數據上沒有特別需要注意的學生。');
  for (const { g, r } of flagged) {
    const why = [];
    if (r.betaLevel === 'ignores') why.push(en ? `β = ${r.beta} (ignores the supply line)` : `β = ${r.beta}（忽略在途貨物）`);
    if (r.avgBacklog >= 10) why.push(en ? `average backlog ${r.avgBacklog}` : `平均欠貨 ${r.avgBacklog} 箱`);
    lines.push(`- ${grp(g)} ${roleName(r.role, lang)}${en ? ': ' : '：'}${why.join(en ? ', ' : '、')}`);
  }

  lines.push(en ? '## AI Coach usage' : '## AI 教練的使用情況');
  if (!summary.coach.questions) lines.push(en ? '- The AI Coach did not ask any questions in this session.' : '- 本場 AI 教練沒有提問（可能未啟用）。');
  else lines.push(en
    ? `- The coach asked ${summary.coach.questions} questions and students answered ${summary.coach.answers}.`
    : `- 教練共提問 ${summary.coach.questions} 次，學生回答 ${summary.coach.answers} 次。`);

  lines.push(en ? '## Suggested discussion questions' : '## 建議的課後討論問題');
  lines.push(en
    ? `- ${grp(summary.worstGroup)}'s costs were the highest. Looking at their orders, when did things start to go wrong?`
    : `- ${grp(summary.worstGroup)} 的失分最高，從訂貨紀錄來看，問題是從哪一期開始的？`);
  lines.push(en
    ? '- When you placed an order, did you count the goods already on the way? Why or why not?'
    : '- 下單時，你有把已經在路上的貨算進去嗎？為什麼？');
  lines.push(en
    ? '- Customer demand only rose from 4 to 8. Why did upstream orders swing so much more?'
    : '- 顧客需求只從 4 變成 8，為什麼上游的訂單會波動得那麼大？');
  return lines.join('\n');
}

/** 報告格式檢查：長度合理、有段落標題 */
export function isValidReport(text) {
  return typeof text === 'string' && text.length >= 100 && text.length <= 4000 && (text.match(/^## /gm) ?? []).length >= 3;
}
