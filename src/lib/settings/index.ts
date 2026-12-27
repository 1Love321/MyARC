import { and, eq, sql } from "drizzle-orm";
import { setting, withClub, type ClubTransaction } from "../../db/index.ts";
import { recordAudit } from "../audit/index.ts";
import { decryptSecret, encryptSecret } from "../secrets/index.ts";
import { SettingValueError, UnknownSettingError, type SettingDefinition } from "./define.ts";
import { settingRegistry } from "./registry.ts";

/**
 * The settings store (P0-04, ADR 0003). Club settings live in the setting table; a club
 * without a row gets the registry default. Secret settings are encrypted at rest.
 * Server code only.
 */

export { defineSetting, SettingValueError, UnknownSettingError, type SettingDefinition } from "./define.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each entry has its own value type
type Registry = Record<string, SettingDefinition<any>>;
type ValueOf<R extends Registry, K extends keyof R> = R[K] extends SettingDefinition<infer T> ? T : never;

/** Builds getSetting and setSetting for a registry. The app's are exported below. */
export function createSettings<R extends Registry>(registry: R) {
  function definitionOf(key: string): SettingDefinition<unknown> {
    if (!Object.hasOwn(registry, key)) throw new UnknownSettingError(`There is no setting named ${key}.`);
    return registry[key] as SettingDefinition<unknown>;
  }

  function validate(key: string, definition: SettingDefinition<unknown>, value: unknown): unknown {
    const result = definition.schema.safeParse(value);
    if (!result.success) throw new SettingValueError(`The value for setting ${key} is not valid.`);
    return result.data;
  }

  function parseSecret(key: string, sealed: unknown): unknown {
    const plain = decryptSecret(sealed as string);
    try {
      return JSON.parse(plain);
    } catch {
      // JSON.parse's message quotes its input, which here is the secret.
      throw new SettingValueError(`The stored value for setting ${key} is not valid.`);
    }
  }

  /** The club's value for key, or the setting's default, inside the caller's withClub transaction. */
  async function readSetting<K extends keyof R & string>(tx: ClubTransaction, clubId: string, key: K): Promise<ValueOf<R, K>> {
    const definition = definitionOf(key);
    const [row] = await tx
      .select({ value: setting.value, isSecret: setting.isSecret })
      .from(setting)
      .where(and(eq(setting.clubId, clubId), eq(setting.key, key)));
    if (!row) return definition.default as ValueOf<R, K>;
    const stored: unknown = row.isSecret ? parseSecret(key, row.value) : row.value;
    return validate(key, definition, stored) as ValueOf<R, K>;
  }

  /** The club's value for key, or the setting's default when the club has none. */
  function getSetting<K extends keyof R & string>(clubId: string, key: K): Promise<ValueOf<R, K>> {
    return withClub(clubId, (tx) => readSetting(tx, clubId, key));
  }

  /**
   * Validates value and stores it as the club's value for key, replacing any earlier one, and
   * records the change in the audit log, inside the caller's withClub transaction. A secret
   * setting's audit entry carries no values.
   */
  async function writeSetting<K extends keyof R & string>(
    tx: ClubTransaction,
    clubId: string,
    key: K,
    value: ValueOf<R, K>,
    actor = "system",
  ): Promise<void> {
    const definition = definitionOf(key);
    const valid = validate(key, definition, value);
    const stored = definition.secret ? encryptSecret(JSON.stringify(valid)) : valid;
    // Serializes writers of one club's key, including the first write, when there is no row to lock yet.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('myarc:setting'), hashtext(${clubId + ":" + key}))`);
    const [earlier] = await tx
      .select({ value: setting.value, isSecret: setting.isSecret })
      .from(setting)
      .where(and(eq(setting.clubId, clubId), eq(setting.key, key)));
    await tx
      .insert(setting)
      .values({ clubId, key, value: stored, isSecret: definition.secret })
      .onConflictDoUpdate({
        target: [setting.clubId, setting.key],
        set: { value: stored, isSecret: definition.secret, updatedAt: sql`now()` },
      });
    const hideValues = definition.secret || earlier?.isSecret === true;
    await recordAudit(tx, {
      actor,
      action: "setting.update",
      targetType: "setting",
      targetId: key,
      before: hideValues || !earlier ? null : { value: earlier.value },
      after: hideValues ? null : { value: valid },
    });
  }

  /** writeSetting in a transaction of its own. */
  function setSetting<K extends keyof R & string>(
    clubId: string,
    key: K,
    value: ValueOf<R, K>,
    options: { actor?: string } = {},
  ): Promise<void> {
    return withClub(clubId, (tx) => writeSetting(tx, clubId, key, value, options.actor));
  }

  return { getSetting, setSetting, readSetting, writeSetting };
}

export type SettingKey = keyof typeof settingRegistry;

export const { getSetting, setSetting, readSetting, writeSetting } = createSettings(settingRegistry);
