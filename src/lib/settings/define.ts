import type { z } from "zod";

/** A value failed a setting's schema. The message names the key, never the value. */
export class SettingValueError extends Error {
  override name = "SettingValueError";
}

/** The key is not in the setting registry. */
export class UnknownSettingError extends Error {
  override name = "UnknownSettingError";
}

export type SettingDefinition<T> = {
  schema: z.ZodType<T>;
  default: T;
  /** Secret settings are encrypted with the master key before they are stored. */
  secret: boolean;
};

/** Declares one setting; throws if its default doesn't pass its own schema. */
export function defineSetting<T>(definition: SettingDefinition<T>): SettingDefinition<T> {
  if (!definition.schema.safeParse(definition.default).success) {
    throw new SettingValueError("A setting's default must pass its own schema.");
  }
  return definition;
}
