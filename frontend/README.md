# Infracture frontend

React single-page application for the Infracture platform. It uses React Router
in SPA mode (`ssr: false`): there is no server-side rendering and no Node.js
server in production. The backend serves the compiled files.

## Local development

Use the Node.js version in the repository root `.nvmrc`. Start PostgreSQL, the
image storage and the backend first, as described in the
[development guide](../docs/development-guide.md#requisitos-y-arranque-local).

```bash
cd frontend
npm ci
npm run dev
```

The application is available at `http://localhost:5173` and forwards `/api` to
the backend at `http://localhost:8080`.

## Checks

```bash
npm run lint
npm run typecheck
npm run test:coverage
npm run build
```

The suites that use the real backend, a browser or Docker are described in
[Ejecución de pruebas](../docs/development-guide.md#ejecución-de-pruebas).

## Where to look

- [Code map](../docs/CODE_MAP.md#frontend): what each route and feature does.
- [Visual style](../DESIGN.md): colors, typography, states and accessibility.
- [ADR 0020](../docs/adr/0020-react-router-en-modo-spa.md): why the
  application is a SPA.
