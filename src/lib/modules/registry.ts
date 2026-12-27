import { defineModule, definePermissions, ModuleError, type ModuleDefinition } from "./define.ts";

/**
 * Every module (P0-05): a feature area a club can switch on or off. Add a module here with
 * its menu items, permissions and notification types; describe each permission in
 * messages/en-US.json under permissions.<key>.
 */
export const builtinModules = [
  defineModule({ key: "admin", core: true, permissions: definePermissions("admin", ["access", "settings", "roles", "positions"]) }),
  defineModule({ key: "membership", permissions: definePermissions("membership", ["view", "manage"]) }),
  defineModule({ key: "finance", permissions: definePermissions("finance", ["view", "post"]) }),
  defineModule({ key: "directory", permissions: definePermissions("directory", ["view"]) }),
] as const;

const added = new Map<string, ModuleDefinition>();

/** Adds a module at run time, for tests and plug-ins; returns a function that removes it. */
export function registerModule(definition: ModuleDefinition): () => void {
  if (moduleByKey(definition.key)) throw new ModuleError(`Module ${definition.key} is already registered`);
  defineModule(definition);
  added.set(definition.key, definition);
  return () => added.delete(definition.key);
}

/** The built-in modules, then any registered ones. */
export function listModules(): readonly ModuleDefinition[] {
  return [...builtinModules, ...added.values()];
}

export function moduleByKey(key: string): ModuleDefinition | undefined {
  return listModules().find((definition) => definition.key === key);
}

/** The module that declares this permission, or undefined. */
export function moduleOfPermission(permission: string): ModuleDefinition | undefined {
  return listModules().find((definition) => definition.permissions.includes(permission));
}

/** The module that declares this notification type, or undefined. */
export function moduleOfNotification(type: string): ModuleDefinition | undefined {
  return listModules().find((definition) => definition.notifications?.includes(type));
}
