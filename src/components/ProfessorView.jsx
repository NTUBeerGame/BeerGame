import { useState } from 'react';
import './ProfessorView.css';
import { useProfessor } from '../hooks/useProfessor.js';
import { ROLE_INFO } from '../lib/adapters.js';
import ClassAdminPanel from './ClassAdminPanel.jsx';
import AiSettingsPanel from './AiSettingsPanel.jsx';
import AnalystPanel from './AnalystPanel.jsx';
import { useLanguage } from '../context/LanguageContext.jsx';

export default function ProfessorView({ teacherToken, justCreated, onLogout }) {
  const { t, getRoleName } = useLanguage();
  const { model, error, loading, busy, start, pause, resolve, nextWeek, end, configure, analyze, loadAnalysis, deleteClass, downloadCsv } = useProfessor(teacherToken);
  const [selectedView, setSelectedView] = useState('overview');
  const [notReady, setNotReady] = useState(null);
  const [message, setMessage] = useState('');
  const [showToken, setShowToken] = useState(Boolean(justCreated));

  if (loading) {
    return <div className="prof-container"><p className="submission-progress">{t('loadingConsole')}</p></div>;
  }
  if (!model) {
    return (
      <div className="prof-container">
        <div className="error-banner">{t('consoleLoadFail')}{error?.message ?? t('unknownError')}</div>
        <button className="exit-btn" onClick={onLogout}>{t('backToLogin')}</button>
      </div>
    );
  }

  const act = async (fn) => {
    setMessage('');
    try {
      return await fn();
    } catch (e) {
      setMessage(e.message);
      return null;
    }
  };

  const handleResolve = async (force = false) => {
    const r = await act(() => resolve(force ? { force: true } : undefined));
    if (!r) return;
    setNotReady(r.notReady?.length ? r.notReady : null);
    if (r.resolved.length) setMessage(t('msgResolved', r.resolved.join('、')));
  };

  const handleNextWeek = async () => {
    setNotReady(null);
    const r = await act(() => nextWeek());
    if (r) setMessage(t('msgNextWeek', model.currentWeek + 1));
  };

  const { status, globalPhase, currentWeek } = model;

  const overviewRows = model.groups.map((g) => {
    const roundTotalPenalty = g.roleStatuses.reduce(
      (sum, item) => sum + (item.invPenalty ?? 0) + (item.delayPenalty ?? 0),
      0
    );
    const cumInvPenalty = g.roleStatuses.reduce(
      (sum, item) => sum + (item.cumulativeInvPenalty ?? item.totalInvPenalty ?? item.invPenalty ?? 0),
      0
    );
    const cumDelayPenalty = g.roleStatuses.reduce(
      (sum, item) => sum + (item.cumulativeDelayPenalty ?? item.totalDelayPenalty ?? item.delayPenalty ?? 0),
      0
    );
    const isAllSubmitted =
      g.allSubmitted ??
      g.roleStatuses.every((item) => item.isAuto || item.submitted);

    return {
      id: g.id,
      groupNo: g.groupNo,
      label: g.label,
      status: g.status,
      phase: g.phase,
      isAllSubmitted,
      roundTotalPenalty,
      cumInvPenalty,
      cumDelayPenalty,
      groupPenalty: Number(g.groupPenalty ?? 0),
    };
  });

  // 失分以負數顯示：越接近 0 越好，所以用絕對值由小到大排名（同分同名次）
  const ascendingScores = [...overviewRows]
    .map((r) => Math.abs(r.groupPenalty))
    .sort((a, b) => a - b);

  const overviewWithRank = overviewRows.map((row) => ({
    ...row,
    rank: ascendingScores.indexOf(Math.abs(row.groupPenalty)) + 1,
  }));

  const playingGroups = overviewRows.filter((g) => g.status === 'playing');
  const everyoneSubmitted =
    model.allGroupsSubmitted ||
    (playingGroups.length > 0 && playingGroups.every((g) => g.isAllSubmitted));

  const selectedGroup = model.groups.find((g) => g.id === selectedView) ?? model.groups[0];

  let badge;
  if (status === 'waiting') {
    badge = <span className="status-badge bg-amber">{t('badgeWaiting')}</span>;
  } else if (status === 'paused') {
    badge = <span className="status-badge bg-amber">{t('badgePaused')}</span>;
  } else if (status === 'finished') {
    badge = <span className="status-badge bg-green">{t('badgeFinished')}</span>;
  } else if (everyoneSubmitted) {
    badge = <span className="status-badge bg-green">{t('badgeAllSubmitted')}</span>;
  } else {
    badge = <span className="status-badge bg-amber">{t('badgeSomeUnsubmitted')}</span>;
  }

  return (
    <div className="prof-container">
      <header className="prof-header">
        <div>
          <h2 className="prof-brand-title">
            🎓 <span className="brand-art-font">{t('brandTitle')}</span>
            <span className="teacher-role-tag">{t('teacherTag')}</span>
          </h2>
          <p className="header-join-code">{t('studentJoinCode')}<strong>{model.joinCode}</strong></p>
        </div>
        <div className="prof-header-actions">
          <button className="exit-btn" onClick={() => setShowToken((v) => !v)}>
            {showToken ? t('hideToken') : t('showToken')}
          </button>
          <button className="exit-btn" onClick={onLogout}>{t('logoutConsole')}</button>
        </div>
      </header>

      {showToken && (
        <div className="info-banner">
          {justCreated && <strong>{t('classCreatedSuccess')}</strong>}
          <div>
            {t('teacherTokenHintPrefix')}
            <strong>{t('teacherTokenHintBold')}</strong>
            {t('teacherTokenHintSuffix')}
          </div>
          <code className="token-code">{teacherToken}</code>
        </div>
      )}

      <div className="prof-control-banner">
        <div className="banner-info">
          <div className="phase-pill">
            {t('currentProgress')}
            <strong>
              {status === 'waiting' ? t('notStartedYet') : t('currentWeekLabel', currentWeek)}
              <span className="weeks-total">{t('totalWeeksUnit', model.totalWeeks)}</span>
            </strong>
            {badge}
          </div>
        </div>

        <div className="banner-action">
          {status === 'waiting' && (
            <button className="btn-primary prof-big-btn" disabled={busy} onClick={() => act(() => start())}>
              {t('startGameBtn')}
            </button>
          )}
          {status === 'paused' && (
            <button className="btn-primary prof-big-btn" disabled={busy} onClick={() => act(() => start())}>
              {t('resumeGameBtn')}
            </button>
          )}
          {status === 'playing' && globalPhase === 'decision' && (
            <button className="btn-primary prof-big-btn" disabled={busy} onClick={() => handleResolve(false)}>
              {t('resolveRoundBtn')}
            </button>
          )}
          {status === 'playing' && globalPhase === 'result' && (
            <button className="btn-primary prof-big-btn" disabled={busy} onClick={handleNextWeek}>
              {t('openNextWeekBtn', currentWeek + 1)}
            </button>
          )}
          <div className="secondary-actions">
            {status === 'playing' && (
              <button className="quick-test-btn" disabled={busy} onClick={() => act(() => pause())}>
                {t('pauseGameBtn')}
              </button>
            )}
            <button className="quick-test-btn" onClick={() => act(() => downloadCsv())}>
              {t('downloadCsvBtn')}
            </button>
          </div>
        </div>
      </div>

      {message && <div className="info-banner">{message}</div>}

      {notReady && (
        <div className="warn-banner">
          <div>
            {t('notReadyTitle')}
            {notReady.map((g) => (
              <div key={g.groupNo}>
                {t(
                  'notReadyRow',
                  g.groupNo,
                  g.waitingFor.map((r) => getRoleName(r, ROLE_INFO[r]?.name)).join('、')
                )}
              </div>
            ))}
          </div>
          <button className="btn-primary" disabled={busy} onClick={() => handleResolve(true)}>
            {t('forceResolveBtn')}
          </button>
        </div>
      )}

      <div className="prof-filter-row">
        <div className="group-select-bar">
          <label htmlFor="prof-group-select">{t('groupStatusLabel')}</label>
          <select
            id="prof-group-select"
            value={selectedView}
            onChange={(e) => setSelectedView(e.target.value)}
          >
            <option value="overview">{t('allClassOverview')}</option>
            {model.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {t('groupOptionLabel', g.groupNo, g.label)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {selectedView === 'overview' ? (
        <div className="prof-card">
          <h3>{t('allClassOverview')}</h3>
          <div className="table-responsive">
            <table className="prof-table">
              <thead>
                <tr>
                  <th>{t('colGroup')}</th>
                  <th>{t('colSubmitStatus')}</th>
                  <th>{t('colRank')}</th>
                  <th>{t('colRoundPenalty')}</th>
                  <th>{t('colCumInvPenalty')}</th>
                  <th>{t('colCumDelayPenalty')}</th>
                  <th>{t('colCumTotalPenalty')}</th>
                </tr>
              </thead>
              <tbody>
                {overviewWithRank.map((row) => (
                  <tr key={row.id}>
                    <td><strong>{t('groupOptionLabel', row.groupNo, row.label)}</strong></td>
                    <td>
                      {row.status !== 'playing' || row.phase !== 'decision' ? (
                        <span className="text-muted-cell">-</span>
                      ) : row.isAllSubmitted ? (
                        <span className="status-submitted-white">
                          {t('statusSubmitted')} <span className="green-check">✓</span>
                        </span>
                      ) : (
                        <span className="status-unsubmitted-amber">{t('statusUnsubmitted')}</span>
                      )}
                    </td>
                    <td><strong>{t('rankText', row.rank)}</strong></td>
                    <td>{row.roundTotalPenalty} {t('unitScore')}</td>
                    <td>{row.cumInvPenalty} {t('unitScore')}</td>
                    <td>{row.cumDelayPenalty} {t('unitScore')}</td>
                    <td className="text-total"><strong>{row.groupPenalty} {t('unitScore')}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="prof-card">
          <h3>
            {t('groupOptionLabel', selectedGroup.groupNo, selectedGroup.label)}
            {t('groupCodeSub', selectedGroup.code)}
          </h3>
          <div className="table-responsive">
            <table className="prof-table">
              <thead>
                <tr>
                  <th>{t('colRole')}</th>
                  <th>{t('colSubmitStatus')}</th>
                  <th>{t('colCurrStock')}</th>
                  {model.manualShipping && <th>{t('colRoundShip')}</th>}
                  <th>{t('colRoundOrder')}</th>
                  <th>{t('colRoundInvPenalty')}</th>
                  <th>{t('colRoundDelayPenalty')}</th>
                  <th>{t('colRoundNodePenalty')}</th>
                  <th>{t('colCumTotalPenalty')}</th>
                </tr>
              </thead>
              <tbody>
                {selectedGroup.roleStatuses.map((item) => {
                  const roundNodePenalty = (item.invPenalty ?? 0) + (item.delayPenalty ?? 0);
                  return (
                    <tr key={item.roleId}>
                      <td><strong>{getRoleName(item.roleId, item.roleName)}</strong></td>
                      <td>
                        {selectedGroup.status !== 'playing' || selectedGroup.phase !== 'decision' ? (
                          '-'
                        ) : item.isAuto ? (
                          <span className="status-submitted-white">
                            {t('statusAutoFilled')} <span className="green-check">✓</span>
                          </span>
                        ) : item.submitted ? (
                          <span className="status-submitted-white">
                            {t('statusSubmitted')} <span className="green-check">✓</span>
                          </span>
                        ) : (
                          <span className="status-unsubmitted-amber">{t('statusUnsubmitted')}</span>
                        )}
                      </td>
                      <td><strong>{item.inventory} {t('unitBox')}</strong></td>
                      {model.manualShipping && (
                        <td>{item.shipPlaced !== null ? `${item.shipPlaced} ${t('unitBox')}` : '-'}</td>
                      )}
                      <td>{item.orderPlaced !== null ? `${item.orderPlaced} ${t('unitBox')}` : '-'}</td>
                      <td>{item.invPenalty} {t('unitScore')}</td>
                      <td>{item.delayPenalty} {t('unitScore')}</td>
                      <td><strong>{roundNodePenalty} {t('unitScore')}</strong></td>
                      <td className="text-total"><strong>{item.myPenalty} {t('unitScore')}</strong></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <AnalystPanel
        teacherToken={teacherToken}
        week={`${model.currentWeek}-${model.globalPhase}-${model.status}`}
        loadAnalysis={loadAnalysis}
        onAnalyze={analyze}
        onDownloadMetrics={() => act(() => downloadCsv('metrics'))}
      />

      <AiSettingsPanel
        model={model}
        busy={busy}
        onSave={configure}
        onDownloadCoach={() => act(() => downloadCsv('coach'))}
      />

      <ClassAdminPanel
        joinCode={model.joinCode}
        status={model.status}
        busy={busy}
        onEnd={end}
        onDownloadCsv={() => act(() => downloadCsv())}
        onDelete={async (code) => {
          await deleteClass(code);
          onLogout();
        }}
      />
    </div>
  );
}
