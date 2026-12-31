import { getSystemAdapter } from "../systems/system-adapter.js";
import { ensureGroupFolder, getGroupFolder } from "../actors/group-library.js";
import { getMoraleCheck } from "../actors/group-model.js";
import { t } from "../core/text.js";

export function getCreateDialogStatConfig(actor)
{
    const adapter = getSystemAdapter();
    const moralePath = resolveFirstNumericPath(actor, adapter.moralePathCandidates);
    const armorClassPath = resolveFirstNumericPath(actor, adapter.acPathCandidates);

    return {
        showMoraleField: Boolean(moralePath),
        moralePath,
        defaultMorale: getMoraleCheck(actor).target,
        showArmorClassField: Boolean(armorClassPath),
        armorClassPath,
        defaultArmorClass: resolveNumericValue(actor, armorClassPath, adapter.defaultArmorClassValue ?? 10)
    };
}

export function resolveFirstNumericPath(actor, candidatePaths)
{
    if (!actor || !Array.isArray(candidatePaths)) return null;

    for (const path of candidatePaths)
    {
        const value = foundry.utils.getProperty(actor, path);
        if (Number.isFinite(parseNumericLike(value))) return path;
    }

    return null;
}

function resolveNumericValue(actor, path, fallback)
{
    if (path)
    {
        const value = parseNumericLike(foundry.utils.getProperty(actor, path));
        if (Number.isFinite(value)) return value;
    }

    return parseNumericLike(fallback);
}

export function parseOptionalNumericInput(value)
{
    if (value === null || value === undefined) return null;
    const trimmed = String(value).trim();
    if (!trimmed) return null;

    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
}

export function applyOptionalActorNumericOverride(target, path, value)
{
    if (!path) return;
    if (!Number.isFinite(Number(value))) return;
    foundry.utils.setProperty(target, path, Number(value));
}

function parseNumericLike(value)
{
    const direct = Number(value);
    if (Number.isFinite(direct)) return direct;

    const raw = String(value ?? "").trim();
    const match = raw.match(/-?\d+(?:\.\d+)?/);
    if (!match) return Number.NaN;

    const parsed = Number(match[0]);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
}

const NEW_GROUP_FOLDER = "rally-new-folder";

export function getActorFolderOptions()
{
    const defaultFolderId = getGroupFolder()?.id ?? NEW_GROUP_FOLDER;
    const options = [{
        id: "",
        label: t("RALLY.DialogFolderRoot"),
        selected: false
    }];
    if (defaultFolderId === NEW_GROUP_FOLDER)
    {
        options.push({ id: NEW_GROUP_FOLDER, label: t("RALLY.DialogNewGroupFolder"), selected: true });
    }

    const folders = (game.folders?.filter((folder) => folder.type === "Actor") ?? [])
        .slice()
        .sort((a, b) =>
        {
            const bySort = (Number(a.sort) || 0) - (Number(b.sort) || 0);
            if (bySort !== 0) return bySort;
            return String(a.name ?? "").localeCompare(String(b.name ?? ""));
        });

    for (const folder of folders)
    {
        const folderId = String(folder.id ?? "");
        const depth = Math.max((Number(folder.depth) || 1) - 1, 0);
        const indent = depth > 0 ? `${"- ".repeat(depth)}` : "";
        const label = `${indent}${folder.name}`;
        const selected = folderId === String(defaultFolderId ?? "");
        options.push({ id: folderId, label, selected });
    }

    return options;
}

/** The chosen folder's ID, making the group folder first if that was the choice. */
export async function resolveFolderChoice(value)
{
    return value === NEW_GROUP_FOLDER ? (await ensureGroupFolder()).id : getFolderIdFromInput(value);
}

function getFolderIdFromInput(value)
{
    const folderId = String(value ?? "").trim();
    return folderId.length > 0 ? folderId : null;
}

export function parseSplitCounts(value)
{
    return String(value ?? "")
        .split(/[\s,]+/)
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
        .map((part) => Number(part));
}

export function suggestSplitCounts(total, groups)
{
    const groupCount = Math.max(Number(groups) || 2, 2);
    const baseCount = Math.floor(total / groupCount);
    let remainder = total % groupCount;
    const values = [];

    for (let index = 0; index < groupCount; index++)
    {
        const bonus = remainder > 0 ? 1 : 0;
        values.push(baseCount + bonus);
        if (remainder > 0) remainder -= 1;
    }

    return values.join(", ");
}

/** Check the count and HP typed into a create dialog. A null hpPerCreature means "rolled". */
export function validateCreatureInputs(creatureCount, hpPerCreature)
{
    if (!Number.isInteger(creatureCount) || creatureCount < 1)
    {
        ui.notifications?.error(t("RALLY.Errors.InvalidCreatureCount"));
        return false;
    }
    if (hpPerCreature !== null && !(Number.isFinite(hpPerCreature) && hpPerCreature >= 1))
    {
        ui.notifications?.error(t("RALLY.Errors.InvalidHPPerCreature"));
        return false;
    }
    return true;
}
