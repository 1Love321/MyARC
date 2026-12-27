/**
 * Every permission the app checks (P0-08). Each module declares its own with
 * definePermissions; describe each key in messages/en-US.json under permissions.<key>.
 * Roles and grants are club data in the database, never checks on a role's name.
 */
export function definePermissions<const M extends string, const N extends string>(module: M, names: readonly N[]) {
  return names.map((name) => `${module}.${name}` as `${M}.${N}`);
}

export const permissionCatalog = [
  ...definePermissions("admin", ["access", "settings", "roles", "positions"]),
  ...definePermissions("membership", ["view", "manage"]),
  ...definePermissions("finance", ["view", "post"]),
  ...definePermissions("directory", ["view"]),
] as const;

export type Permission = (typeof permissionCatalog)[number];

const known = new Set<string>(permissionCatalog);

export function isPermission(key: string): key is Permission {
  return known.has(key);
}
