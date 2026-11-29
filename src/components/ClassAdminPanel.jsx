import { useState } from 'react';
import './ClassAdminPanel.css';

// 教授主控台最下方的「班級管理」：結束遊戲、刪除班級資料。
// 兩個都是不能復原的操作，所以都要再確認一次。
export default function ClassAdminPanel({ joinCode, status, busy, onEnd, onDownloadCsv, onDelete }) {
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);

  const finished = status === 'finished';
  const canDelete = typed.trim().toUpperCase() === joinCode && !deleting;

  const handleEnd = async () => {
    setError('');
    try {
      await onEnd();
      setConfirmEnd(false);
    } catch (e) {
      setError(e.message);
    }
  };

  const handleDelete = async () => {
    setError('');
    setDeleting(true);
    try {
      await onDelete(typed.trim().toUpperCase());
    } catch (e) {
      setError(e.message);
      setDeleting(false);
    }
  };

  return (
    <section className="admin-panel">
      {/* 班級管理標題所在區塊改為深色橫幅底色與冷藍字樣 */}
      <div
        style={{
          background: '#0b1120',
          borderLeft: '4px solid #60a5fa',
          padding: '0.65rem 1rem',
          borderRadius: '6px',
          marginBottom: '1.25rem',
        }}
      >
        <h3 style={{ color: '#93c5fd', margin: 0, fontSize: '1.05rem' }}>班級管理</h3>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="admin-row">
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
          {finished ? (
            <span className="admin-done">遊戲已結束</span>
          ) : confirmEnd ? (
            <div className="admin-actions">
              <button className="admin-btn" onClick={() => setConfirmEnd(false)} disabled={busy}>取消</button>
              <button className="admin-btn warn" onClick={handleEnd} disabled={busy}>確定結束</button>
            </div>
          ) : (
            <button className="admin-btn warn" onClick={() => setConfirmEnd(true)} disabled={busy}>結束遊戲</button>
          )}
          <p style={{ margin: 0 }}>全班立刻結束，學生不能再送出決策。資料都會保留，仍可下載 CSV。</p>
        </div>
      </div>

      <div className="admin-row danger">
        <div>
          <strong style={{ display: 'block', marginBottom: '0.65rem' }}>永久刪除班級以及所有資料</strong>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <label htmlFor="confirm-delete">輸入班級代碼 <code>{joinCode}</code> 確認刪除：</label>
            <input
              id="confirm-delete"
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value.toUpperCase())}
              placeholder={joinCode}
              autoComplete="off"
            />
            <span style={{ fontSize: '0.85rem', color: '#f59e0b' }}>刪除前請記得下載 CSV</span>
          </div>
        </div>
        <button className="admin-btn danger" onClick={handleDelete} disabled={!canDelete}>
          {deleting ? '刪除中…' : '永久刪除'}
        </button>
      </div>
    </section>
  );
}
