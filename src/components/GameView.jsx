import { useEffect, useState } from 'react';
import './GameView.css';
import { useGame } from '../hooks/useGame.js';
import { MAX_ORDER } from '../engine/config.js';

export default function GameView({ token, onExitGame, onSeatLost }) {
  const { model, error, loading, submitting, submitDecision } = useGame(token);

  // 座位已不存在（token 失效）→ 回大廳重選
  useEffect(() => {
    if (error?.code === 'UNAUTHORIZED') onSeatLost?.();
  }, [error, onSeatLost]);

  if (loading) {
    return <div className="game-container"><p className="waiting-next-prompt">載入遊戲中…</p></div>;
  }
  if (!model) {
    return (
      <div className="game-container">
        <div className="error-banner">無法載入遊戲：{error?.message ?? '未知錯誤'}</div>
        <button className="exit-btn" onClick={onExitGame}>暫離遊戲</button>
      </div>
    );
  }

  const { roleInfo, status, phase, currentWeek, lastSummary, history } = model;
  const finished = status === 'finished';
  // 確保週期由第 1 期在最左邊，依序往右排列（1, 2, 3, 4...）
  const sortedHistory = [...history].sort((a, b) => a.week - b.week);

  return (
    <div className="game-container">
      {/* 頂部資訊列 */}
      <header className="game-header">
        <div className="header-left-info">
          <div className="header-line">組別：第 {model.groupNo} 組</div>
          <div className="header-line">角色：{roleInfo.name}</div>
        </div>
        <button className="exit-btn" onClick={onExitGame}>暫離遊戲</button>
      </header>

      {/* 遊戲狀態提示 */}
      {status === 'waiting' && <div className="info-banner">等待老師開始遊戲…（開始後畫面會自動切換）</div>}
      {status === 'paused' && <div className="info-banner">老師已暫停遊戲，請稍候</div>}
      {finished && <div className="info-banner success">遊戲結束！感謝參與，請等待老師帶領討論。</div>}
      {error && error.code !== 'UNAUTHORIZED' && <div className="error-banner">連線問題：{error.message}（會自動重試）</div>}

      {/* ==================== Phase 1: 決策輸入頁面 ==================== */}
      {status !== 'waiting' && !finished && phase === 'decision' && (
        <div className="phase-section">
          <div className="decision-split-layout">
            {/* 左半部：純文字狀態列表 */}
            <div className="decision-left-col">
              <div className="stat-text-row">週期：第 {currentWeek} 期</div>
              <div className="stat-text-row">存貨總量：{model.availableStock} 箱</div>
              <div className="stat-text-row">下游需求：{model.totalDemand} 箱</div>
              <div className="stat-text-row">欠貨量：{model.backlog} 箱</div>
              <div className="stat-text-row">本期到貨：{model.pipeline.arrivedNow} 箱</div>
              <div className="stat-text-row">下期到貨：{model.pipeline.arrivingNext} 箱</div>
              <div className="stat-text-row">
                下下期到貨：{model.pipeline.arrivingInTwo === null ? '結算後揭曉' : `${model.pipeline.arrivingInTwo} 箱`}
              </div>
            </div>

            {/* 右半部：輸入表單 */}
            <div className="decision-right-col">
              <DecisionForm
                key={`${currentWeek}-${phase}`}
                model={model}
                paused={status === 'paused'}
                submitting={submitting}
                onSubmit={submitDecision}
              />
            </div>
          </div>
        </div>
      )}

      {/* ==================== Phase 2: 本期結算結果頁面 ==================== */}
      {(phase === 'result' || finished) && lastSummary && (
        <div className="phase-section">
          {!finished && <div className="waiting-inline-prompt">請等待老師檢視全班進度並開啟下一期...</div>}

          <div className="result-split-layout">
            {/* 左半部分：失分情況 */}
            <div className="result-left-col">
              <div className="result-group-title">失分情況：</div>
              <div className="stat-text-row">自己本期失分：{lastSummary.roundMyPenalty} 分</div>
              <div className="stat-text-row">自己累計失分：{lastSummary.nextMyTotal} 分</div>
              <div className="stat-text-row">全組本期失分：{lastSummary.roundGroupPenalty} 分</div>
              <div className="stat-text-row">全組累計失分：{lastSummary.nextGroupTotal} 分</div>
            </div>

            {/* 右半部分：本期失分來源 */}
            <div className="result-right-col">
              <div className="result-group-title">本期失分來源：</div>
              <div className="stat-text-row">存貨：{lastSummary.invPenalty} 分</div>
              <div className="stat-text-row">欠貨：{lastSummary.delayPenalty} 分</div>
            </div>
          </div>
        </div>
      )}

      {/* 歷史紀錄（橫軸周期 1, 2, 3... 由左至右，縱軸項目，可左右滑動） */}
      <div className="history-section">
        <h3>歷史紀錄</h3>
        <div className="table-scroll-x">
          <table className="history-transposed-table">
            <thead>
              <tr>
                <th className="sticky-item-col">項目 \ 週期</th>
                {sortedHistory.length === 0 ? (
                  <th>尚無紀錄</th>
                ) : (
                  sortedHistory.map((row) => (
                    <th key={row.week}>第 {row.week} 期</th>
                  ))
                )}
              </tr>
            </thead>
            <tbody>
              {sortedHistory.length === 0 ? (
                <tr>
                  <td colSpan={2} className="empty-history-cell">第 1 期結算後就會出現紀錄</td>
                </tr>
              ) : (
                <>
                  <tr>
                    <td className="sticky-item-col">下游需求</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.incomingOrder}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">上游到貨</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.arrivedShipment}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">給下游出貨</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.shippedOut}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">期末存貨</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.inventory}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">欠貨積欠</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.backlog}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">向上游訂貨</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.placedOrder}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">自己本期失分</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.myPenalty}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">自己累計失分</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.cumulativeMyPenalty}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">全組本期失分</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.groupPenalty}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">全組累計失分</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.cumulativeGroupPenalty}</td>)}
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// 出貨＋訂貨的輸入表單。送出後鎖住，可按「修改」在老師結算前改。
function DecisionForm({ model, paused, submitting, onSubmit }) {
  const { manualShipping, availableStock } = model;
  const [orderInput, setOrderInput] = useState(model.submittedOrder ?? '');
  const [shipInput, setShipInput] = useState(model.submittedShip ?? '');
  const [editing, setEditing] = useState(!model.hasSubmitted);
  const [errorMsg, setErrorMsg] = useState('');

  const locked = !editing || paused || submitting;
  const canSubmit = orderInput !== '' && (!manualShipping || shipInput !== '');

  const handleSubmit = async (e) => {
    e.preventDefault();
    const order = Number(orderInput);
    const ship = Number(shipInput);
    if (!Number.isInteger(order) || order < 0 || order > MAX_ORDER) {
      return setErrorMsg(`訂貨量必須是 0–${MAX_ORDER} 的整數`);
    }
    if (manualShipping && (!Number.isInteger(ship) || ship < 0 || ship > availableStock)) {
      return setErrorMsg(`出貨量不能小於 0，且不能大於現有存貨總量（${availableStock} 箱）`);
    }
    setErrorMsg('');
    try {
      await onSubmit({ order, ship: manualShipping ? ship : undefined });
      setEditing(false);
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  return (
    <form className="order-form-panel" onSubmit={handleSubmit} noValidate>
      {errorMsg && <div className="error-banner">{errorMsg}</div>}

      <div className="clean-input-stack">
        {manualShipping && (
          <div className="clean-field">
            <label htmlFor="ship-input">出貨量：</label>
            <input
              id="ship-input"
              type="number"
              inputMode="numeric"
              min="0"
              max={availableStock}
              value={shipInput}
              disabled={locked}
              onChange={(e) => setShipInput(e.target.value)}
            />
          </div>
        )}

        <div className="clean-field">
          <label htmlFor="order-input">訂貨量：</label>
          <input
            id="order-input"
            type="number"
            inputMode="numeric"
            min="0"
            max={MAX_ORDER}
            value={orderInput}
            disabled={locked}
            onChange={(e) => setOrderInput(e.target.value)}
          />
        </div>
      </div>

      {editing ? (
        <button type="submit" className="btn-primary submit-decision-btn" disabled={!canSubmit || paused || submitting}>
          {submitting ? '送出中…' : model.hasSubmitted ? '送出修改' : '提交決策'}
        </button>
      ) : (
        <div className="submitted-status-area">
          <div className="submitted-text">
            已送出決策（{manualShipping ? `出貨 ${model.submittedShip} 箱、` : ''}訂貨 {model.submittedOrder} 箱），等待老師結算…
          </div>
          {!paused && (
            <button type="button" className="link-btn" onClick={() => setEditing(true)}>
              修改
            </button>
          )}
        </div>
      )}
    </form>
  );
}
