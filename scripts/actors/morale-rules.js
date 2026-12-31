/**
 * Work out which morale roll an actor's stored value calls for.
 *
 * Systems store morale as numbers or as free text ("65%", "Steady (11-12)", ""), so the scale is read from the value:
 * percentages and anything above 20 roll d100, 13-20 rolls 2d10, and lower values use the adapter's low-score dice.
 * All of them pass at or under the target.
 */
export function resolveMoraleCheck(rawValue, { hitDice = null, percentileByDefault = false, lowScoreFormula = "2d6" } = {})
{
    const text = String(rawValue ?? "").trim();
    const score = Number(text.match(/\d+(?:\.\d+)?/)?.[0] ?? Number.NaN);

    // A blank or zero score means "not set".
    if (!Number.isFinite(score) || score <= 0)
    {
        if (!percentileByDefault) return { formula: "2d6", target: 7, label: "7" };
        // OSRIC: 50% + 5% per Hit Die.
        return percentile(50 + (5 * (hitDice ?? 1)));
    }

    if (text.includes("%") || score > 20) return percentile(score);
    if (score > 12) return { formula: "2d10", target: score, label: String(score) };

    const target = Math.max(score, 2);
    return { formula: lowScoreFormula, target, label: String(target) };
}

function percentile(score)
{
    return { formula: "1d100", target: score, label: `${score}%` };
}

/** Leading whole number of a Hit Dice value: "8+1" is 8, "1-1" is 1. */
export function parseHitDice(value)
{
    const hitDice = Number.parseInt(value ?? "", 10);
    return Number.isFinite(hitDice) ? hitDice : null;
}
