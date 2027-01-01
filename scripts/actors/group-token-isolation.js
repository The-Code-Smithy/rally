import { FLAG_SCOPE } from "../core/constants.js";
import { getNextMobLabel } from "./group-library.js";
import { getMobDisplayName, isGroupActor, isMobGroupActor, isSingleCreature } from "./group-model.js";

export async function ensureUniqueGroupActorToken(tokenDocument, options = {})
{
    if (!game.user?.isGM) return;
    if (!tokenDocument?.actorLink) return;
    if (options?.rallySkipIsolation) return;

    const scene = tokenDocument.parent;
    if (!scene) return;

    const actor = tokenDocument.actor;
    if (!(actor instanceof Actor)) return;
    if (!isGroupActor(actor) && !isSingleCreature(actor)) return;

    const duplicateToken = (scene.tokens ?? []).some((entry) =>
        entry.id !== tokenDocument.id && entry.actorId === tokenDocument.actorId
    );

    if (!duplicateToken) return;

    const actorData = actor.toObject();
    delete actorData._id;
    if (isMobGroupActor(actor))
    {
        // The copy is a separate mob, so it gets its own letter.
        const flags = actorData.flags[FLAG_SCOPE];
        flags.label = getNextMobLabel(flags.sourceActorName);
        actorData.name = getMobDisplayName(flags, flags.remainingCount);
    }

    actorData.prototypeToken ??= {};
    actorData.prototypeToken.actorLink = true;
    actorData.prototypeToken.name = actorData.name;

    const clonedActor = await Actor.create(actorData, { renderSheet: false });
    if (!(clonedActor instanceof Actor)) return;

    await tokenDocument.update({
        actorId: clonedActor.id,
        actorLink: true,
        name: clonedActor.name
    });
}
