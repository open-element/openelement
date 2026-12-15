# Developing OpenElement

People and coding agents follow the same rules. Start with the
[design principles P1–P8](./docs/architecture/design-principles.md)
([设计原则](./docs/architecture/design-principles.zh.md)).
Use the [five design questions](./docs/architecture/design-principles.md#five-design-questions)
to identify what a change means for the people using the resulting application.

## Plan the change

- Describe the behavior a consumer should observe. Apply the four questions
  in P7 and explain any tradeoff against a principle in the commit or an
  [architecture decision](./CONTRIBUTING.md#when-an-adr-is-required).
- For a change across systems, identify the owner of each shared fact,
  update the [seam registry](./docs/architecture/seams.md) and test the
  result through the consumer's interface.
- Before parallel work, map shared files, generated dependencies and
  invariants that must hold across the changes. Plan one consolidation PR
  by default and verify the combined result locally before pushing.

## Verify and review

- Follow the [development workflow](./CONTRIBUTING.md#development).
  Use the [canonical task entry](./docs/agent-contract.md#the-canonical-task-entry)
  and [developer commands](./docs/agent-contract.md#developer-commands).
  Change inputs and regenerate [derived files](./docs/agent-contract.md#generated-files--never-hand-edit).
- Before pushing, run formatting, checks, generation, content-date validation
  and the Element and Router tests. Consult the
  [change-specific checklist](./docs/agent-contract.md#ritual-checklist-learned-the-hard-way)
  for additional checks.
- Report what you ran, what failed and what remains unverified. Distinguish
  [local verification from hosted qualification](./docs/agent-contract.md#local-verification-and-hosted-qualification).
  Follow the [review and merge rules](./docs/agent-contract.md#branch-and-pr-conventions)
  and [contribution guidelines](./CONTRIBUTING.md).
