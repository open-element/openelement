/** Qualify the native notes app with the installed release tarballs. */
import { type PackedAppLegSpec, qualifyPackedAppLeg } from './consumer-packaged-shared.ts';

const NATIVE_LEG: PackedAppLegSpec = {
  renderer: 'native',
  probes: [
    {
      path: '/',
      status: 200,
      markers: [
        '<index-page',
        'shadowrootmode="open"',
        'id="home-marker"',
        'app-flow-native home',
        'build-count=2',
      ],
    },
    {
      path: '/notes',
      status: 200,
      markers: ['app-flow-native notes', 'note-count=2', 'Seed note one', 'Seed note two'],
    },
    {
      path: '/notes/seed-1',
      status: 200,
      markers: [
        '<title>app-flow-native fixture — Seed note one</title>',
        '<link rel="canonical" href="https://fixture.example.test/notes/seed-1">',
        '<link rel="alternate" href="https://fixture.example.test/notes/seed-1" hreflang="en">',
      ],
    },
    // #922 channel: a loader notFound() answers 404 with the author's message
    // on the framework status page — no canonical.
    {
      path: '/notes/does-not-exist',
      status: 404,
      markers: ['note not found'],
      absentMarkers: ['rel="canonical"'],
    },
    // #923 channel: unmatched paths render the custom styled 404 route.
    {
      path: '/definitely-not-a-route',
      status: 404,
      markers: ['app-flow-native styled not found'],
      absentMarkers: ['rel="canonical"'],
    },
  ],
  locationPattern: /^\/notes\/note-\d+\?created=1$/,
  devEdits: {
    componentFile: 'app/components/page-notes-index.tsx',
    componentFrom: '<h1>app-flow-native notes</h1>',
    componentTo: '<h1>app-flow-native notes (dev edit)</h1>',
    routeFile: 'app/routes/notes/index.tsx',
    routeFrom: 'note-count=',
    routeTo: 'note-total=',
    probePath: '/notes',
  },
};

await qualifyPackedAppLeg(NATIVE_LEG);
