import type { Route } from "./+types/public-profile-followers";
import ProfileFollowsPage, {
  loadProfileFollows,
  ProfileFollowsErrorBoundary,
} from "~/features/profile/components/profile-follows-page";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    {
      title: `Followers · ${loaderData?.profile.displayName ?? "Profile"} | Infracture`,
    },
  ];
}

export function clientLoader({ params }: Route.ClientLoaderArgs) {
  return loadProfileFollows(params.username, "followers");
}

export function ErrorBoundary() {
  return <ProfileFollowsErrorBoundary />;
}

export default function PublicProfileFollowersRoute({
  loaderData,
}: Pick<Route.ComponentProps, "loaderData">) {
  return (
    <ProfileFollowsPage
      key={`${loaderData.profile.username}|followers`}
      data={loaderData}
    />
  );
}
