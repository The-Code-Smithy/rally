import { MODULE_ID } from "../core/constants.js";
import { clampNumber } from "../core/helpers.js";
import { getSystemAdapter } from "../systems/system-adapter.js";
import { getActorHPState, getDefaultHPPerCreature, getGroupFlags, isGroupActor, isMobGroupActor, isSingleCreature } from "./group-model.js";

/**
 * A mob shares one HP pool, but remembers what each creature brought to it as a list of {hp, max}.
 * Damage uses up one creature at a time from the front of the list. The list always adds up to the pool.
 */

const sum = (creatures, key) => creatures.reduce((total, creature) => total + creature[key], 0);

export function getLivingCreatures(creatures)
{
    return creatures.filter((creature) => creature.hp > 0);
}

/** The mob's creatures, brought in line with the HP now on its sheet. */
export function getMobCreatures(actor)
{
    const flags = getGroupFlags(actor);
    const state = getActorHPState(actor);
    const max = Math.max(state.max || Number(flags.maxGroupHP) || 0, 0);
    const current = clampNumber(state.current, 0, max);

    const creatures = getStoredCreatures(flags);
    fitMaximum(creatures, max);
    changeHP(creatures, current - sum(creatures, "hp"));
    return creatures;
}

/** Mobs made before creatures were remembered get equal shares. */
function getStoredCreatures(flags)
{
    const count = Math.max(Number(flags.creatureCount) || 0, 0);
    if (Array.isArray(flags.creatures) && flags.creatures.length === count)
    {
        return flags.creatures.map(({ hp, max }) => ({ hp: Number(hp) || 0, max: Number(max) || 0 }));
    }

    const max = Math.max(Number(flags.maxGroupHP) || 0, 0);
    const creatures = Array.from({ length: count }, () => ({ hp: 1, max: 1 }));
    fitMaximum(creatures, max);
    for (const creature of creatures) creature.hp = creature.max;
    changeHP(creatures, clampNumber(Number(flags.currentGroupHP) || 0, 0, max) - sum(creatures, "hp"));
    return creatures;
}

/** Scale every creature's maximum so they total newMax, in whole numbers where possible. */
function fitMaximum(creatures, newMax)
{
    const oldMax = sum(creatures, "max");
    if (creatures.length === 0 || oldMax === newMax) return;

    if (newMax < creatures.length)
    {
        for (const creature of creatures) creature.max = newMax / creatures.length;
    }
    else
    {
        for (const creature of creatures)
        {
            const share = oldMax > 0 ? creature.max / oldMax : 1 / creatures.length;
            creature.max = Math.max(Math.floor(newMax * share), 1);
        }
        let left = newMax - sum(creatures, "max");
        for (let index = 0; Math.abs(left) >= 1; index = (index + 1) % creatures.length)
        {
            const step = Math.sign(left);
            if (creatures[index].max + step < 1) continue;
            creatures[index].max += step;
            left -= step;
        }
        creatures[0].max += left;
    }
    for (const creature of creatures) creature.hp = Math.min(creature.hp, creature.max);
}

/** Healing tops up the living first, then brings back the most recently fallen. */
function changeHP(creatures, amount)
{
    let left = Math.abs(amount);
    const order = amount < 0
        ? getLivingCreatures(creatures)
        : [...getLivingCreatures(creatures), ...creatures.filter((creature) => creature.hp <= 0).reverse()];

    for (const creature of order)
    {
        if (left <= 0) return;
        const change = Math.min(left, amount < 0 ? creature.hp : creature.max - creature.hp);
        creature.hp += amount < 0 ? -change : change;
        if (creature.hp < 1e-6) creature.hp = 0;
        left -= change;
    }
}

/** Every stored value that follows from a mob's creatures. */
export function getCreatureFlags(creatures)
{
    const maxGroupHP = sum(creatures, "max");
    return {
        creatures,
        creatureCount: creatures.length,
        remainingCount: getLivingCreatures(creatures).length,
        hpPerCreature: Math.max(Math.round(maxGroupHP / creatures.length) || 0, 1),
        maxGroupHP,
        currentGroupHP: sum(creatures, "hp")
    };
}

/** "19" when every creature has the same maximum HP, or a range such as "11–24". */
export function formatHPPerCreature(flags)
{
    const values = Array.isArray(flags.creatures) ? flags.creatures.map((creature) => Number(creature.max) || 0) : [];
    const lowest = Math.min(...values);
    const highest = Math.max(...values);
    return values.length > 0 && lowest !== highest ? `${lowest}–${highest}` : String(Number(flags.hpPerCreature) || 0);
}

/**
 * The creatures an actor adds to a mob. An entry is null when that creature has no HP of its own yet, such as a
 * sidebar monster used as a template.
 */
export function getActorCreatures(actor, { isPlaced = false } = {})
{
    if (isMobGroupActor(actor)) return getLivingCreatures(getMobCreatures(actor));
    if (isGroupActor(actor)) return [];

    const isIndividual = isPlaced || actor.isToken || isSingleCreature(actor) || actor.prototypeToken?.actorLink;
    if (!isIndividual) return [null];

    const state = getActorHPState(actor);
    const max = state.max > 0 ? state.max : Math.max(state.current, 0);
    return [max > 0 ? { hp: clampNumber(state.current, 0, max), max } : null];
}

/**
 * Build a mob's creatures. With a fixed hpPerCreature everyone gets that maximum, less damage already taken.
 * With null, entries keep their own HP and the rest are rolled.
 */
export async function buildCreatures(entries, { count, hpPerCreature, sourceActor })
{
    const known = entries.filter(Boolean).slice(0, count);
    const missing = count - known.length;
    if (hpPerCreature !== null)
    {
        return [
            ...known.map(({ hp, max }) => ({
                hp: clampNumber(hpPerCreature - (max - hp), hp > 0 ? 1 : 0, hpPerCreature),
                max: hpPerCreature
            })),
            ...Array.from({ length: missing }, () => ({ hp: hpPerCreature, max: hpPerCreature }))
        ];
    }

    const rolled = await rollCreatureHP(sourceActor, missing);
    return [...known.map((creature) => ({ ...creature })), ...rolled.map((hp) => ({ hp, max: hp }))];
}

/** Does the game system roll this monster's HP when its token is placed? */
export function systemRollsHP(actor)
{
    const adapter = getSystemAdapter();
    return Boolean(adapter.getHPFormula(actor)) && Boolean(adapter.rollsHP?.(actor));
}

async function rollCreatureHP(actor, count)
{
    const adapter = getSystemAdapter();
    const formula = adapter.getHPFormula(actor);
    if (formula && count > 0)
    {
        try
        {
            const data = actor.getRollData?.() ?? {};
            const highest = new Roll(formula, data).evaluateSync({ maximize: true }).total;
            const lowestAllowed = Math.max(Math.floor(highest * (adapter.getMinimumHPPercent?.() ?? 0) / 100), 1);
            const results = [];
            for (let index = 0; index < count; index++)
            {
                const roll = await new Roll(formula, data).evaluate();
                results.push(Math.max(Math.floor(roll.total), lowestAllowed));
            }
            return results;
        }
        catch (error)
        {
            console.warn(`${MODULE_ID} | Could not roll HP formula "${formula}" for ${actor.name}`, error);
        }
    }
    return Array.from({ length: count }, () => getDefaultHPPerCreature(actor));
}
