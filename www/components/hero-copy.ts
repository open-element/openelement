/**
 * Bilingual copy and small pure helpers for the hero scaffolder island.
 * Keeping the strings and command formatting out of the TSX leaves
 * `oe-hero-island.tsx` as a compact showcase of the compiled `oe element` API.
 */
export const heroCopy = {
  en: {
    title: 'Interactive project scaffolder',
    showcase: 'Full-stack',
    http: 'HTTP API',
    oros: 'Oros Docs',
    templateGroup: 'Template',
    packageManager: 'Package manager',
    project: 'Project name',
    error: '1–40 of a–z, 0–9, . _ -; start alphanumeric.',
    copy: 'Copy',
    copied: 'Copied',
  },
  zh: {
    title: '交互式项目生成器',
    showcase: '全栈应用',
    http: 'HTTP API',
    oros: 'Oros 文档',
    templateGroup: '模板',
    packageManager: '包管理器',
    project: '项目名称',
    error: '1–40 位小写字母、数字、._-，字母数字开头。',
    copy: '复制',
    copied: '已复制',
  },
} as const;

/** The exact CLI command for the selected template, package manager and name. */
export function commandFor(template: string, pm: string, project: string): string {
  const spec = pm === 'npm' && template !== 'showcase' ? '@openelement@latest' : '@openelement';
  const suffix =
    template === 'showcase' ? '' : `${pm === 'npm' ? ' -- ' : ' '}--template ${template}`;
  return `${pm} create ${spec} ${project}${suffix}`;
}

/** Copy the command and flip the copied signal only after the browser confirms the write. */
export function flashCopy(text: string, copied: { value: boolean }): void {
  navigator.clipboard?.writeText(text).then(
    () => {
      copied.value = true;
      setTimeout(() => (copied.value = false), 1600);
    },
    () => {
      copied.value = false;
    },
  );
}
