import { createInstance } from 'i18next';

const en = {
  pages: 'Documentation',
  toc: 'On this page',
  skip: 'Skip to content',
  neighbors: 'Adjacent pages',
  search: 'Search docs',
  copy: 'Copy code',
  copied: 'Copied',
  copyFailed: 'Copy manually',
};
const zh = {
  pages: '文档',
  toc: '本页目录',
  skip: '跳到正文',
  neighbors: '相邻页面',
  search: '搜索文档',
  copy: '复制代码',
  copied: '已复制',
  copyFailed: '请手动复制',
};

export async function siteLocale(labels) {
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
    return { t, dir: i18n.dir(lang), client: JSON.stringify(client) };
  };
}
