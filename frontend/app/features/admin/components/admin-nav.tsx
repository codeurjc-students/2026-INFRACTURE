import { NavLink } from "react-router";

const tabLinkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-lg px-3 py-1.5 type-small font-medium no-underline motion-safe:transition-colors ${
    isActive
      ? "bg-accent text-foreground"
      : "text-muted-foreground pointer-fine:hover:text-foreground"
  }`;

export default function AdminNav() {
  return (
    <nav
      aria-label="Administration sections"
      className="flex flex-wrap items-center gap-1 border-b pb-3"
    >
      <NavLink to="/admin/accounts" className={tabLinkClass}>
        Accounts
      </NavLink>
      <NavLink to="/admin/projects" className={tabLinkClass}>
        Projects
      </NavLink>
      <NavLink to="/admin/catalogue" className={tabLinkClass}>
        Catalogue
      </NavLink>
    </nav>
  );
}
