import {
  type RouteConfig,
  index,
  layout,
  route,
} from "@react-router/dev/routes";

export default [
  route("login", "routes/login.tsx"),
  route("forgot-password", "routes/forgot-password.tsx"),
  route("register", "routes/register.tsx"),
  route("logout", "routes/logout.tsx"),
  layout("routes/public-layout.tsx", [
    index("routes/home.tsx"),
    route("discover", "routes/discover.tsx"),
    route("discover/:projectId", "routes/public-project.tsx"),
    route(
      "discover/:projectId/scenarios/:scenarioId",
      "routes/public-scenario.tsx",
    ),
    route("users/:username", "routes/public-profile.tsx"),
    route("users/:username/followers", "routes/public-profile-followers.tsx"),
    route("users/:username/following", "routes/public-profile-following.tsx"),
    route("*", "routes/not-found.tsx"),
  ]),
  layout("routes/private-layout.tsx", [
    route("account", "routes/account.tsx"),
    route("account/settings", "routes/account-settings.tsx"),
    route("account/verify-email", "routes/verify-email.tsx"),
    route("account/confirm-email-change", "routes/confirm-email-change.tsx"),
    route("admin/accounts", "routes/admin-accounts.tsx"),
    route("admin/projects", "routes/admin-projects.tsx"),
    route("admin/projects/:projectId", "routes/admin-project.tsx"),
    route(
      "admin/projects/:projectId/scenarios/:scenarioId",
      "routes/admin-scenario.tsx",
    ),
    route("admin/catalogue", "routes/admin-catalogue.tsx"),
    route("projects", "routes/projects.tsx"),
    route("projects/new", "routes/new-project.tsx"),
    route("projects/:projectId", "routes/project.tsx"),
    route("projects/:projectId/scenarios/new", "routes/new-scenario.tsx"),
    route("projects/:projectId/scenarios/:scenarioId", "routes/scenario.tsx"),
    route(
      "projects/:projectId/scenarios/:scenarioId/live",
      "routes/live-run.tsx",
    ),
    route(
      "projects/:projectId/scenarios/:scenarioId/executions",
      "routes/scenario-runs.tsx",
    ),
    route(
      "projects/:projectId/scenarios/:scenarioId/executions/:executionId",
      "routes/execution-detail.tsx",
    ),
  ]),
] satisfies RouteConfig;
