import { useState } from 'react';
import { useLanguage } from '../context/LanguageContext.jsx';
import './ClassAdminPanel.css';
import './AiSettingsPanel.css';

// 教授主控台的「AI 設定」：AI 隊友的性格、AI 教練開關（含 A/B 對照）。
// 開始後就鎖住，避免同一局前後設定不同，研究資料無法比較。
// 外框沿用 ClassAdminPanel 的 admin-panel / admin-row / admin-btn 樣式。
const STYLE_IDS = ['typical', 'rational', 'panic', 'passThrough'];
const COACH_MODE_IDS = ['on', 'ab', 'off'];

export default function AiSettingsPanel({ model, busy, onSave, onDownloadCoach }) {
  const { t, getGroupName } = useLanguage();
  const [agentStyle, setAgentStyle] = useState(model.agentStyle);
  const [coachMode, setCoachMode] = useState(model.coachMode);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const locked = !model.canConfigure;
  const dirty = agentStyle !== model.agentStyle || coachMode !== model.coachMode;
  const shownStyle = locked ? model.agentStyle : agentStyle;

  const save = async () => {
    setError('');
    setSaved(false);
    try {
      await onSave({ agentStyle, coachMode });
      setSaved(true);
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <section className="admin-panel ai-settings">
      <h3>🤖 {t('aiSettingsTitle')}</h3>
      {error && <div className="error-banner">{error}</div>}

      <div className="admin-row">
        <div>
          <label htmlFor="agent-style"><strong>{t('aiStyleLabel')}</strong></label>
          <p>{t('aiStyleNote')}</p>
          <select id="agent-style" value={shownStyle} disabled={locked || busy}
            onChange={(e) => { setAgentStyle(e.target.value); setSaved(false); }}>
            {STYLE_IDS.map((id) => <option key={id} value={id}>{t(`aiStyle_${id}`)}</option>)}
          </select>
          <p className="ai-note">{t(`aiStyle_${shownStyle}_desc`)}</p>
        </div>
      </div>

      <div className="admin-row">
        <div>
          <label htmlFor="coach-mode"><strong>{t('coachModeLabel')}</strong></label>
          <p>{t('coachModeNote')}</p>
          <select id="coach-mode" value={locked ? model.coachMode : coachMode} disabled={locked || busy}
            onChange={(e) => { setCoachMode(e.target.value); setSaved(false); }}>
            {COACH_MODE_IDS.map((id) => <option key={id} value={id}>{t(`coachMode_${id}`)}</option>)}
          </select>
        </div>
        {locked ? (
          <span className="admin-done">{t('aiLocked')}</span>
        ) : (
          <div className="admin-actions">
            {saved && !dirty && <span className="admin-done">{t('aiSaved')}</span>}
            <button className="admin-btn" onClick={save} disabled={busy || !dirty}>{t('aiSaveBtn')}</button>
          </div>
        )}
      </div>

      <div className="admin-row">
        <div>
          <strong>{t('coachLogTitle')}</strong>
          <p>
            {model.groups.map((g) => {
              const name = getGroupName(g.groupNo, g.label);
              const count = (kind) => g.coachMessages.filter((m) => m.kind === kind).length;
              return (
                <span key={g.id} className="coach-stat">
                  {g.coachEnabled ? t('coachStatOn', name, count('question'), count('answer')) : t('coachStatOff', name)}
                </span>
              );
            })}
          </p>
        </div>
        <button className="admin-btn" onClick={onDownloadCoach}>{t('downloadCoachCsvBtn')}</button>
      </div>
    </section>
  );
}
