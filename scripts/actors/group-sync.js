import { FLAG_SCOPE, UPDATE_GUARD } from "../core/constants.js";
import { calculateRemainingCount, clampHP, getActorHPState, getGroupFlags, getMobDisplayName, parseCustomName } from "./group-model.js";
import { maybeRunMoraleCheck } from "./morale.js";

const pendingSyncs = new Map();

/** Run a mob's updates one at a time, so quick hits can't both trigger its morale check. */
export function syncGroupActor(actor, changed = {})
{
    const previous = pendingSyncs.get(actor.id) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(() => applyGroupSync(actor, changed));
    pendingSyncs.set(actor.id, current);
    return current.finally(() =>
    {
        if (pendingSyncs.get(actor.id) === current) pendingSyncs.delete(actor.id);
    });
}

async function applyGroupSync(actor, changed)
{
    const flags = getGroupFlags(actor);
    const hpPerCreature = Number(flags.hpPerCreature) || 0;
    const previousHP = Number(flags.currentGroupHP) || 0;
    const hpState = getActorHPState(actor);
    const currentGroupHP = clampHP(hpState.current, hpState.max || flags.maxGroupHP);
    const maxGroupHP = Math.max(Number(hpState.max) || Number(flags.maxGroupHP) || 0, 0);
    const remainingCount = calculateRemainingCount({
        currentHP: currentGroupHP,
        maxGroupHP,
        creatureCount: Number(flags.creatureCount) || 0,
        hpPerCreature
    });
    const sourceActorName = flags.sourceActorName || actor.name;
    let customName = flags.customName ?? "";
    let displayName = getMobDisplayName({ customName, sourceActorName }, remainingCount);

    const updates = {};
    if (changed.name !== undefined && changed.name !== displayName)
    {
        // The GM renamed the mob on its sheet or in the sidebar.
        customName = parseCustomName(changed.name, sourceActorName);
        displayName = getMobDisplayName({ customName, sourceActorName }, remainingCount);
        updates[`flags.${FLAG_SCOPE}.customName`] = customName;
    }
    if (currentGroupHP !== Number(flags.currentGroupHP))
    {
        updates[`flags.${FLAG_SCOPE}.currentGroupHP`] = currentGroupHP;
    }
    if (maxGroupHP !== Number(flags.maxGroupHP))
    {
        updates[`flags.${FLAG_SCOPE}.maxGroupHP`] = maxGroupHP;
    }
    if (remainingCount !== Number(flags.remainingCount))
    {
        updates[`flags.${FLAG_SCOPE}.remainingCount`] = remainingCount;
    }
    if (actor.name !== displayName)
    {
        updates.name = displayName;
    }
    if (actor.prototypeToken?.name !== displayName)
    {
        updates["prototypeToken.name"] = displayName;
    }

    await maybeRunMoraleCheck(actor, {
        updates,
        previousHP,
        currentGroupHP,
        maxGroupHP,
        remainingCount
    });

    if (Object.keys(updates).length > 0)
    {
        await actor.update(updates, { [UPDATE_GUARD]: true });
    }

    await syncActiveTokens(actor, displayName, currentGroupHP <= 0);
}

/** Give a creature's tokens its own name once it is no longer a mob. */
export async function syncSingleCreature(actor)
{
    for (const token of actor.getActiveTokens?.() ?? [])
    {
        const tokenDocument = token.document ?? token;
        if (tokenDocument.name !== actor.name) await tokenDocument.update({ name: actor.name }, { [UPDATE_GUARD]: true });
    }
}

async function syncActiveTokens(actor, displayName, isDefeated)
{
    const activeTokens = actor.getActiveTokens?.() ?? [];
    const defeatedIcon = CONFIG?.controlIcons?.defeated ?? null;
    const savedOverlayFlagPath = `flags.${FLAG_SCOPE}.savedOverlayEffect`;

    for (const token of activeTokens)
    {
        const tokenDocument = token.document ?? token;
        const tokenUpdates = {};
        if (tokenDocument?.name !== displayName)
        {
            tokenUpdates.name = displayName;
        }

        const currentOverlay = tokenDocument?.overlayEffect ?? null;
        const savedOverlay = tokenDocument?.flags?.[FLAG_SCOPE]?.savedOverlayEffect ?? null;

        if (defeatedIcon)
        {
            if (isDefeated)
            {
                // Preserve a non-defeated overlay so we can restore it later.
                if (currentOverlay !== defeatedIcon)
                {
                    if (currentOverlay && savedOverlay !== currentOverlay)
                    {
                        tokenUpdates[savedOverlayFlagPath] = currentOverlay;
                    }
                    tokenUpdates.overlayEffect = defeatedIcon;
                }
            }
            else
            {
                // Only clear or restore overlays that rally previously replaced.
                if (currentOverlay === defeatedIcon)
                {
                    tokenUpdates.overlayEffect = savedOverlay || null;
                }
                if (savedOverlay !== null)
                {
                    tokenUpdates[savedOverlayFlagPath] = null;
                }
            }
        }

        if (Object.keys(tokenUpdates).length > 0)
        {
            await tokenDocument.update(tokenUpdates, { [UPDATE_GUARD]: true });
        }

        const combatant = token.combatant ?? tokenDocument.combatant;
        if (combatant && combatant.defeated !== isDefeated)
        {
            await combatant.update({ defeated: isDefeated }, { [UPDATE_GUARD]: true });
        }
    }
}
