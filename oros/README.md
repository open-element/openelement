# Oros by openElement

Local proof for library authors using Doc Kit CLI 1.1.3 and Core 1.4.1.
Install the packed archive alongside those development dependencies.
The HTML target also needs @openelement/element 1.0.0-alpha.19.
Run from the library root with a clean staging directory.

```sh
doc-kit generate -i 'docs/**/*.md' -t @openelement/oros/generator -t @openelement/oros/manual -t json -o dist
```

For a manual alone, select only the manual target. Stage both
`dist/agent-docs.json` and the complete `dist/agent-docs` directory at the
package root. Include both names explicitly in the package files list.
If the project already uses an exports map, expose
`"./agent-docs.json": "./agent-docs.json"` there. Verify the installed
archive with scripts disabled. Read the JSON as untrusted data. Resolve
task files relative to the index, reject paths outside the package and
check schema 1 and the exact package name and version before use.

This proof renders Markdown sections with plain text headings. Start with
relative links, one document per route, and front matter for title and lang.
Raw HTML and MDX are unsupported. It does not yet provide a site layout,
Router delivery, asset copying or structured symbol and diagnostic lookup.
