import { Link } from "react-router";

const numberFormat = new Intl.NumberFormat("en-GB");

function StatContent({
  count,
  label,
}: Readonly<{ count: number; label: string }>) {
  return (
    <>
      <strong className="font-semibold text-foreground tabular-nums">
        {numberFormat.format(count)}
      </strong>{" "}
      <span>{label}</span>
    </>
  );
}

// Inline, borderless, un-underlined follower and following counts. When lists can be opened,
// the muted label brightens on hover and keeps a 44 px touch target on phones.
export default function FollowCounts({
  username,
  followersCount,
  followingCount,
  canOpenLists,
}: Readonly<{
  username: string;
  followersCount: number;
  followingCount: number;
  canOpenLists: boolean;
}>) {
  const basePath = `/users/${encodeURIComponent(username)}`;
  const followersLabel = followersCount === 1 ? "follower" : "followers";
  const linkClass =
    "inline-flex min-h-11 items-center gap-1 rounded-sm text-muted-foreground no-underline outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring motion-safe:transition-colors pointer-fine:hover:text-foreground sm:min-h-0 sm:py-0.5";
  const staticClass = "inline-flex items-center gap-1 text-muted-foreground";

  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 type-body">
      {canOpenLists ? (
        <>
          <Link to={`${basePath}/followers`} className={linkClass}>
            <StatContent count={followersCount} label={followersLabel} />
          </Link>
          <Link to={`${basePath}/following`} className={linkClass}>
            <StatContent count={followingCount} label="following" />
          </Link>
        </>
      ) : (
        <>
          <span className={staticClass}>
            <StatContent count={followersCount} label={followersLabel} />
          </span>
          <span className={staticClass}>
            <StatContent count={followingCount} label="following" />
          </span>
        </>
      )}
    </div>
  );
}
