import { eq } from 'drizzle-orm';
import type { DbOrTx } from '../types';
import { appSettings } from '../db/schema';

/**
 * Per-person rollout switch for the new simple supervisor screens.
 * The switch is temporary (it goes away once everyone has the new design), so the list of
 * people who have it on lives in app_settings instead of a new users column. That also means
 * no database migration is needed and the deploy order does not matter.
 */
export const NEW_UI_USERS_KEY = 'new_ui_user_ids';

function parseIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.length > 0) : [];
  } catch {
    return [];
  }
}

export async function getNewUiUserIds(db: DbOrTx): Promise<Set<string>> {
  const rows = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, NEW_UI_USERS_KEY))
    .limit(1);
  return new Set(parseIds(rows[0]?.value));
}

/** Turns the new design on or off for one person. Run inside the transaction that writes the audit row. */
export async function setNewUiForUser(
  db: DbOrTx,
  userId: string,
  on: boolean,
  actorId: string,
  now: number = Date.now()
): Promise<void> {
  const rows = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, NEW_UI_USERS_KEY))
    .for('update')
    .limit(1);
  const ids = new Set(parseIds(rows[0]?.value));
  if (on) ids.add(userId);
  else ids.delete(userId);
  const value = JSON.stringify([...ids].sort());
  await db
    .insert(appSettings)
    .values({ key: NEW_UI_USERS_KEY, value, updatedAt: now, updatedBy: actorId })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now, updatedBy: actorId } });
}
