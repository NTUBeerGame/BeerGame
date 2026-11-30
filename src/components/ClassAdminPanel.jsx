import { useState } from 'react';
import './ClassAdminPanel.css';
import { useLanguage } from '../context/LanguageContext.jsx';

export default function ClassAdminPanel({ joinCode, status, busy, onEnd, onDownloadCsv, onDelete }) {
  const { t } = useLanguage();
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
      <div className="admin-header-bar">
        <h3>{t('classAdminTitle')}</h3>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <div className="admin-row">
        <div className="admin-end-inline">
          {finished ? (
            <span className="admin-done">{t('gameEndedTag')}</span>
          ) : confirmEnd ? (
            <div className="admin-actions">
              <button className="admin-btn" onClick={() => setConfirmEnd(false)} disabled={busy}>{t('cancelBtn')}</button>
              <button className="admin-btn warn" onClick={handleEnd} disabled={busy}>{t('confirmEndBtn')}</button>
            </div>
          ) : (
            <button className="admin-btn warn" onClick={() => setConfirmEnd(true)} disabled={busy}>{t('endGameBtn')}</button>
          )}
          <p className="admin-end-note">{t('endGameNote')}</p>
        </div>
      </div>

      <div className="admin-row danger">
        <div>
          <strong className="admin-danger-title">{t('permDeleteTitle')}</strong>
          <div className="admin-delete-inline">
            <label htmlFor="confirm-delete">
              {t('confirmDeletePrefix')} <code>{joinCode}</code> {t('confirmDeleteSuffix')}
            </label>
            <input
              id="confirm-delete"
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value.toUpperCase())}
              placeholder={joinCode}
              autoComplete="off"
            />
            <span className="admin-csv-reminder">{t('downloadCsvReminder')}</span>
          </div>
        </div>
        <button className="admin-btn danger" onClick={handleDelete} disabled={!canDelete}>
          {deleting ? t('deletingBtn') : t('permDeleteBtn')}
        </button>
      </div>
    </section>
  );
}
