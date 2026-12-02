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

  const switchLang = (nextLang) => {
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

  // 自動依據角色 ID 或中文角色名稱回傳對應語系名稱
  const getRoleName = (roleId, fallbackName) => {
    const dict = TRANSLATIONS[lang] || TRANSLATIONS.zh;
    const rawId = String(roleId || '').toLowerCase();
    if (dict[`role_${rawId}`]) return dict[`role_${rawId}`];

    const cleanZh = String(fallbackName || '').replace(/\s*\([^)]*\)\s*/g, '').trim();
    const zhToKey = {
      零售商: 'role_retailer',
      批發商: 'role_wholesaler',
      分銷商: 'role_distributor',
      製造商: 'role_manufacturer',
      工廠: 'role_factory',
    };
    if (zhToKey[cleanZh] && dict[zhToKey[cleanZh]]) {
      return dict[zhToKey[cleanZh]];
    }
    return cleanZh;
  };

  const getGroupName = (groupIdOrNumber, fallbackName) => {
    const str = String(fallbackName || '').trim();
    if (lang === 'en') {
      // 1. 優先從中文字串抓取數字（例如 "第 1 組" -> "Team 1"）
      const match = str.match(/第\s*(\d+)\s*組/);
      if (match) return `Team ${match[1]}`;
      // 2. 若後端沒傳中文名稱但有傳組別編號，直接組合
      if (typeof groupIdOrNumber === 'number' || /^\d+$/.test(String(groupIdOrNumber))) {
        return `Team ${groupIdOrNumber}`;
      }
    }
    return str || (groupIdOrNumber ? `第 ${groupIdOrNumber} 組` : '');
  };

  return (
    <LanguageContext.Provider value={{ lang, setLang: switchLang, t, getRoleName, getGroupName }}>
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
