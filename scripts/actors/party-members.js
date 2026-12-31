import { createWallAwareTokenDataForActors } from "../core/token-placement.js";
import { getGroupFlags, isGroupActor } from "./group-model.js";

/**
 * A party member is stored as {memberId, actorId, actorName, tokenId, sceneId, token, combatants}.
 * "token" is the full token as it was when grouped. It is null for members added from the sidebar, which get a new
 * token when the party splits.
 */
export function createPartyMember(actor, tokenDocument = null, { saveToken = false } = {})
{
    const snapshot = saveToken && tokenDocument;
    return {
        memberId: foundry.utils.randomID(),
        actorId: actor.id,
        actorName: actor.name,
        tokenId: String(tokenDocument?.id ?? ""),
        sceneId: String(tokenDocument?.parent?.id ?? canvas?.scene?.id ?? ""),
        token: snapshot ? tokenDocument.toObject() : null,
        combatants: snapshot ? getTokenCombatants(tokenDocument) : []
    };
}

export function getPartyMembers(groupActor)
{
    const members = getGroupFlags(groupActor).memberTokens;
    if (!Array.isArray(members)) return [];

    // Groups made before member IDs existed fall back to their position.
    return members.map((member, index) => ({ ...member, memberId: member?.memberId ?? `member-${index}` }));
}

export function getPartyMemberActor(member)
{
    const actor = game.actors?.get(String(member?.actorId ?? ""));
    return actor instanceof Actor ? actor : null;
}

/** A linked actor is one individual, so it can join once. Unlinked actors are templates and can join repeatedly. */
export function canJoinParty(actor, members)
{
    if (!(actor instanceof Actor) || isGroupActor(actor)) return false;
    if (!actor.prototypeToken?.actorLink) return true;
    return !members.some((member) => String(member.actorId) === String(actor.id));
}

/** Read a member's own value, falling back to its base actor. */
export function getPartyMemberValue(member, actor, path)
{
    const saved = member.token && !member.token.actorLink
        ? foundry.utils.getProperty(member.token.delta ?? {}, path)
        : undefined;
    return saved ?? foundry.utils.getProperty(actor, path);
}

export function getPartyMemberEffects(member, actor)
{
    const effects = new Map(Array.from(actor.effects ?? []).map((effect) => [effect.id ?? effect._id, effect]));
    const saved = member.token && !member.token.actorLink ? member.token.delta?.effects ?? [] : [];
    for (const effect of saved)
    {
        if (effect._tombstone) effects.delete(effect._id);
        else effects.set(effect._id, effect);
    }
    return Array.from(effects.values());
}

/** Put members back on the scene around the anchor token. Returns the number placed. */
export async function placePartyMembers(scene, members, anchorDocument)
{
    const present = members
        .map((member) => ({ member, actor: getPartyMemberActor(member) }))
        .filter((entry) => entry.actor);
    const placements = await createWallAwareTokenDataForActors(present.map((entry) => entry.actor), {
        anchorDocument,
        includeAnchorSlot: true
    });

    const usedIds = new Set();
    const restores = [];
    const tokenData = placements.map((placement, index) =>
    {
        const { member } = present[index];
        const saved = member.token;
        const canReuseId = saved?._id && !scene.tokens.has(saved._id) && !usedIds.has(saved._id);
        const id = canReuseId ? saved._id : foundry.utils.randomID();
        usedIds.add(id);
        if (!saved) return { ...placement, _id: id };

        restores.push({ id, member });
        const { delta: _delta, _movementHistory, _regions, ...data } = foundry.utils.deepClone(saved);
        return {
            ...data,
            _id: id,
            x: placement.x,
            y: placement.y,
            elevation: placement.elevation,
            level: placement.level,
            // Game systems may roll HP or rename new unlinked tokens. Starting linked avoids that.
            actorLink: true
        };
    });

    const created = await scene.createEmbeddedDocuments("Token", tokenData, { keepId: true });
    for (const { id, member } of restores)
    {
        const tokenDocument = scene.tokens.get(id);
        if (!tokenDocument) continue;
        if (!member.token.actorLink) await restoreUnlinkedActor(tokenDocument, member.token.delta);
        await restoreCombatants(tokenDocument, member.combatants);
    }
    return created.length;
}

async function restoreUnlinkedActor(tokenDocument, delta)
{
    await tokenDocument.update({ actorLink: false });
    const actor = tokenDocument.actor;
    if (!actor || !delta) return;

    const { _id, items, effects, ...fields } = foundry.utils.deepClone(delta);
    await restoreEmbedded(actor, "Item", actor.items, items);
    await restoreEmbedded(actor, "ActiveEffect", actor.effects, effects);

    // Fields go last so saved HP wins over anything a system recalculates from items. Null means "same as the base actor".
    const changes = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null && value !== undefined));
    if (Object.keys(changes).length > 0) await actor.update(changes);
}

async function restoreEmbedded(actor, documentName, collection, entries)
{
    const saved = entries ?? [];
    const removed = saved.filter((entry) => entry._tombstone && collection.has(entry._id)).map((entry) => entry._id);
    const kept = saved.filter((entry) => !entry._tombstone);
    const changed = kept.filter((entry) => collection.has(entry._id));
    const added = kept.filter((entry) => !collection.has(entry._id));

    if (removed.length > 0) await actor.deleteEmbeddedDocuments(documentName, removed);
    if (changed.length > 0) await actor.updateEmbeddedDocuments(documentName, changed);
    if (added.length > 0) await actor.createEmbeddedDocuments(documentName, added, { keepId: true });
}

function getTokenCombatants(tokenDocument)
{
    const entries = [];
    for (const combat of game.combats ?? [])
    {
        for (const combatant of combat.combatants)
        {
            if (combatant.tokenId !== tokenDocument.id || combatant.sceneId !== tokenDocument.parent?.id) continue;
            entries.push({ combatId: combat.id, data: combatant.toObject() });
        }
    }
    return entries;
}

async function restoreCombatants(tokenDocument, entries)
{
    for (const { combatId, data } of entries ?? [])
    {
        const combat = game.combats?.get(combatId);
        if (!combat || combat.combatants.has(data._id)) continue;
        await combat.createEmbeddedDocuments("Combatant", [{
            ...data,
            tokenId: tokenDocument.id,
            sceneId: tokenDocument.parent.id
        }], { keepId: true });
    }
}
