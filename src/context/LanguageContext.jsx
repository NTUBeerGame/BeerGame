import { createContext, useContext, useState } from 'react';
import { TRANSLATIONS } from '../lib/i18n.js';

const LanguageContext = createContext(null);

export function LanguageProvider({ children }) {
  const [lang, setLang] = useState(() => {
    try {
      return localStorage.getItem('beergame_lang') || 'zh';
    } catch {
      return 'zh';
    }
  });

  const toggleLang = (nextLang) => {
    const target = nextLang || (lang === 'zh' ? 'en' : 'zh');
    setLang(target);
    try {
      localStorage.setItem('beergame_lang', target);
    } catch {
      /* ignore */
    }
  };

  const t = (key, ...args) => {
    const dict = TRANSLATIONS[lang] || TRANSLATIONS.zh;
    const val = dict[key] ?? TRANSLATIONS.zh[key] ?? key;
    return typeof val === 'function' ? val(...args) : val;
  };

  // 統一處理角色名稱翻譯（支援 roleId 或原本帶英文括號的名稱）
  const getRoleName = (roleId, fallbackName) => {
    const key = `role_${String(roleId || '').toLowerCase()}`;
    const dict = TRANSLATIONS[lang] || TRANSLATIONS.zh;
    if (dict[key]) return dict[key];
    return String(fallbackName || '').replace(/\s*\([^)]*\)\s*/g, '').trim();
  };

  return (
    <LanguageContext.Provider value={{ lang, setLang: toggleLang, t, getRoleName }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return ctx;
}
