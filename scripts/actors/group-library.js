import { FLAG_SCOPE, GROUP_MODE_MOB } from "../core/constants.js";
import { t } from "../core/text.js";
import { getGroupFlags, getGroupMode, isPartyProxyGroupActor } from "./group-model.js";

/** The sidebar side of Rally: group letters, the group folder, and which group actors are still needed. */

const listActors = () => Array.from(game.actors?.values?.() ?? []);

/** Mobs, parties and single creatures that Rally made as actors. */
export function isRallyActor(actor)
{
    return Boolean(actor && getGroupFlags(actor).isGroupActor);
}

/** The first letter not used by another mob of the same creature: A to Z, then AA, AB and so on. */
export function getNextMobLabel(sourceActorName)
{
    const actors = listActors();
    const used = new Set(actors
        .filter((actor) => getGroupFlags(actor).sourceActorName === sourceActorName)
        .map((actor) => getGroupFlags(actor).label));
    const names = new Set(actors.map((actor) => String(actor.name ?? "").replace(/\s+x\d+$/i, "")));

    for (let number = 1; ; number++)
    {
        const label = toLetters(number);
        if (!used.has(label) && !names.has(`${sourceActorName} ${label}`)) return label;
    }
}

function toLetters(number)
{
    let letters = "";
    for (let left = number; left > 0; left = Math.floor((left - 1) / 26))
    {
        letters = String.fromCharCode(65 + ((left - 1) % 26)) + letters;
    }
    return letters;
}

/** The folder is found by its flag, so a GM can rename or move it. */
export function getGroupFolder()
{
    return Array.from(game.folders?.values?.() ?? [])
        .find((folder) => folder.type === "Actor" && folder.flags?.[FLAG_SCOPE]?.isGroupFolder) ?? null;
}

export async function ensureGroupFolder()
{
    return getGroupFolder() ?? Folder.create({
        name: t("RALLY.GroupFolderName"),
        type: "Actor",
        flags: { [FLAG_SCOPE]: { isGroupFolder: true } }
    });
}

/** True while a token on any scene, or a party, still needs the actor. */
export function isActorInUse(actor)
{
    for (const scene of game.scenes?.values?.() ?? [])
    {
        if (Array.from(scene.tokens ?? []).some((token) => token.actorId === actor.id)) return true;
    }
    return listActors().some((other) => isPartyProxyGroupActor(other)
        && (getGroupFlags(other).memberTokens ?? []).some((member) => member?.actorId === actor.id));
}

export function getUnusedRallyActors()
{
    return listActors()
        .filter((actor) => isRallyActor(actor) && !isActorInUse(actor))
        .sort((left, right) => left.name.localeCompare(right.name));
}

/** Delete mob actors whose creatures have all moved elsewhere. Anything else is left alone. */
export async function deleteReplacedMobs(actors)
{
    for (const actor of new Set(actors))
    {
        if (!isRallyActor(actor) || actor.isToken || getGroupMode(actor) !== GROUP_MODE_MOB) continue;
        if (!game.actors.has(actor.id) || isActorInUse(actor)) continue;
        await actor.delete({ deleteAllTokens: false });
    }
}
