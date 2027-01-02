/**
 * wc-fixture — third-party Web Components interop shadow island.
 *
 * The server template owns the foreign host markup, their authored attributes
 * and light children. On connection, the island registers the third-party
 * libraries in the browser and wires their composed events into the signal
 * counter. The event count survives a disconnect/reconnect through the host's
 * dataset, while listeners are scoped to the connection via AbortController.
 */
import { onConnect, signal } from '@openelement/element';
import './wc-fixture.css';

export default function ThirdPartyWcFixture() {
  const eventCount = signal(0);

  onConnect((env) => {
    const host = env.host;
    const saved = Number(host.dataset.eventCount ?? '0');
    if (Number.isFinite(saved) && saved > 0) eventCount.value = saved;

    const controller = new AbortController();
    const connection = controller.signal;

    const activate = (): void => {
      if (connection.aborted) return;
      const root = host.shadowRoot;
      if (!root) return;

      void import('../client/wc-client.ts');
      void import('../client/wc-late-hosts.ts').then((module) => {
        if (!connection.aborted) module.installLateLightHosts(root, connection);
      });

      const bump = (source: string): void => {
        eventCount.value += 1;
        host.dataset.eventCount = String(eventCount.value);
        const holder = globalThis as unknown as { __thirdPartyWcEventLog?: string[] };
        (holder.__thirdPartyWcEventLog ??= []).push(source);
      };

      const on = (selector: string, event: string, source: string): void => {
        root.querySelector(selector)?.addEventListener(event, () => bump(source), {
          signal: connection,
        });
      };

      on('wc-lit-counter', 'lit-count', 'lit-count');
      on('sl-button', 'click', 'sl-button');
      on('sl-switch', 'sl-change', 'sl-switch');
      on('md-filled-button', 'click', 'md-button');
      on('md-switch', 'change', 'md-switch');
      on('wc-fast-counter', 'fast-count', 'fast-count');
      on('ion-button', 'click', 'ionic-button');
      on('wc-native-badge', 'click', 'native-badge');
    };

    const timer = setTimeout(activate, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

  return (
    <template shadowrootmode="open">
      <div class="fixture-root">
        <p id="event-count">events: {eventCount.value}</p>
        <section id="lit-section">
          <h2>Lit</h2>
          <wc-lit-counter id="lit-counter" label="Lit counter">
            <span slot="label">Lit slot label</span>
          </wc-lit-counter>
        </section>
        <section id="shoelace-section">
          <h2>Shoelace</h2>
          <div class="row">
            <sl-button id="sl-button" variant="primary">
              Shoelace Button
            </sl-button>
            <sl-switch id="sl-switch">Shoelace Switch</sl-switch>
          </div>
          <sl-dialog id="sl-dialog" label="Shoelace Dialog">
            Dialog content
          </sl-dialog>
        </section>
        <section id="material-section">
          <h2>Material Web</h2>
          <div class="row">
            <md-filled-button id="md-button">Material Button</md-filled-button>
            <md-outlined-text-field id="md-field" label="Material Field" value="interop">
              <span slot="leading-icon">Search</span>
            </md-outlined-text-field>
            <md-switch id="md-switch" icons>
              <span slot="on-icon">On</span>
            </md-switch>
          </div>
        </section>
        <section id="interop-section">
          <h2>Bidirectional</h2>
          <wc-lit-host></wc-lit-host>
          <wc-lit-projection>
            <span slot="label">Lit nested label</span>
          </wc-lit-projection>
        </section>
        <section id="fast-section">
          <h2>FAST</h2>
          <wc-fast-counter id="fast-counter">
            <span slot="label">FAST slot label</span>
          </wc-fast-counter>
        </section>
        <section id="stencil-section">
          <h2>Stencil compiled output (Ionic)</h2>
          <ion-button id="ionic-button">Ionic Stencil Button</ion-button>
        </section>
        <section id="native-section">
          <h2>Bare native</h2>
          <wc-native-badge id="native-badge">Native badge light child</wc-native-badge>
        </section>
        {/*
          Third-party hosts that create an openElement child in their own open
          shadow root (or light DOM) once their browser registration runs.
          The island seeds on the page register those children explicitly.
        */}
        <section id="hosted-island-section">
          <h2>Third-party hosts carrying OpenElement children</h2>
          <div class="row">
            <wc-fast-host id="fast-host"></wc-fast-host>
            <wc-native-late-host id="native-host"></wc-native-late-host>
            <wc-nested-outer id="nested-host"></wc-nested-outer>
            <wc-stencil-host id="stencil-host"></wc-stencil-host>
          </div>
        </section>
      </div>
    </template>
  );
}
