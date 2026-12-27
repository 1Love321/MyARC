import type { LucideIcon } from "lucide-react";

/** A module is not in the registry, can't be switched off, or is declared wrongly. */
export class ModuleError extends Error {
  override name = "ModuleError";
}

export type ModuleMenuItem = {
  href: string;
  /** A key under nav in messages/en-US.json: "admin" for nav.admin. */
  label: string;
  icon?: LucideIcon;
  /** The menu group, also a key under nav: "officers". */
  group?: string;
  /** Shown only to people with this permission; without one, shown to everyone. */
  permission?: string;
};

export type ModuleDefinition<K extends string = string, P extends string = string> = {
  key: K;
  /** Core modules are always on. */
  core?: boolean;
  /** Whether the module is on in a club that hasn't switched it. Defaults to true. */
  defaultOn?: boolean;
  menu?: readonly ModuleMenuItem[];
  /** Permission keys, each starting with the module's key: "finance.post". */
  permissions: readonly P[];
  /** Notification type keys, each starting with the module's key: "finance.paymentReceived". */
  notifications?: readonly string[];
};

/** Builds a module's permission keys: definePermissions("finance", ["view"]) gives ["finance.view"]. */
export function definePermissions<const M extends string, const N extends string>(module: M, names: readonly N[]) {
  return names.map((name) => `${module}.${name}` as `${M}.${N}`);
}

/** Declares one module; throws if a permission or notification type doesn't start with its key. */
export function defineModule<const K extends string, const P extends string>(definition: ModuleDefinition<K, P>) {
  const keys = [...definition.permissions, ...(definition.notifications ?? [])];
  const stray = keys.filter((key) => !key.startsWith(`${definition.key}.`));
  if (stray.length > 0) throw new ModuleError(`Module ${definition.key} declares keys outside it: ${stray.join(", ")}`);
  return definition;
}
