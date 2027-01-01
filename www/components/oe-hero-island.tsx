import { computed, signal } from '@openelement/element';
import { commandFor, flashCopy, heroCopy } from './hero-copy.ts';
export default function HeroIsland(props: { lang: string }) {
  const t = computed(() => heroCopy[props.lang === 'zh' ? 'zh' : 'en']);
  const tpl = signal('showcase');
  const pm = signal('npm');
  const name = signal('my-app');
  const copied = signal(false);
  const valid = computed(() => /^[a-z0-9][a-z0-9._-]{0,39}$/.test(name.value));
  const cmd = computed(() => (valid.value ? commandFor(tpl.value, pm.value, name.value) : '—'));
  const select = (key: 'template' | 'pm', event: Event) => {
    const value = (event.target as HTMLButtonElement).value;
    if (!value) return;
    if (key === 'template') tpl.value = value;
    else pm.value = value;
  };
  return (
    <template shadowrootmode='open'>
      <link rel='stylesheet' href='/assets/oe-hero-island.css' />
      <section class='island' aria-labelledby='hero-island-title'>
        <h2 id='hero-island-title'>{t.value.title}</h2>
        <div
          class='seg'
          role='group'
          aria-label={t.value.templateGroup}
          onClick={(event: Event) => select('template', event)}
        >
          <button type='button' value='showcase' aria-pressed={tpl.value === 'showcase'}>
            {t.value.showcase}
          </button>
          <button type='button' value='http' aria-pressed={tpl.value === 'http'}>
            {t.value.http}
          </button>
          <button type='button' value='oros' aria-pressed={tpl.value === 'oros'}>
            {t.value.oros}
          </button>
        </div>
        <div
          class='seg'
          role='group'
          aria-label={t.value.packageManager}
          onClick={(event: Event) => select('pm', event)}
        >
          <button type='button' value='npm' aria-pressed={pm.value === 'npm'}>
            npm
          </button>
          <button type='button' value='pnpm' aria-pressed={pm.value === 'pnpm'}>
            pnpm
          </button>
          <button type='button' value='bun' aria-pressed={pm.value === 'bun'}>
            bun
          </button>
        </div>
        <label for='hero-project'>{t.value.project}</label>
        <input
          id='hero-project'
          value={name.value}
          autocomplete='off'
          autocapitalize='none'
          spellcheck={false}
          aria-invalid={!valid.value}
          aria-describedby={valid.value ? undefined : 'hero-project-error'}
          onInput={(event: Event) => {
            name.value = (event.currentTarget as HTMLInputElement).value;
          }}
        />
        {valid.value ? null : (
          <p class='error' id='hero-project-error'>
            {t.value.error}
          </p>
        )}
        <div class='bar'>
          <output aria-live='polite' tabindex='0'>
            {cmd.value}
          </output>
          <button
            type='button'
            disabled={!valid.value}
            onClick={() => flashCopy(cmd.value, copied)}
          >
            {copied.value ? t.value.copied : t.value.copy}
          </button>
          <span class='sr-only' role='status' aria-live='polite'>
            {copied.value ? t.value.copied : ''}
          </span>
        </div>
      </section>
    </template>
  );
}
