import { FLAG_SCOPE, GROUP_MODE_MOB } from "../core/constants.js";
import { t, tf } from "../core/text.js";
import { applyHPUpdate, getGroupFlags, getHitPointPaths, getMobDisplayName, numberCustomName, parseCustomName } from "../actors/group-model.js";
import { getCreatureFlags, getLivingCreatures, getMobCreatures } from "../actors/mob-hp.js";
import { canPlaceAsCreatures, createCreatureNamer, placeMobsAndCreatures } from "../actors/creature-tokens.js";
import { deleteReplacedMobs, getNextMobLabel } from "../actors/group-library.js";
import { applyOptionalActorNumericOverride, getCreateDialogStatConfig } from "./group-ui-data-utils.js";

export async function createGroupActor(sourceActor, {
    groupName,
    folderId,
    creatures,
    hpRolled = false,
    moralePath,
    moraleValue,
    armorClassPath,
    armorClassValue,
    statChanges = {},
    sourceActorId,
    sourceActorName,
    renderSheet = true,
    notify = true
})
{
    const creatureFlags = getCreatureFlags(creatures);
    const { creatureCount, remainingCount, currentGroupHP, maxGroupHP } = creatureFlags;
    const actorData = sourceActor.toObject();
    const hpPaths = getHitPointPaths(actorData.system ?? {});
    delete actorData._id;

    const effectiveSourceActorId = sourceActorId ?? sourceActor.id;
    const effectiveSourceActorName = sourceActorName ?? sourceActor.name;
    const customName = parseCustomName(groupName, effectiveSourceActorName);
    const label = getNextMobLabel(effectiveSourceActorName);
    const resolvedGroupName = getMobDisplayName({
        customName,
        label,
        sourceActorName: effectiveSourceActorName,
        creatureCount
    }, remainingCount);
    actorData.name = resolvedGroupName;
    if (folderId !== undefined)
    {
        actorData.folder = folderId || null;
    }
    actorData.prototypeToken ??= {};
    actorData.prototypeToken.name = actorData.name;
    actorData.prototypeToken.actorLink = true;
    actorData.flags ??= {};
    actorData.flags[FLAG_SCOPE] = {
        ...(actorData.flags[FLAG_SCOPE] ?? {}),
        isGroupActor: true,
        groupMode: GROUP_MODE_MOB,
        sourceActorId: effectiveSourceActorId,
        sourceActorName: effectiveSourceActorName,
        customName,
        label,
        hpRolled,
        ...creatureFlags,
        moraleCheckedHalf: false,
        moraleRollTotal: null,
        moralePassed: null,
        isRouting: false
    };

    applyHPUpdate(actorData, hpPaths, currentGroupHP, maxGroupHP);
    for (const [path, value] of Object.entries(statChanges)) foundry.utils.setProperty(actorData, path, value);
    applyOptionalActorNumericOverride(actorData, moralePath, moraleValue);
    applyOptionalActorNumericOverride(actorData, armorClassPath, armorClassValue);

    const createdActor = await Actor.create(actorData, { renderSheet });

    if (notify)
    {
        ui.notifications?.info(tf("RALLY.Notifications.GroupCreated", {
            name: createdActor.name
        }));
    }
    return createdActor;
}

/**
 * Split a mob. Sets of two or more stay mobs, the first of them keeping this actor. Single creatures become ordinary
 * tokens of their monster. If the mob has no token here, or its monster is gone, they become actors instead.
 */
export async function splitGroupActor(groupActor, splitCounts, options = {})
{
    const flags = getGroupFlags(groupActor);
    const living = getLivingCreatures(getMobCreatures(groupActor));
    if (splitCounts.reduce((total, count) => total + count, 0) !== living.length)
    {
        // The mob lost creatures while the dialog was open.
        ui.notifications?.error(tf("RALLY.Errors.InvalidSplitCountsTotal", { total: living.length }));
        return;
    }
    const creatureSets = splitCounts.map((count) => living.splice(0, count));

    const scene = canvas?.scene;
    const anchorDocument = options.referenceToken?.document
        ?? Array.from(scene?.tokens ?? []).find((token) => token.actorId === groupActor.id);
    const sourceActor = game.actors?.get(flags.sourceActorId) ?? groupActor;
    const sourceActorName = flags.sourceActorName ?? sourceActor.name;
    const customName = flags.customName ?? "";
    const baseName = getMobDisplayName({ customName, sourceActorName, creatureCount: 1 }, 1);
    const nextCreatureName = createCreatureNamer(baseName);

    const singlesAsTokens = Boolean(anchorDocument) && canPlaceAsCreatures(sourceActor);
    const creatures = singlesAsTokens ? creatureSets.filter((set) => set.length === 1).flat() : [];
    const [firstSet, ...otherSets] = singlesAsTokens ? creatureSets.filter((set) => set.length > 1) : creatureSets;
    const firstName = firstSet?.length === 1 ? nextCreatureName() : customName;
    const statChanges = getStatChanges(groupActor, sourceActor);

    const createdActors = [];
    for (const [index, set] of otherSets.entries())
    {
        createdActors.push(await createGroupActor(sourceActor, {
            groupName: set.length === 1 ? nextCreatureName() : numberCustomName(customName, index + 1),
            folderId: groupActor.folder?.id ?? null,
            creatures: set,
            hpRolled: Boolean(flags.hpRolled),
            statChanges,
            sourceActorId: flags.sourceActorId,
            sourceActorName,
            renderSheet: false,
            notify: false
        }));
    }

    // Place everything before changing the mob, so a failure can't lose creatures.
    if (anchorDocument && createdActors.length + creatures.length > 0)
    {
        const placed = await placeMobsAndCreatures(scene, {
            mobActors: createdActors,
            creatures,
            sourceActor,
            baseName,
            changes: statChanges,
            anchorDocument,
            includeAnchorSlot: !firstSet
        });
        if (!placed)
        {
            await deleteReplacedMobs(createdActors);
            ui.notifications?.error(t("RALLY.Errors.MobSplitIncomplete"));
            return;
        }
    }

    const groupName = groupActor.name;
    if (firstSet)
    {
        await setMobAfterSplit(groupActor, firstSet, { customName: firstName, sourceActorName });
    }
    else
    {
        const tokenIds = Array.from(scene.tokens).filter((token) => token.actorId === groupActor.id).map((token) => token.id);
        await scene.deleteEmbeddedDocuments("Token", tokenIds);
        await deleteReplacedMobs([groupActor]);
    }

    ui.notifications?.info(tf("RALLY.Notifications.GroupSplit", {
        name: groupName,
        count: splitCounts.length
    }));
}

async function setMobAfterSplit(groupActor, creatures, { customName, sourceActorName })
{
    const creatureFlags = getCreatureFlags(creatures);
    const label = getGroupFlags(groupActor).label || getNextMobLabel(sourceActorName);
    const name = getMobDisplayName({
        customName,
        sourceActorName,
        label,
        creatureCount: creatures.length
    }, creatures.length);
    const nextFlags = {
        ...creatureFlags,
        sourceActorName,
        customName,
        label,
        moraleCheckedHalf: false,
        moraleRollTotal: null,
        moralePassed: null,
        isRouting: false
    };

    const updates = { name, "prototypeToken.name": name };
    for (const [key, value] of Object.entries(nextFlags)) updates[`flags.${FLAG_SCOPE}.${key}`] = value;

    const hpPaths = getHitPointPaths(groupActor.system ?? {});
    if (hpPaths)
    {
        updates[hpPaths.current] = creatureFlags.currentGroupHP;
        updates[hpPaths.max] = creatureFlags.maxGroupHP;
    }
    await groupActor.update(updates);
}

/** Morale and armor class the GM set on the mob, so whatever splits off keeps them. */
function getStatChanges(groupActor, sourceActor)
{
    const { moralePath, armorClassPath } = getCreateDialogStatConfig(groupActor);
    const mobData = groupActor.toObject();
    const sourceData = sourceActor.toObject();
    const changes = {};
    for (const path of [moralePath, armorClassPath].filter(Boolean))
    {
        const value = foundry.utils.getProperty(mobData, path);
        if (value !== undefined && value !== foundry.utils.getProperty(sourceData, path)) changes[path] = value;
    }
    return changes;
}
