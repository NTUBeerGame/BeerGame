// AI 教練卡片：放在結果頁。
//   遊戲進行中：後端偵測到值得反思的行為時，會出一個問題，學生可以寫下想法（不寫也能繼續玩）
//   遊戲結束：顯示個人化回顧，會引用學生自己寫過的想法
// 教練只問問題、不給答案；這組沒有開教練（A/B 對照組）時整張卡片不顯示。
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useLanguage } from '../context/LanguageContext.jsx';
import './CoachCard.css';

export default function CoachCard({ token, week, finished, enabled }) {
  if (!enabled || !token) return null;
  return finished
    ? <Debrief token={token} />
    : <Question key={week} token={token} week={week} />;
}

function Question({ token, week }) {
  const { t, lang } = useLanguage();
  const [data, setData] = useState(null); // { question, answer }
  const [draft, setDraft] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api.coach(token, 'question', { lang })
      .then((res) => {
        if (cancelled || !res.question || res.week !== week) return;
        setData(res);
        setDraft(res.answer ?? '');
        setSaved(Boolean(res.answer));
      })
      .catch(() => { /* 教練失敗不影響遊戲，安靜略過 */ });
    return () => { cancelled = true; };
  }, [token, week, lang]);

  if (!data) return null;

  const submit = async (e) => {
    e.preventDefault();
    if (!draft.trim()) return setError(t('coachEmpty'));
    setSaving(true);
    setError('');
    try {
      await api.coach(token, 'answer', { week: data.question.week, text: draft });
      setSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="coach-card" aria-label={t('coachTitle')}>
      <div className="coach-head">
        <span className="coach-icon" aria-hidden="true">🧭</span>
        <span className="coach-title">{t('coachTitle')}</span>
      </div>
      <p className="coach-question">{data.question.content}</p>
      <form onSubmit={submit} className="coach-form">
        <label htmlFor="coach-answer" className="coach-hint">
          {t('coachHint')}
        </label>
        <textarea
          id="coach-answer"
          value={draft}
          maxLength={500}
          rows={2}
          onChange={(e) => { setDraft(e.target.value); setSaved(false); }}
          placeholder={t('coachPlaceholder')}
        />
        {error && <div className="coach-error">{error}</div>}
        <div className="coach-actions">
          {saved && <span className="coach-saved">{t('coachSaved')}</span>}
          <button type="submit" disabled={saving || saved}>
            {saving ? t('submitting') : saved ? t('coachSubmitted') : t('coachSubmit')}
          </button>
        </div>
      </form>
    </section>
  );
}

function Debrief({ token }) {
  const { t, lang } = useLanguage();
  const [text, setText] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api.coach(token, 'debrief', { lang })
      .then((res) => { if (!cancelled && res.debrief) setText(res.debrief); })
      .catch((err) => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [token, lang]);

  return (
    <section className="coach-card coach-debrief" aria-label={t('coachDebriefTitle')}>
      <div className="coach-head">
        <span className="coach-icon" aria-hidden="true">🧭</span>
        <span className="coach-title">{t('coachDebriefTitle')}</span>
      </div>
      {text && <p className="coach-question">{text}</p>}
      {!text && !error && <p className="coach-loading">{t('coachDebriefLoading')}</p>}
      {error && <div className="coach-error">{error}</div>}
    </section>
  );
}
