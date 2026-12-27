import type { Locale } from '@/types/pdf';
import { zhCN } from './zh-CN';
import { enUS } from './en-US';

const dictionaries = {
  'zh-CN': zhCN,
  'en-US': enUS,
} as const;

export function getDictionary(locale: Locale) {
  return dictionaries[locale];
}

export function useT(locale: Locale) {
  return dictionaries[locale];
}

export { zhCN, enUS };
