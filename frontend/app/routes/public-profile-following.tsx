import type { Route } from "./+types/public-profile-following";
import ProfileFollowsPage, {
  loadProfileFollows,
  ProfileFollowsErrorBoundary,
} from "~/features/profile/components/profile-follows-page";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    {
      title: `Following · ${loaderData?.profile.displayName ?? "Profile"} | Infracture`,
    },
  ];
}

export function clientLoader({ params }: Route.ClientLoaderArgs) {
  return loadProfileFollows(params.username, "following");
}

export function ErrorBoundary() {
  return <ProfileFollowsErrorBoundary />;
}

export default function PublicProfileFollowingRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  return (
    <ProfileFollowsPage
      key={`${loaderData.profile.username}|following`}
      data={loaderData}
    />
  );
}
