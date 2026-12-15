# ADR-0176: Registry of the Alpha16–18 dated plan amendments

- Status: ACCEPTED
- Date: 2026-11-14
- Owner authorization: 2026-11-14 session ruling — all recommendations accepted, with
  four binding constraints (no alias in the production path, single source of truth,
  no JSR or second runtime requirement (ADR-0161), full compliance with `docs/architecture/design-principles.md` P1–P8).
  This ADR is the first written carrier of that ruling.
- Related: ADR-0173, ADR-0174, ADR-0175, ADR-0137, ADR-0177

## Decision

On 2026-11-13, PR #1783 (`b194bb105`) set the M10-final and M11 start
conditions and recorded five obligations in §13. On 2026-11-14, PR #1787
(`089ace0a8`) superseded the §13.3 exception definition and its three rows.
The three obligations retained under §14 remained mandatory. Neither decision
waived qualification or authorized publication.

ADR-0177 governs internal artifact resolution. The current
[qualification rules](../architecture/compiler-and-element-runtime.md#qualification)
govern compiler and runtime acceptance.
