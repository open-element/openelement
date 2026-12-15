import { createInstance } from 'i18next';

const en = {
  pages: 'Documentation',
  toc: 'On this page',
  skip: 'Skip to content',
  neighbors: 'Adjacent pages',
  search: 'Search docs',
  close: 'Close',
  navigate: 'Navigate',
  open: 'Open',
  copy: 'Copy code',
  copied: 'Copied',
  copyFailed: 'Copy manually',
  browse: 'Browse documentation',
  searching: 'Searching…',
  results_one: 'Showing {{count}} result',
  results_other: 'Showing {{count}} results',
  empty: 'No results in this language. Try fewer words or switch languages.',
  unavailable: 'Search unavailable. Browse the topics below.',
};
const zh = {
  pages: '文档',
  toc: '本页目录',
  skip: '跳到正文',
  neighbors: '相邻页面',
  search: '搜索文档',
  close: '关闭',
  navigate: '选择',
  open: '打开',
  copy: '复制代码',
  copied: '已复制',
  copyFailed: '请手动复制',
  browse: '浏览文档',
  searching: '搜索中…',
  results_other: '显示 {{count}} 项',
  empty: '未找到中文结果。请缩短关键词或切换语言。',
  unavailable: '搜索不可用，请浏览以下目录。',
};

export async function siteLocale(labels, search) {
  const i18n = createInstance();
  await i18n.init({
    lng: 'en',
    fallbackLng: 'en',
    resources: { en: { translation: { ...en } }, zh: { translation: { ...zh } } },
  });
  for (const [lang, values] of Object.entries(labels ?? {}))
    i18n.addResources(Intl.getCanonicalLocales(lang)[0], 'translation', values);

  return (lang) => {
    const t = i18n.getFixedT(lang);
    const client = { copy: t('copy'), copied: t('copied'), copyFailed: t('copyFailed') };
    // Resolve all eight possible result counts here, keeping i18next out of the browser.
    if (search) {
      client.browse = t('browse');
      client.searching = t('searching');
      client.unavailable = t('unavailable');
      client.results = Array.from({ length: 9 }, (_, count) =>
        count ? t('results', { count }) : t('empty'),
      );
    }
    return { t, dir: i18n.dir(lang), client: JSON.stringify(client) };
  };
}
