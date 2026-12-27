/**
 * Every permission the app checks (P0-08), built from the modules that declare them in
 * src/lib/modules/registry.ts. Describe each key in messages/en-US.json under permissions.<key>.
 * Roles and grants are club data in the database, never checks on a role's name.
 */
import { builtinModules, moduleOfPermission } from "../modules/registry.ts";

export { definePermissions } from "../modules/define.ts";

export type Permission = (typeof builtinModules)[number]["permissions"][number];

export const permissionCatalog: readonly Permission[] = builtinModules.flatMap((module): readonly Permission[] => module.permissions);

/** True for a permission a module declares, including modules added with registerModule. */
export function isPermission(key: string): key is Permission {
  return moduleOfPermission(key) !== undefined;
}
