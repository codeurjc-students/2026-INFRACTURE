# Repository Guidelines

## Scope and simplicity

Use the approved issue or selected slice as scope. The student chooses manual, paired or delegated work; guidance requests call for explanation, and delegation requires an explicit request.

Implement the smallest complete change within the existing structure. Reuse repository code, platform behavior and installed dependencies. Add an abstraction, option, special case or dependency only when a current requirement or concrete failure needs it. Preserve security, validation, accessibility and data integrity. State unresolved tradeoffs without turning every hypothetical risk into implementation work.

Finish when the agreed behavior and required evidence are complete. Keep plans and handoff in the conversation unless a document is requested or required. Retain necessary verification evidence; use temporary files for scratch work. Improve unrelated code only in separately agreed work.

## Conventions

Follow the existing feature packages (`api`, `application`, `domain`, `persistence`) and the controller → service → repository flow. The [code map](docs/CODE_MAP.md) says what each class does and who uses it.

- Use constructor injection and descriptive English names; keep code and comments in English. Spotless, ESLint and TypeScript check the format.
- Name API representations `*DTO`, repositories `*Repository`, services `*Service` and Java tests `*Tests` with observable behavior names. Tests mirror the production packages.
- Keep HTTP contracts under `/api/v1`.
- Add migrations to `backend/src/main/resources/db/migration` as `V<number>__snake_case_description.sql`. Do not edit one that is already in `main`: existing installations would refuse to start.
- Comment only what the code cannot say: a reason, a trap or a constraint, in one line when possible. Explain the reason itself instead of citing an ADR or an issue number; those belong in documents, commits and PRs. Older comments that cite them are not a pattern to copy.

## Commands and tests

Use runtime pins in `.java-version` and `.nvmrc`. The [development guide](docs/development-guide.md#ejecución-de-pruebas) has every test command.

- Infrastructure, from root: `docker compose up -d --wait`; stop with `docker compose down`, which preserves data.
- Backend, from `backend/`: `./mvnw verify`; `./mvnw spring-boot:run`.
- Frontend, from `frontend/`: `npm run lint`, `npm run typecheck`, `npm run test:coverage`, `npm run build`.
- OpenAPI, from `backend/`: `./mvnw verify -Popenapi`. Ask before running it: it starts the backend on the development database and applies pending migrations there, even from a worktree. Port 8080 must be free, or it exports the contract of whatever is already running.

Run focused checks during development and the applicable full suites once, on the final code. Run heavy suites one at a time, because they share ports and overload the machine. Before a push, every suite that CI runs must have passed on that final code. Isolated test harnesses own their disposable resources.

Add tests for missing behavior; reuse existing evidence. Preserve the independent backend/frontend 70% line-coverage gates. For functional completion, consult the academic categories in [infracture-tdd](.agents/skills/infracture-tdd/SKILL.md); reading those requirements does not start a TDD workflow. Run `git diff --check`.

## Agent workflows and context

What a request starts:

- **Functional issue, or a change to migrations, API contracts, permissions, concurrency, deletion or execution:** it is an explicit request for `infracture-implement`, including the independent read-only reviews it defines.
- **Any phase issue, including documentation and delivery ones:** before implementing it, grill it with the student using `grilling` and `domain-modeling`: close its open decisions, what to add and what to remove, then update the issue with their approval. `infracture-implement` already begins with this grill.
- **Questions, exploration, other documentation, small fixes and manual or paired work:** no workflow.

Other engineering workflows run only when explicitly requested. A delegated agent performs only its brief and never starts these workflows. Setup configures context; it does not authorize planning or implementation.

Treat what another agent reports as a claim and check it against the code before acting on it. Its objection alone does not stop approved work.

Use the local variants for requested workflows:

- [infracture-next-issue](.agents/skills/infracture-next-issue/SKILL.md): read-only selection of the next unblocked issue or parallelizable batch.
- [infracture-implement](.agents/skills/infracture-implement/SKILL.md): grill, design, implementation, reviews and unstaged handoff.
- [infracture-tdd](.agents/skills/infracture-tdd/SKILL.md): test-first development and academic evidence.
- [infracture-code-review](.agents/skills/infracture-code-review/SKILL.md): review of the requested changes against repository rules and acceptance.
- [verify-infracture](.agents/skills/verify-infracture/SKILL.md): real application verification with the isolated harness and feature map; maintain the paths affected by changed behavior.

Git ignores the skills, `.claude/` and the phase guides, so a new worktree does not have them. Claude Code copies what [.worktreeinclude](.worktreeinclude) lists; in any other worktree, read them from the main checkout, the first entry of `git worktree list`.

Read only what the task touches:

- Tracker operations: [issue tracker conventions](docs/agents/issue-tracker.md). Issue classification: [label mappings](docs/agents/triage-labels.md). Use GitHub Issues in `codeurjc-students/2026-INFRACTURE`.
- Domain decisions, phase requirements, or sources that disagree: [domain context](docs/agents/domain.md).
- Execution behavior: [execution architecture](docs/EXECUTION_ARCHITECTURE.md).
- Visible UI: [visual style](DESIGN.md).

## Communication and delivery

Reply in Spanish when the student uses Spanish. Use plain words, short sentences and consistent terms. Explain the purpose, behavior and evidence so the student can review the work and continue manually.

Use GitHub Flow with short English kebab-case branch names and Conventional Commit summaries. Integrate through PRs; never commit directly to `main`. Commits and PRs carry only the student's authorship: no `Co-Authored-By` trailer and no generated-by footer, because AI use is recorded in [docs/AI_USAGE.md](docs/AI_USAGE.md). For an authorized PR, complete [.github/pull_request_template.md](.github/pull_request_template.md) with actual checks, limits and screenshots for visible UI changes.

Write PR descriptions, commit messages, technical issues, ADRs, code comments and technical documentation in a neutral technical voice (or project first person); never refer to "the student" / "el alumno" in the third person. Reserve explicit author/AI separation for [docs/AI_USAGE.md](docs/AI_USAGE.md) and academic authorship or workflow sections.

Apply the [changelog/release policy](docs/tracking.md#changelog-y-notas-de-versión) and [AI recording criteria](docs/AI_USAGE.md#criterio-de-registro) when the contribution qualifies. Evaluation may result in no entry. Before writing a changelog entry, read the [changelog conventions](docs/agents/changelog.md). Local agent configuration, routine Git operations and conversations without a development contribution belong in neither record.

Leave changes unstaged, preserving the existing index. Obtain the student's explicit approval before staging, committing, pushing, opening a pull request, publishing a release or closing an issue.
