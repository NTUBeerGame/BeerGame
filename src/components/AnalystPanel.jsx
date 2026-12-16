import { useEffect, useState } from 'react';
import { useLanguage } from '../context/LanguageContext.jsx';
import './ClassAdminPanel.css';
import './AnalystPanel.css';

// 教授主控台的「AI 分析助理」：
//   上半部是程式算好的即時指標（每次結算後自動更新），不花錢
//   下半部是按鈕產生的 AI 報告：Claude 把指標寫成課後討論用的重點與問題
export default function AnalystPanel({ teacherToken, week, loadAnalysis, onAnalyze, onDownloadMetrics }) {
  const { t, lang, getGroupName, getRoleName } = useLanguage();
  const [metrics, setMetrics] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // 進入主控台、每次結算或換期時重新算指標（loadAnalysis 由 useProfessor 固定住，不會一直重抓）
  useEffect(() => {
    let cancelled = false;
    loadAnalysis()
      .then((out) => {
        if (cancelled) return;
        setMetrics(out.metrics);
        setReport(out.report);
      })
      .catch((e) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [loadAnalysis, teacherToken, week]);

  const analyze = async () => {
    setLoading(true);
    setError('');
    try {
      const out = await onAnalyze(lang);
      setMetrics(out.metrics);
      setReport(out.report);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const groups = metrics?.groups.filter((g) => g.analysis.weeks > 0) ?? [];
  const students = groups.flatMap((g) => g.analysis.roles.filter((r) => r.human).map((r) => ({ ...r, g })));
  const fmtBw = (x) => (x == null ? '–' : `×${x}`);

  return (
    <section className="admin-panel analyst-panel">
      <h3>📊 {t('analystTitle')}</h3>
      <p className="analyst-note">{t('analystNote')}</p>
      {error && <div className="error-banner">{error}</div>}

      {!groups.length ? (
        <p className="analyst-empty">{t('analystNoData')}</p>
      ) : (
        <>
          <h4>{t('analystGroupsTitle')}</h4>
          <div className="table-responsive">
            <table className="prof-table analyst-table">
              <thead>
                <tr>
                  <th>{t('colGroup')}</th>
                  <th>{t('coachModeLabel')}</th>
                  <th>{t('analystWeeks')}</th>
                  <th>{t('analystChainCost')}</th>
                  <th>{t('analystBullwhip')}</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.groupNo}>
                    <td><strong>{getGroupName(g.groupNo)}</strong></td>
                    <td>{g.coachEnabled ? t('analystOn') : t('analystOff')}</td>
                    <td>{g.analysis.weeks}</td>
                    <td>{g.analysis.chainCost}</td>
                    <td className="analyst-bw">{g.analysis.roles.map((r) => fmtBw(r.bullwhip)).join(' → ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="analyst-hint">{t('analystBullwhipHint')}</p>

          {students.length > 0 && (
            <>
              <h4>{t('analystStudentsTitle')}</h4>
              <div className="table-responsive">
                <table className="prof-table analyst-table">
                  <thead>
                    <tr>
                      <th>{t('colGroup')}</th>
                      <th>{t('colRole')}</th>
                      <th>{t('nicknameShort')}</th>
                      <th>{t('analystCost')}</th>
                      <th>{t('analystPeak')}</th>
                      <th>{t('analystBullwhipShort')}</th>
                      <th>β</th>
                      <th>{t('analystSeconds')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {students.map((r) => (
                      <tr key={`${r.g.groupNo}-${r.role}`}>
                        <td>{getGroupName(r.g.groupNo)}</td>
                        <td>{getRoleName(r.role)}</td>
                        <td>{r.g.nicknames?.[r.role] ?? '–'}</td>
                        <td>{r.totalCost}</td>
                        <td>{r.peakOrder}</td>
                        <td>{fmtBw(r.bullwhip)}</td>
                        <td>
                          {r.beta == null ? '–' : r.betaLevel === 'unreliable' ? (
                            <span className="beta-tag beta-unreliable" title={`β = ${r.beta}, R² = ${r.r2}`}>
                              {t('beta_unreliable')}
                            </span>
                          ) : (
                            <span className={`beta-tag beta-${r.betaLevel}`}>
                              {r.beta} {t(`beta_${r.betaLevel}`)}
                            </span>
                          )}
                        </td>
                        <td>{r.avgDecisionSec ?? '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="analyst-hint">{t('analystBetaHint')}</p>
            </>
          )}
        </>
      )}

      <div className="admin-row">
        <div>
          <strong>{t('analystReportTitle')}</strong>
          <p>{t('analystReportNote')}</p>
        </div>
        <div className="admin-actions">
          <button className="admin-btn" onClick={onDownloadMetrics} disabled={!groups.length}>{t('analystDownload')}</button>
          <button className="admin-btn analyst-go" onClick={analyze} disabled={loading || !groups.length}>
            {loading ? t('analystLoading') : report ? t('analystRegenerate') : t('analystGenerate')}
          </button>
        </div>
      </div>

      {report && (
        <article className="analyst-report">
          <div className="analyst-meta">
            {t('analystReportMeta', report.week, new Date(report.createdAt).toLocaleString(), report.model === 'template')}
          </div>
          <Markdown text={report.content} />
        </article>
      )}
    </section>
  );
}

/** 只支援報告用到的三種格式：## 標題、- 項目、**粗體**。不用 innerHTML，避免注入 */
function Markdown({ text }) {
  const blocks = [];
  let list = null;
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (line.startsWith('- ') || line.startsWith('* ')) {
      if (!list) blocks.push((list = { type: 'ul', items: [], key: i }));
      list.items.push(line.slice(2));
      return;
    }
    list = null;
    if (!line) return;
    if (line.startsWith('#')) blocks.push({ type: 'h', text: line.replace(/^#+\s*/, ''), key: i });
    else blocks.push({ type: 'p', text: line, key: i });
  });
  return blocks.map((b) => {
    if (b.type === 'h') return <h5 key={b.key}>{inline(b.text)}</h5>;
    if (b.type === 'p') return <p key={b.key}>{inline(b.text)}</p>;
    return <ul key={b.key}>{b.items.map((it, j) => <li key={j}>{inline(it)}</li>)}</ul>;
  });
}

const inline = (s) => s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
  part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : part);
