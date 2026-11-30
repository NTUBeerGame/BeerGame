import { useState } from 'react';
import './LobbyView.css';
import { useLobby } from '../hooks/useLobby.js';
import { ROLE_INFO } from '../lib/adapters.js';
import { useLanguage } from '../context/LanguageContext.jsx';

const ROLES = Object.entries(ROLE_INFO).map(([id, info]) => ({ id, ...info }));

export default function LobbyView({ nickname, joinCode, onLogout, onStartGame }) {
  const { t, getRoleName } = useLanguage();
  const { model, seat, error, loading, claimRole, leaveRole } = useLobby(joinCode, nickname);
  const [selectedGroupId, setSelectedGroupId] = useState(null);
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  if (loading) {
    return <div className="lobby-container"><p className="lobby-hint">{t('loadingLobby')}</p></div>;
  }
  if (!model) {
    return (
      <div className="lobby-container">
        <div className="error-banner">{t('lobbyLoadFail')}{error?.message ?? t('unknownError')}</div>
        <button className="logout-btn" onClick={onLogout}>{t('backToLogin')}</button>
      </div>
    );
  }

  const group =
    model.groups.find((g) => g.id === (selectedGroupId ?? model.myGameId)) ?? model.groups[0];
  const slots = group.slots;
  const myRole = model.myGameId === group.id ? model.myRole : null;
  const started = group.status !== 'waiting';

  const act = async (fn) => {
    setActionError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setActionError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRoleSelect = (e) => {
    const roleId = e.target.value;
    if (busy) return;

    if (!roleId) {
      if (myRole && !started) {
        act(() => leaveRole());
      }
      return;
    }

    if (roleId === myRole) return;
    if (slots[roleId] !== null) return;
    act(() => claimRole(group.id, roleId));
  };

  const handleLogout = async () => {
    const myGroup = model.groups.find((g) => g.id === model.myGameId);
    if (seat && myGroup?.status === 'waiting') {
      try {
        await leaveRole();
      } catch {
        /* 讓不出來也照樣登出 */
      }
    }
    onLogout();
  };

  return (
    <div className="lobby-container">
      <div className="user-bar">
        <span className="brand-logo">{t('brandTitle')}</span>

        <div className="profile-menu-wrapper">
          <button
            type="button"
            className="profile-circle-btn"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label={t('profileAria')}
          >
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
              <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z" />
            </svg>
          </button>

          {menuOpen && (
            <div className="profile-dropdown">
              <div className="dropdown-info-row">
                <span className="dropdown-label">{t('classLabel')}</span>
                <span className="dropdown-value">{model.className || joinCode}</span>
              </div>
              <div className="dropdown-info-row">
                <span className="dropdown-label">{t('nicknameShort')}</span>
                <span className="dropdown-value">{nickname}</span>
              </div>
              <div className="dropdown-divider" />
              <button type="button" className="dropdown-logout-btn" onClick={handleLogout}>
                {t('logout')}
              </button>
            </div>
          )}
        </div>
      </div>

      <header className="lobby-header">
        <h1>{t('welcomeLobby')}</h1>
      </header>

      {actionError && <div className="error-banner">{actionError}</div>}

      <div className="group-selection">
        <div className="lobby-select-row">
          <label htmlFor="group-select">{t('groupLabel')}</label>
          <select
            id="group-select"
            value={group.id}
            onChange={(e) => setSelectedGroupId(e.target.value)}
            disabled={busy}
          >
            {model.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {t('groupOptionLabel', g.groupNo, g.label)}
                {g.status === 'playing' ? t('statusPlaying') : g.status === 'finished' ? t('statusFinished') : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="lobby-select-row">
          <label htmlFor="role-select">{t('roleLabel')}</label>
          <select
            id="role-select"
            value={myRole || ''}
            onChange={handleRoleSelect}
            disabled={busy}
          >
            <option value="">{t('selectRolePlaceholder')}</option>
            {ROLES.map((role) => {
              const occupant = slots[role.id];
              const isMine = myRole === role.id;
              const isOccupiedByOther = occupant !== null && !isMine;

              return (
                <option
                  key={role.id}
                  value={role.id}
                  disabled={isOccupiedByOther || (started && !isMine)}
                >
                  {getRoleName(role.id, role.name)}
                  {isOccupiedByOther ? t('occupiedBy', occupant) : ''}
                </option>
              );
            })}
          </select>
        </div>
      </div>

      <div className="lobby-footer">
        <button
          type="button"
          className="btn-primary"
          disabled={!seat || busy}
          onClick={() => onStartGame(seat)}
        >
          {t('enterGameBtn')}
        </button>
      </div>
    </div>
  );
}
