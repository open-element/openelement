---
title: 'Routing'
---

## File routes

A file such as `app/routes/about.tsx` serves `/about`. Use `index.tsx` for a directory root, `[id].tsx` for a parameter and `[...path].tsx` for a catch-all. Static segments take precedence over parameters and catch-alls.

## Rendering

Routes default to static rendering. Export `render = 'dynamic'` when a GET must run on the server. A static parameter route exports `staticPaths()` returning an array of parameter objects. Actions require a request-time server.

## HTTP

Use `createRouteMiddleware` from `@openelement/router/http` with standard Request and Response values. The client and middleware entries provide navigation and composable request middleware.
