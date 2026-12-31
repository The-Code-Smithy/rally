import { createWallAwareTokenDataForActors } from "../core/token-placement.js";
import { getHitPointPaths } from "./group-model.js";
import { isRallyActor } from "./group-library.js";

/** Single creatures become ordinary tokens of the monster they came from, if that monster still exists. */
export function canPlaceAsCreatures(sourceActor)
{
    return sourceActor instanceof Actor && game.actors.has(sourceActor.id) && !isRallyActor(sourceActor);
}

/**
 * Place mob actors and single creatures around the anchor. Each creature gets its own HP, plus any changes given.
 * Returns false if anything could not be placed.
 */
export async function placeMobsAndCreatures(scene, {
    mobActors,
    creatures,
    sourceActor,
    baseName = sourceActor.name,
    changes = {},
    anchorDocument,
    includeAnchorSlot
})
{
    const placements = await createWallAwareTokenDataForActors([...mobActors, ...creatures.map(() => sourceActor)], {
        anchorDocument,
        includeAnchorSlot
    });
    const nextName = createCreatureNamer(baseName);
    const tokenData = placements.map((placement, index) => ({
        ...placement,
        _id: foundry.utils.randomID(),
        // Game systems may roll HP or rename new unlinked tokens. Starting linked avoids that.
        ...(index >= mobActors.length ? { name: nextName(), actorLink: true } : {})
    }));

    const created = await scene.createEmbeddedDocuments("Token", tokenData, { keepId: true });
    if (created.length < mobActors.length + creatures.length) return false;

    for (const [index, { hp, max }] of creatures.entries())
    {
        const tokenDocument = scene.tokens.get(tokenData[mobActors.length + index]._id);
        await tokenDocument.update({ actorLink: false });
        const actor = tokenDocument.actor;
        const hpPaths = getHitPointPaths(actor.system ?? {});
        await actor.update({ ...changes, ...(hpPaths ? { [hpPaths.current]: hp, [hpPaths.max]: max } : {}) });
    }
    await copyInitiative(anchorDocument, tokenData.map((data) => scene.tokens.get(data._id)));
    return true;
}

/** Names creatures "Ogre #1", "Ogre #2" and so on, skipping numbers already used on the scene. */
export function createCreatureNamer(baseName)
{
    const used = new Set(Array.from(canvas?.scene?.tokens ?? []).map((token) => token.name));
    let number = 0;
    return () =>
    {
        do number += 1; while (used.has(`${baseName} #${number}`));
        return `${baseName} #${number}`;
    };
}

/** Tokens that split off during a fight join it on the mob's initiative. */
async function copyInitiative(fromToken, toTokens)
{
    for (const combat of game.combats?.values?.() ?? [])
    {
        const original = Array.from(combat.combatants ?? []).find((combatant) =>
            combatant.tokenId === fromToken.id && combatant.sceneId === fromToken.parent?.id);
        if (!original) continue;

        await combat.createEmbeddedDocuments("Combatant", toTokens.map((token) => ({
            tokenId: token.id,
            sceneId: token.parent.id,
            actorId: token.actorId,
            hidden: original.hidden,
            initiative: original.initiative
        })));
    }
}
