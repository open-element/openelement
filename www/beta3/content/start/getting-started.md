---
title: 'Getting started'
---

## Requirements

Use Node.js 22.12 or newer. The Beta 3 candidate is distributed as local tarballs until a release is authorized.

## Create a project

Install the matching Element, Router and Create candidate packages from the same build. Run the Create CLI with a project name, then start the generated application. For a published release, use the version shown in its release notes.

## Explore the project

Pages live in `app/routes`. A default exported function returns JSX. Export `head` to set the document title and `loader` to supply data. The starter includes a native HTTP endpoint under `app/routes/api`.

[Continue to the tutorial](/start/tutorial).
