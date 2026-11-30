import { useState } from 'react';
import './LoginView.css';
import { api } from '../lib/api.js';
import { useLanguage } from '../context/LanguageContext.jsx';

export default function LoginView({ onStudentLogin, onTeacherLogin }) {
  const { lang, setLang, t } = useLanguage();
  const [mode, setMode] = useState('student');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const [nickname, setNickname] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [className, setClassName] = useState('');
  const [groups, setGroups] = useState('3');
  const [totalWeeks, setTotalWeeks] = useState('24');
  const [secret, setSecret] = useState('');
  const [teacherToken, setTeacherToken] = useState('');

  const switchMode = (m) => {
    setMode(m);
    setErrorMsg('');
  };

  const run = async (fn) => {
    setErrorMsg('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setErrorMsg(e.message || t('errGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const handleStudent = (e) => {
    e.preventDefault();
    const name = nickname.trim();
    const code = joinCode.trim().toUpperCase();
    if (!name) return setErrorMsg(t('errNoNickname'));
    if (!code) return setErrorMsg(t('errNoJoinCode'));
    run(async () => {
      await api.getLobby(code);
      onStudentLogin({ nickname: name, joinCode: code });
    });
  };

  const handleCreate = (e) => {
    e.preventDefault();
    if (!className.trim()) return setErrorMsg(t('errNoClassName'));
    run(async () => {
      const created = await api.createClass({
        name: className.trim(),
        groups: Number(groups),
        totalWeeks: Number(totalWeeks),
        ...(secret ? { secret } : {}),
      });
      onTeacherLogin({ teacherToken: created.teacherToken, created });
    });
  };

  const handleResume = (e) => {
    e.preventDefault();
    const token = teacherToken.trim();
    if (!token) return setErrorMsg(t('errNoTeacherToken'));
    run(async () => {
      await api.getDashboard(token);
      onTeacherLogin({ teacherToken: token });
    });
  };

  const isEn = lang === 'en';

  return (
    <div className="login-wrapper">
      <button
        type="button"
        className={`lang-toggle-pill ${isEn ? 'is-en' : ''}`}
        onClick={() => setLang(isEn ? 'zh' : 'en')}
        aria-label="Switch Language"
      >
        <span className="lang-toggle-thumb" />
        <span className={`lang-toggle-text ${!isEn ? 'active' : ''}`}>中文</span>
        <span className={`lang-toggle-text ${isEn ? 'active' : ''}`}>EN</span>
      </button>

      <div className="login-card">
        <div className="login-header">
          <h2 className="login-brand-title">{t('brandTitle')}</h2>
        </div>

        {mode !== 'student' && (
          <div className="mode-tabs">
            <button type="button" className={mode === 'create' ? 'active' : ''} onClick={() => switchMode('create')}>
              {t('tabCreateClass')}
            </button>
            <button type="button" className={mode === 'resume' ? 'active' : ''} onClick={() => switchMode('resume')}>
              {t('tabResumeClass')}
            </button>
          </div>
        )}

        {errorMsg && <div className="error-alert login-error-gap">{errorMsg}</div>}

        {mode === 'student' && (
          <form onSubmit={handleStudent} className="login-form">
            <div className="form-item">
              <label htmlFor="nickname">{t('nicknameLabel')}</label>
              <input
                id="nickname"
                type="text"
                maxLength={20}
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
              />
            </div>
            <div className="form-item">
              <label htmlFor="joinCode">{t('joinCodeLabel')}</label>
              <input
                id="joinCode"
                type="text"
                autoCapitalize="characters"
                className="code-input"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              />
            </div>
            <button type="submit" className="btn-primary login-btn" disabled={busy}>
              {busy ? t('confirming') : t('enterGameBtn')}
            </button>
          </form>
        )}

        {mode === 'create' && (
          <form onSubmit={handleCreate} className="login-form">
            <div className="form-item">
              <label htmlFor="className">{t('classNameLabel')}</label>
              <input
                id="className"
                type="text"
                placeholder={t('classNamePlaceholder')}
                maxLength={60}
                value={className}
                onChange={(e) => setClassName(e.target.value)}
              />
            </div>
            <div className="form-item">
              <label htmlFor="groups">{t('groupsLabel')}</label>
              <input id="groups" type="number" min="1" max="30" value={groups} onChange={(e) => setGroups(e.target.value)} />
            </div>
            <div className="form-item">
              <label htmlFor="totalWeeks">{t('totalWeeksLabel')}</label>
              <input id="totalWeeks" type="number" min="1" max="100" value={totalWeeks} onChange={(e) => setTotalWeeks(e.target.value)} />
            </div>
            <div className="form-item">
              <label htmlFor="secret">{t('secretLabel')}</label>
              <input id="secret" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} />
            </div>
            <button type="submit" className="btn-primary login-btn" disabled={busy}>
              {busy ? t('creatingClass') : t('createClassBtn')}
            </button>
          </form>
        )}

        {mode === 'resume' && (
          <form onSubmit={handleResume} className="login-form">
            <div className="form-item">
              <label htmlFor="teacherToken">{t('teacherTokenLabel')}</label>
              <input
                id="teacherToken"
                type="text"
                value={teacherToken}
                onChange={(e) => setTeacherToken(e.target.value)}
              />
            </div>
            <button type="submit" className="btn-primary login-btn" disabled={busy}>
              {busy ? t('confirming') : t('enterConsoleBtn')}
            </button>
          </form>
        )}

        <div className="login-switch">
          {mode === 'student' ? (
            <button type="button" onClick={() => switchMode('create')}>{t('imTeacher')}</button>
          ) : (
            <button type="button" onClick={() => switchMode('student')}>{t('backToStudent')}</button>
          )}
        </div>
      </div>
    </div>
  );
}
