import { FLAG_SCOPE, LEGACY_MODULE_ID, MODULE_ID, UPDATE_GUARD } from "./constants.js";
import { t, tf } from "./text.js";

const MIGRATED_SETTINGS = ["enableMoraleCheck", "welcomePromptSeen", "moraleSettingInitialized"];

/**
 * Copy groups and settings from Rally's former identity (Mob Tokens) into this module, once per world.
 * The old data is left in place so a world can still go back to Mob Tokens.
 */
export async function migrateFromMobTokens()
{
    if (game.settings.get(MODULE_ID, "legacyMigrated")) return;

    // Both modules would track the same HP, so wait until the old one is turned off.
    if (game.modules?.get(LEGACY_MODULE_ID)?.active)
    {
        ui.notifications?.warn(t("RALLY.Migration.DisableLegacy"), { permanent: true });
        return;
    }

    await migrateSettings();
    const count = await migrateActors();
    await migrateSceneTokens();
    await game.settings.set(MODULE_ID, "legacyMigrated", true);

    if (count > 0)
    {
        ui.notifications?.info(tf("RALLY.Migration.Complete", { count }));
    }
}

async function migrateSettings()
{
    // The old settings are no longer registered, so read their stored values directly.
    const storage = game.settings.storage.get("world");
    for (const key of MIGRATED_SETTINGS)
    {
        const stored = storage?.getItem(`${LEGACY_MODULE_ID}.${key}`) ?? null;
        if (stored === null) continue;
        await game.settings.set(MODULE_ID, key, stored === true || stored === "true");
    }
}

export function getLegacyFlagsToCopy(flags)
{
    const legacy = flags?.[LEGACY_MODULE_ID];
    if (!legacy || flags[FLAG_SCOPE]) return null;
    return foundry.utils.deepClone(legacy);
}

async function migrateActors()
{
    const updates = [];
    for (const actor of game.actors ?? [])
    {
        const flags = getLegacyFlagsToCopy(actor.flags);
        if (flags) updates.push({ _id: actor.id, flags: { [FLAG_SCOPE]: flags } });
    }

    if (updates.length > 0)
    {
        await Actor.updateDocuments(updates, { [UPDATE_GUARD]: true });
    }
    return updates.length;
}

async function migrateSceneTokens()
{
    for (const scene of game.scenes ?? [])
    {
        const updates = [];
        for (const token of scene.tokens)
        {
            const update = {};
            const flags = getLegacyFlagsToCopy(token.flags);
            if (flags) update.flags = { [FLAG_SCOPE]: flags };

            // Unlinked tokens keep their own overrides of the actor's flags.
            const deltaFlags = token.actorLink ? null : getLegacyFlagsToCopy(token._source?.delta?.flags);
            if (deltaFlags) update.delta = { flags: { [FLAG_SCOPE]: deltaFlags } };

            if (Object.keys(update).length > 0) updates.push({ _id: token.id, ...update });
        }

        if (updates.length > 0)
        {
            await scene.updateEmbeddedDocuments("Token", updates, { [UPDATE_GUARD]: true });
        }
    }
}
