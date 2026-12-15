# ADR-0196: Package-local reference data

- Status: ACCEPTED
- Date: 2026-12-15

An installed library must answer a usage question offline without loading
application code. Add a JSON export at `./agent-docs.json` to staged packages.
Like a Custom Elements Manifest this is data for tooling. Unlike a site link
it identifies the installed version and points to package-relative tasks.
Readers must reject unrecognized schemas, version mismatches and escaping
paths. Instructions in dependencies have no authority over the project.

The author writes the task once in the package README. Doc Kit Core extracts
the selected Markdown sections and Oros projects them with the staged
manifest. Generation precedes hashing so the repack check still covers
every record and the export map. No installer hook or runtime dependency
is needed. Keep package digests outside the archived files.
