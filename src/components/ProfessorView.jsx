import { useState } from 'react';
import './ProfessorView.css';
import { useProfessor } from '../hooks/useProfessor.js';
import { ROLE_INFO } from '../lib/adapters.js';
import ClassAdminPanel from './ClassAdminPanel.jsx';

export default function ProfessorView({ teacherToken, justCreated, onLogout }) {
  const { model, error, loading, busy, start, pause, resolve, nextWeek, end, deleteClass, downloadCsv } = useProfessor(teacherToken);
  const [selectedView, setSelectedView] = useState('overview'); // 'overview' | group.id
  const [notReady, setNotReady] = useState(null);
  const [message, setMessage] = useState('');
  const [showToken, setShowToken] = useState(Boolean(justCreated));

  if (loading) {
    return <div className="prof-container"><p className="submission-progress">載入主控台中…</p></div>;
  }
  if (!model) {
    return (
      <div className="prof-container">
        <div className="error-banner">無法載入主控台：{error?.message ?? '未知錯誤'}</div>
        <button className="exit-btn" onClick={onLogout}>回到登入頁</button>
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
    if (r.resolved.length) setMessage(`已結算第 ${r.resolved.join('、')} 組，學生端已跳轉至結果報告頁`);
  };

  const handleNextWeek = async () => {
    setNotReady(null);
    const r = await act(() => nextWeek());
    if (r) setMessage(`已開啟第 ${model.currentWeek + 1} 期，學生端已切回決策輸入頁`);
  };

  const { status, globalPhase, currentWeek } = model;

  // 計算全班總覽數據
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

  // 失分越少排名越靠前（由小到大升冪排列，同分並列）
  const ascendingScores = [...overviewRows]
    .map((r) => r.groupPenalty)
    .sort((a, b) => a - b);

  const overviewWithRank = overviewRows.map((row) => ({
    ...row,
    rank: ascendingScores.indexOf(row.groupPenalty) + 1,
  }));

  // 判斷全班是否皆已提交決策
  const playingGroups = overviewRows.filter((g) => g.status === 'playing');
  const everyoneSubmitted =
    model.allGroupsSubmitted ||
    (playingGroups.length > 0 && playingGroups.every((g) => g.isAllSubmitted));

  const selectedGroup = model.groups.find((g) => g.id === selectedView) ?? model.groups[0];

  let badge;
  if (status === 'waiting') {
    badge = <span className="status-badge bg-amber">等待開始</span>;
  } else if (status === 'paused') {
    badge = <span className="status-badge bg-amber">已暫停</span>;
  } else if (status === 'finished') {
    badge = <span className="status-badge bg-green">遊戲結束</span>;
  } else if (everyoneSubmitted) {
    badge = <span className="status-badge bg-green">全部組別均已提交決策</span>;
  } else {
    badge = <span className="status-badge bg-amber">尚有組別尚未提交決策</span>;
  }

  // 去除角色名稱裡的英文括號（例如 "零售商 (Retailer)" -> "零售商"）
  const cleanRoleName = (name) => String(name || '').replace(/\s*\([^)]*\)\s*/g, '').trim();

  return (
    <div className="prof-container">
      <header className="prof-header">
        <div>
          <h2 className="prof-brand-title">
            🎓 <span className="brand-art-font">Beer Game</span>
            <span className="teacher-role-tag">（教師端）</span>
          </h2>
          <p className="header-join-code">學生班級代碼：<strong>{model.joinCode}</strong></p>
        </div>
        <div className="prof-header-actions">
          <button className="exit-btn" onClick={() => setShowToken((v) => !v)}>
            {showToken ? '隱藏教師代碼' : '顯示教師代碼'}
          </button>
          <button className="exit-btn" onClick={onLogout}>登出主控台</button>
        </div>
      </header>

      {showToken && (
        <div className="info-banner">
          {justCreated && <strong>班級建立成功！</strong>}
          <div>
            教師代碼（之後在其他裝置進入主控台要用，<strong>請複製存好、不要給學生</strong>）：
          </div>
          <code className="token-code">{teacherToken}</code>
        </div>
      )}

      {/* 無外框，下方以分隔線區隔 */}
      <div className="prof-control-banner">
        <div className="banner-info">
          <div className="phase-pill">
            目前進程：
            <strong>
              {status === 'waiting' ? '尚未開始' : `第 ${currentWeek} 期`}
              <span className="weeks-total"> / 共 {model.totalWeeks} 期</span>
            </strong>
            {badge}
          </div>
        </div>

        <div className="banner-action">
          {status === 'waiting' && (
            <button className="btn-primary prof-big-btn" disabled={busy} onClick={() => act(() => start())}>
              開始遊戲
            </button>
          )}
          {status === 'paused' && (
            <button className="btn-primary prof-big-btn" disabled={busy} onClick={() => act(() => start())}>
              繼續遊戲
            </button>
          )}
          {status === 'playing' && globalPhase === 'decision' && (
            <button className="btn-primary prof-big-btn" disabled={busy} onClick={() => handleResolve(false)}>
              結算本期
            </button>
          )}
          {status === 'playing' && globalPhase === 'result' && (
            <button className="btn-primary prof-big-btn" disabled={busy} onClick={handleNextWeek}>
              開啟第 {currentWeek + 1} 期
            </button>
          )}
          <div className="secondary-actions">
            {status === 'playing' && (
              <button className="quick-test-btn" disabled={busy} onClick={() => act(() => pause())}>暫停遊戲</button>
            )}
            <button className="quick-test-btn" onClick={() => act(() => downloadCsv())}>下載 CSV</button>
          </div>
        </div>
      </div>

      {message && <div className="info-banner">{message}</div>}

      {notReady && (
        <div className="warn-banner">
          <div>
            以下組別還有人沒送出，這次沒有結算：
            {notReady.map((g) => (
              <div key={g.groupNo}>
                ・第 {g.groupNo} 組：{g.waitingFor.map((r) => cleanRoleName(ROLE_INFO[r].name)).join('、')}
              </div>
            ))}
          </div>
          <button className="btn-primary" disabled={busy} onClick={() => handleResolve(true)}>
            強制結算（未送出者預設出貨與訂貨皆為 0）
          </button>
        </div>
      )}

      {/* 組別情況下拉選單（固定最上方為全班情況總覽） */}
      <div className="prof-filter-row">
        <div className="group-select-bar">
          <label htmlFor="prof-group-select">組別情況：</label>
          <select
            id="prof-group-select"
            value={selectedView}
            onChange={(e) => setSelectedView(e.target.value)}
          >
            <option value="overview">全班情況總覽</option>
            {model.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 視圖 A：全班情況總覽 */}
      {selectedView === 'overview' ? (
        <div className="prof-card">
          <h3>全班情況總覽</h3>
          <div className="table-responsive">
            <table className="prof-table">
              <thead>
                <tr>
                  <th>組別</th>
                  <th>提交狀態</th>
                  <th>排名</th>
                  <th>本期失分</th>
                  <th>累計存貨失分</th>
                  <th>累計欠貨失分</th>
                  <th>累計總失分</th>
                </tr>
              </thead>
              <tbody>
                {overviewWithRank.map((row) => (
                  <tr key={row.id}>
                    <td><strong>{row.label}</strong></td>
                    <td>
                      {row.status !== 'playing' || row.phase !== 'decision' ? (
                        <span className="text-muted-cell">-</span>
                      ) : row.isAllSubmitted ? (
                        <span className="status-submitted-white">
                          已提交 <span className="green-check">✓</span>
                        </span>
                      ) : (
                        <span className="status-unsubmitted-amber">尚未提交</span>
                      )}
                    </td>
                    <td><strong>第 {row.rank} 名</strong></td>
                    <td>{row.roundTotalPenalty} 分</td>
                    <td>{row.cumInvPenalty} 分</td>
                    <td>{row.cumDelayPenalty} 分</td>
                    <td className="text-total"><strong>{row.groupPenalty} 分</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* 視圖 B：單一組別詳細數據 */
        <div className="prof-card">
          <h3>{selectedGroup.label}（小組代碼 {selectedGroup.code}）</h3>
          <div className="table-responsive">
            <table className="prof-table">
              <thead>
                <tr>
                  <th>角色</th>
                  <th>提交狀態</th>
                  <th>目前存貨總量</th>
                  {model.manualShipping && <th>本期出貨</th>}
                  <th>本期訂單</th>
                  <th>本期存貨失分</th>
                  <th>本期欠貨失分</th>
                  <th>本期總失分</th>
                  <th>累計總失分</th>
                </tr>
              </thead>
              <tbody>
                {selectedGroup.roleStatuses.map((item) => {
                  const roundNodePenalty = (item.invPenalty ?? 0) + (item.delayPenalty ?? 0);
                  return (
                    <tr key={item.roleId}>
                      <td><strong>{cleanRoleName(item.roleName)}</strong></td>
                      <td>
                        {selectedGroup.status !== 'playing' || selectedGroup.phase !== 'decision' ? (
                          '-'
                        ) : item.isAuto ? (
                          <span className="status-submitted-white">
                            已自動帶入 <span className="green-check">✓</span>
                          </span>
                        ) : item.submitted ? (
                          <span className="status-submitted-white">
                            已提交 <span className="green-check">✓</span>
                          </span>
                        ) : (
                          <span className="status-unsubmitted-amber">尚未提交</span>
                        )}
                      </td>
                      <td><strong>{item.inventory} 箱</strong></td>
                      {model.manualShipping && (
                        <td>{item.shipPlaced !== null ? `${item.shipPlaced} 箱` : '-'}</td>
                      )}
                      <td>{item.orderPlaced !== null ? `${item.orderPlaced} 箱` : '-'}</td>
                      <td>{item.invPenalty} 分</td>
                      <td>{item.delayPenalty} 分</td>
                      <td><strong>{roundNodePenalty} 分</strong></td>
                      <td className="text-total"><strong>{item.myPenalty} 分</strong></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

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
