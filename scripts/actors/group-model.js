import { FLAG_SCOPE, GROUP_MODE_MOB, GROUP_MODE_PARTY_PROXY, HP_PATH_CANDIDATES, MODULE_ID } from "../core/constants.js";
import { getSystemAdapter } from "../systems/system-adapter.js";
import { parseHitDice, resolveMoraleCheck } from "./morale-rules.js";

export function getActorFromDirectoryLi(li)
{
    const rawElement = li?.[0] ?? li?.currentTarget ?? li;
    const element = rawElement?.closest?.("[data-entry-id]")
        ?? rawElement?.closest?.("[data-document-id]")
        ?? rawElement;
    const data = typeof li?.data === "function" ? li.data() ?? {} : {};
    const actorId = data.documentId
        ?? data.entryId
        ?? data.actorId
        ?? element?.dataset?.documentId
        ?? element?.dataset?.entryId
        ?? element?.dataset?.actorId
        ?? element?.getAttribute?.("data-document-id")
        ?? element?.getAttribute?.("data-entry-id")
        ?? element?.getAttribute?.("data-actor-id");

    if (actorId)
    {
        return game.actors?.get(actorId) ?? null;
    }

    const actorUuid = data.uuid
        ?? data.documentUuid
        ?? element?.dataset?.uuid
        ?? element?.dataset?.documentUuid
        ?? element?.getAttribute?.("data-uuid")
        ?? element?.getAttribute?.("data-document-uuid");

    if (typeof actorUuid === "string" && actorUuid.startsWith("Actor."))
    {
        return fromUuidSync?.(actorUuid) ?? null;
    }

    return null;
}

export function getActorFolderFromDirectoryLi(li)
{
    const rawElement = li?.[0] ?? li?.currentTarget ?? li;
    const element = rawElement?.closest?.("[data-folder-id]") ?? rawElement;
    const data = typeof li?.data === "function" ? li.data() ?? {} : {};

    const folderId = data.folderId
        ?? data.documentId
        ?? data.entryId
        ?? element?.dataset?.folderId
        ?? element?.dataset?.documentId
        ?? element?.dataset?.entryId
        ?? element?.getAttribute?.("data-folder-id")
        ?? element?.getAttribute?.("data-document-id")
        ?? element?.getAttribute?.("data-entry-id");

    if (!folderId) return null;

    const folder = game.folders?.get(folderId) ?? null;
    if (!folder) return null;
    if (folder.type && folder.type !== "Actor") return null;
    return folder;
}

export function getGroupFlags(actor)
{
    return actor.flags?.[FLAG_SCOPE] ?? {};
}

/** True for a working mob or party. A mob of one creature behaves as a normal actor. */
export function isGroupActor(actor)
{
    return Boolean(getGroupFlags(actor).isGroupActor) && !isSingleCreature(actor);
}

/** True for one creature that was split off from a mob, or is all that a GM left in it. */
export function isSingleCreature(actor)
{
    const flags = getGroupFlags(actor);
    return Boolean(flags.isGroupActor) && getGroupMode(actor) === GROUP_MODE_MOB && Number(flags.creatureCount) === 1;
}

/** The actor a mob or single creature was made from, so matching creatures can be grouped again. */
export function getSourceActorId(actor)
{
    return String(getGroupFlags(actor).sourceActorId ?? actor.id ?? "");
}

export function getGroupMode(actor)
{
    const mode = String(getGroupFlags(actor).groupMode ?? "").trim();
    if (mode === GROUP_MODE_PARTY_PROXY) return GROUP_MODE_PARTY_PROXY;
    return GROUP_MODE_MOB;
}

export function isPartyProxyGroupActor(actor)
{
    return isGroupActor(actor) && getGroupMode(actor) === GROUP_MODE_PARTY_PROXY;
}

export function isMobGroupActor(actor)
{
    return isGroupActor(actor) && getGroupMode(actor) === GROUP_MODE_MOB;
}

export function formatGroupName(sourceActorName, remainingCount)
{
    return `${sourceActorName} x${remainingCount}`;
}

const COUNT_SUFFIX = /\s+x\d+$/i;

/** The name a GM chose for a mob, or "" when it is just the creature's name with a count. */
export function parseCustomName(name, sourceActorName)
{
    const trimmed = String(name ?? "").trim();
    const baseName = trimmed.replace(COUNT_SUFFIX, "");
    return !baseName || baseName === String(sourceActorName ?? "").trim() ? "" : trimmed;
}

/** Custom names stay as typed. If one ends in a count, such as "Raiders x5", the count is kept current. */
export function getMobDisplayName({ customName, sourceActorName, creatureCount }, remainingCount)
{
    if (creatureCount === 1) return (customName || sourceActorName).replace(COUNT_SUFFIX, "");
    if (!customName) return formatGroupName(sourceActorName, remainingCount);
    return customName.replace(COUNT_SUFFIX, ` x${remainingCount}`);
}

/** Tell apart several mobs made with one custom name. Names that carry a count are left alone. */
export function numberCustomName(customName, index)
{
    if (!customName || index < 1 || COUNT_SUFFIX.test(customName)) return customName;
    return `${customName} (${index + 1})`;
}

export function calculateRemainingCount({ currentHP, maxGroupHP, creatureCount, hpPerCreature })
{
    if (currentHP <= 0) return 0;

    const derivedHPPerCreature = creatureCount > 0 ? (maxGroupHP / creatureCount) : 0;
    const effectiveHPPerCreature = derivedHPPerCreature > 0 ? derivedHPPerCreature : hpPerCreature;
    if (effectiveHPPerCreature <= 0) return 0;

    return Math.ceil(currentHP / effectiveHPPerCreature);
}

export function clampHP(value, max)
{
    const numericValue = Number(value) || 0;
    const numericMax = Math.max(Number(max) || 0, 0);
    return Math.min(Math.max(numericValue, 0), numericMax);
}

export function getHitPointPaths(systemData)
{
    for (const candidate of HP_PATH_CANDIDATES)
    {
        const currentValue = foundry.utils.getProperty({ system: systemData }, candidate.current);
        const maxValue = foundry.utils.getProperty({ system: systemData }, candidate.max);
        if (Number.isFinite(Number(currentValue)) || Number.isFinite(Number(maxValue)))
        {
            return candidate;
        }
    }

    return discoverHitPointPaths(systemData);
}

function discoverHitPointPaths(data, path = [])
{
    if (!data || typeof data !== "object") return null;

    for (const [key, value] of Object.entries(data))
    {
        if (!value || typeof value !== "object") continue;

        const lowerKey = key.toLowerCase();
        const nextPath = [...path, key];
        const valuePath = `system.${nextPath.join(".")}.value`;
        const currentPath = `system.${nextPath.join(".")}.current`;
        const maxPath = `system.${nextPath.join(".")}.max`;
        const canUseValue = Number.isFinite(Number(value.value)) && Number.isFinite(Number(value.max));
        const canUseCurrent = Number.isFinite(Number(value.current)) && Number.isFinite(Number(value.max));

        if (/(^hp$|health|hitpoints|hit_points)/.test(lowerKey))
        {
            if (canUseValue) return { current: valuePath, max: maxPath };
            if (canUseCurrent) return { current: currentPath, max: maxPath };
        }

        const nested = discoverHitPointPaths(value, nextPath);
        if (nested) return nested;
    }

    return null;
}

export function getActorHPState(actor)
{
    const hpPaths = getHitPointPaths(actor.system);
    if (!hpPaths)
    {
        const flags = getGroupFlags(actor);
        return {
            current: Number(flags.currentGroupHP) || 0,
            max: Number(flags.maxGroupHP) || 0,
            paths: null
        };
    }

    const current = Number(foundry.utils.getProperty(actor, hpPaths.current)) || 0;
    const max = Number(foundry.utils.getProperty(actor, hpPaths.max)) || 0;
    return { current, max, paths: hpPaths };
}

export function applyHPUpdate(target, hpPaths, current, max)
{
    if (!hpPaths) return;
    foundry.utils.setProperty(target, hpPaths.current, current);
    foundry.utils.setProperty(target, hpPaths.max, max);
}

export function getDefaultHPPerCreature(actor)
{
    const hpState = getActorHPState(actor);
    return Math.max(hpState.max || hpState.current || getAverageRolledHP(actor), 1);
}

/** Average of the actor's HP formula, for monsters whose HP isn't rolled until a token is placed. */
function getAverageRolledHP(actor)
{
    const formula = getSystemAdapter().getHPFormula(actor);
    if (!formula) return 0;

    try
    {
        const lowest = new Roll(formula).evaluateSync({ minimize: true }).total;
        const highest = new Roll(formula).evaluateSync({ maximize: true }).total;
        return Math.floor((lowest + highest) / 2) || 0;
    }
    catch (error)
    {
        console.warn(`${MODULE_ID} | Could not read HP formula "${formula}" for ${actor.name}`, error);
        return 0;
    }
}

export function getMoraleCheck(actor)
{
    const adapter = getSystemAdapter();
    return resolveMoraleCheck(getStoredMorale(actor, adapter.moralePathCandidates), {
        hitDice: parseHitDice(adapter.hitDicePath ? foundry.utils.getProperty(actor, adapter.hitDicePath) : null),
        percentileByDefault: adapter.percentileMorale,
        lowScoreFormula: adapter.lowMoraleFormula
    });
}

function getStoredMorale(actor, paths)
{
    for (const path of paths)
    {
        const value = foundry.utils.getProperty(actor, path);
        if (typeof value === "string" || typeof value === "number") return value;
    }

    return null;
}
