import { useEffect, useState } from 'react';
import './GameView.css';
import { useGame } from '../hooks/useGame.js';
import { MAX_ORDER } from '../engine/config.js';
import { useLanguage } from '../context/LanguageContext.jsx';
import CoachCard from './CoachCard.jsx';

export default function GameView({ token, onExitGame, onSeatLost }) {
  const { t, getRoleName } = useLanguage();
  const { model, error, loading, submitting, submitDecision } = useGame(token);

  useEffect(() => {
    if (error?.code === 'UNAUTHORIZED') onSeatLost?.();
  }, [error, onSeatLost]);

  if (loading) {
    return <div className="game-container"><p className="waiting-next-prompt">{t('loadingGame')}</p></div>;
  }
  if (!model) {
    return (
      <div className="game-container">
        <div className="error-banner">{t('gameLoadFail')}{error?.message ?? t('unknownError')}</div>
        <button className="exit-btn" onClick={onExitGame}>{t('exitGame')}</button>
      </div>
    );
  }

  const { roleInfo, status, phase, currentWeek, lastSummary, history } = model;
  const finished = status === 'finished';
  const sortedHistory = [...history].sort((a, b) => a.week - b.week);
  const translatedRole = getRoleName(model.role ?? roleInfo?.id, roleInfo?.name);

  return (
    <div className="game-container">
      <header className="game-header">
        <div className="header-left-info">
          <div className="header-line">{t('headerGroup', model.groupNo)}</div>
          <div className="header-line">{t('headerRole', translatedRole)}</div>
        </div>
        <button className="exit-btn" onClick={onExitGame}>{t('exitGame')}</button>
      </header>

      {status === 'waiting' && <div className="info-banner">{t('waitTeacherStart')}</div>}
      {status === 'paused' && <div className="info-banner">{t('gamePausedBanner')}</div>}
      {finished && <div className="info-banner success">{t('gameFinishedBanner')}</div>}
      {error && error.code !== 'UNAUTHORIZED' && <div className="error-banner">{t('connectionIssue', error.message)}</div>}

      {status !== 'waiting' && !finished && phase === 'decision' && (
        <div className="phase-section">
          <div className="decision-split-layout">
            <div className="decision-left-col">
              <div className="stat-text-row">{t('weekDisplay', currentWeek)}</div>
              <div className="stat-text-row">{t('availableStock', model.availableStock)}</div>
              <div className="stat-text-row">{t('totalDemand', model.totalDemand)}</div>
              <div className="stat-text-row">{t('backlog', model.backlog)}</div>
              <div className="stat-text-row">{t('arrivedNow', model.pipeline.arrivedNow)}</div>
              <div className="stat-text-row">{t('arrivingNext', model.pipeline.arrivingNext)}</div>
              <div className="stat-text-row">{t('arrivingInTwo', model.pipeline.arrivingInTwo)}</div>
            </div>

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

      {(phase === 'result' || finished) && lastSummary && (
        <div className="phase-section">
          {!finished && <div className="waiting-inline-prompt">{t('waitTeacherReview')}</div>}

          <div className="result-split-layout">
            <div className="result-left-col">
              <div className="result-group-title">{t('penaltyOverviewTitle')}</div>
              <div className="stat-text-row">{t('myRoundPenalty', lastSummary.roundMyPenalty)}</div>
              <div className="stat-text-row">{t('myTotalPenalty', lastSummary.nextMyTotal)}</div>
              <div className="stat-text-row">{t('groupRoundPenalty', lastSummary.roundGroupPenalty)}</div>
              <div className="stat-text-row">{t('groupTotalPenalty', lastSummary.nextGroupTotal)}</div>
            </div>

            <div className="result-right-col">
              <div className="result-group-title">{t('penaltySourceTitle')}</div>
              <div className="stat-text-row">{t('invPenaltyLabel', lastSummary.invPenalty)}</div>
              <div className="stat-text-row">{t('delayPenaltyLabel', lastSummary.delayPenalty)}</div>
            </div>
          </div>

          {/* AI 教練：有值得反思的行為才會出現；遊戲結束後顯示回顧；這組沒開教練就不顯示 */}
          <CoachCard token={token} week={lastSummary.week} finished={finished} enabled={model.coachEnabled} />
        </div>
      )}

      <div className="history-section">
        <h3>{t('historyTitle')}</h3>
        <div className="table-scroll-x">
          <table className="history-transposed-table">
            <thead>
              <tr>
                <th className="sticky-item-col">{t('itemWeekHeader')}</th>
                {sortedHistory.length === 0 ? (
                  <th>{t('noRecordsYet')}</th>
                ) : (
                  sortedHistory.map((row) => (
                    <th key={row.week}>{t('weekCol', row.week)}</th>
                  ))
                )}
              </tr>
            </thead>
            <tbody>
              {sortedHistory.length === 0 ? (
                <tr>
                  <td colSpan={2} className="empty-history-cell">{t('noRecordsHint')}</td>
                </tr>
              ) : (
                <>
                  <tr>
                    <td className="sticky-item-col">{t('rowIncomingOrder')}</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.incomingOrder}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">{t('rowArrivedShipment')}</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.arrivedShipment}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">{t('rowShippedOut')}</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.shippedOut}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">{t('rowInventory')}</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.inventory}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">{t('rowBacklog')}</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.backlog}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">{t('rowPlacedOrder')}</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.placedOrder}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">{t('rowMyPenalty')}</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.myPenalty}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">{t('rowCumMyPenalty')}</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.cumulativeMyPenalty}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">{t('rowGroupPenalty')}</td>
                    {sortedHistory.map((row) => <td key={row.week}>{row.groupPenalty}</td>)}
                  </tr>
                  <tr>
                    <td className="sticky-item-col">{t('rowCumGroupPenalty')}</td>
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

function DecisionForm({ model, paused, submitting, onSubmit }) {
  const { t } = useLanguage();
  const { manualShipping, maxShip } = model;
  const [orderInput, setOrderInput] = useState(model.submittedOrder ?? '');
  const [shipInput, setShipInput] = useState(model.submittedShip ?? '');
  const [editing, setEditing] = useState(!model.hasSubmitted);
  const [errorMsg, setErrorMsg] = useState('');
  // 決策耗時：從這一期表單出現開始算（AI 教練判斷「作答太快」、研究分析用）
  const [shownAt] = useState(() => Date.now());

  const locked = !editing || paused || submitting;
  const canSubmit = orderInput !== '' && (!manualShipping || shipInput !== '');

  const handleSubmit = async (e) => {
    e.preventDefault();
    const order = Number(orderInput);
    const ship = Number(shipInput);
    if (!Number.isInteger(order) || order < 0 || order > MAX_ORDER) {
      return setErrorMsg(t('errOrderRange', MAX_ORDER));
    }
    // 上限和後端一致：不能超過存貨，也不能超過下游需求（maxShip 取兩者較小）
    if (manualShipping && (!Number.isInteger(ship) || ship < 0 || ship > maxShip)) {
      return setErrorMsg(t('errShipRange', maxShip));
    }
    setErrorMsg('');
    try {
      await onSubmit({ order, ship: manualShipping ? ship : undefined, decisionMs: Date.now() - shownAt });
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
            <label htmlFor="ship-input">{t('shipInputLabel')}</label>
            <input
              id="ship-input"
              type="number"
              inputMode="numeric"
              min="0"
              max={maxShip}
              value={shipInput}
              disabled={locked}
              onChange={(e) => setShipInput(e.target.value)}
            />
          </div>
        )}

        <div className="clean-field">
          <label htmlFor="order-input">{t('orderInputLabel')}</label>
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
          {submitting ? t('submitting') : model.hasSubmitted ? t('submitEdit') : t('submitDecision')}
        </button>
      ) : (
        <div className="submitted-status-area">
          <div className="submitted-text">
            {t('submittedSummary', manualShipping, model.submittedShip, model.submittedOrder)}
          </div>
          {!paused && (
            <button type="button" className="link-btn" onClick={() => setEditing(true)}>
              {t('modifyBtn')}
            </button>
          )}
        </div>
      )}
    </form>
  );
}
