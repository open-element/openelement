import type { SiteLocale } from '../../site-config.ts';
import type { NpmTagObservation, NpmTags } from '../../lib/npm-tag-observation.ts';
import {
  HISTORICAL_NPM_TAGS,
  HISTORICAL_REGISTRY_DATE,
  NPM_TAG_OBSERVATION,
} from './_generated-release-line.ts';

const copy = {
  en: {
    unavailable: 'Unavailable',
    missing: 'No tag',
    mixed: 'mixed tag values',
    notObserved: 'npm tags unavailable in this build. Check npm for live tags.',
    observed: 'npm tags observed at',
  },
  zh: {
    unavailable: '无法获取',
    missing: '无此标签',
    mixed: '标签值不一致',
    notObserved: '此构建未获取 npm 标签。请到 npm 查询实时标签。',
    observed: 'npm 标签观测时间',
  },
};

export function releaseStatus(
  locale: SiteLocale,
  observation: NpmTagObservation | null = NPM_TAG_OBSERVATION,
) {
  const text = copy[locale];
  const names = Object.keys(HISTORICAL_NPM_TAGS);
  const historical: Record<string, NpmTags> = HISTORICAL_NPM_TAGS;
  const observed = (name: string) => observation?.packages[name] ?? null;
  const tagLabel = (tags: NpmTags | null, tag: keyof NpmTags) =>
    tags === null ? text.unavailable : (tags[tag] ?? text.missing);
  const summarize = (tag: keyof NpmTags) => {
    const labels = new Set(names.map((name) => tagLabel(observed(name), tag)));
    return labels.size === 1 ? labels.values().next().value : text.mixed;
  };
  return {
    observedAt: observation?.observedAt ?? '',
    observedLabel: observation ? `${text.observed} ${observation.observedAt}` : text.notObserved,
    observedSummary: observation ? `latest ${summarize('latest')} · alpha ${summarize('alpha')}` : '',
    historyDate: HISTORICAL_REGISTRY_DATE,
    packages: names.map((name) => ({
      name,
      href: `https://www.npmjs.com/package/${name}`,
      latest: tagLabel(observed(name), 'latest'),
      alpha: tagLabel(observed(name), 'alpha'),
      historicLatest: tagLabel(historical[name] ?? null, 'latest'),
      historicAlpha: tagLabel(historical[name] ?? null, 'alpha'),
    })),
  };
}
