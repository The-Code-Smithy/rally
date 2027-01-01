import { clampNumber, getInputValue } from "../core/helpers.js";
import { formatGroupName, getDefaultHPPerCreature, getGroupFlags, isGroupActor, parseCustomName } from "../actors/group-model.js";
import { getNextMobLabel } from "../actors/group-library.js";
import { buildCreatures, systemRollsHP } from "../actors/mob-hp.js";
import { getSystemAdapter } from "../systems/system-adapter.js";
import { createPartyProxyGroupFromActors } from "../actors/pc-group.js";
import { t, tf } from "../core/text.js";
import { getActorFolderOptions, getCreateDialogStatConfig, parseOptionalNumericInput, parseSplitCounts, resolveFolderChoice, suggestSplitCounts, validateCreatureInputs } from "./group-ui-data-utils.js";
import { getDialogContentRoot, getNamedInput, isCheckboxChecked, isLikelyPlayerCharacter, openDialogCompat, renderRallyTemplate } from "./group-ui-dialog-utils.js";
import { createGroupActor, splitGroupActor } from "./group-ui-actors.js";

export async function openCreateGroupDialog(actor)
{
    const defaultHP = getDefaultHPPerCreature(actor);
    const hpFormula = getSystemAdapter().getHPFormula(actor);
    const label = getNextMobLabel(actor.name);
    const labelledName = `${actor.name} ${label}`;
    const defaultName = formatGroupName(labelledName, 2);
    const folderOptions = getActorFolderOptions();
    const createStats = getCreateDialogStatConfig(actor);
    const content = await renderRallyTemplate("dialog-create-group", {
        sourceActorName: actor.name,
        defaultGroupName: defaultName,
        defaultHP: systemRollsHP(actor) ? "" : defaultHP,
        hpRequired: !hpFormula,
        hpNote: hpFormula ? tf("RALLY.DialogHPRollNote", { formula: hpFormula }) : "",
        folderOptions,
        showMoraleField: createStats.showMoraleField,
        defaultMorale: createStats.defaultMorale,
        showArmorClassField: createStats.showArmorClassField,
        defaultArmorClass: createStats.defaultArmorClass
    });

    return openDialogCompat({
        title: t("RALLY.ContextCreateGroup"),
        content,
        buttons: {
            create: {
                icon: "<i class=\"fas fa-check\"></i>",
                label: t("RALLY.ButtonCreate"),
                callback: async (html) =>
                {
                    const groupName = String(getInputValue(html, "groupName") ?? "").trim();
                    const creatureCount = Number(getInputValue(html, "creatureCount"));
                    const typedHP = parseOptionalNumericInput(getInputValue(html, "hpPerCreature"));
                    const hpPerCreature = typedHP ?? (hpFormula ? null : defaultHP);
                    if (!validateCreatureInputs(creatureCount, hpPerCreature)) return;
                    const moraleValue = createStats.showMoraleField
                        ? parseOptionalNumericInput(getInputValue(html, "morale"))
                        : null;
                    const armorClassValue = createStats.showArmorClassField
                        ? parseOptionalNumericInput(getInputValue(html, "armorClass"))
                        : null;

                    const creatures = await buildCreatures([], { count: creatureCount, hpPerCreature, sourceActor: actor });
                    await createGroupActor(actor, {
                        groupName: parseCustomName(groupName, actor.name, label),
                        folderId: await resolveFolderChoice(getInputValue(html, "targetFolder")),
                        creatures,
                        hpRolled: hpPerCreature === null,
                        moralePath: createStats.moralePath,
                        moraleValue,
                        armorClassPath: createStats.armorClassPath,
                        armorClassValue
                    });
                }
            },
            cancel: {
                icon: "<i class=\"fas fa-times\"></i>",
                label: t("RALLY.ButtonCancel")
            }
        },
        default: "create",
        render: (html) =>
        {
            const root = getDialogContentRoot(html);
            const nameInput = getNamedInput(root, "groupName");
            const countInput = getNamedInput(root, "creatureCount");
            if (!(nameInput instanceof HTMLInputElement) || !(countInput instanceof HTMLInputElement)) return;
            let nameDirty = false;

            nameInput.addEventListener("input", () =>
            {
                nameDirty = true;
            });

            countInput.addEventListener("change", () =>
            {
                if (nameDirty) return;
                const count = Math.max(Number(countInput.value) || 1, 1);
                nameInput.value = formatGroupName(labelledName, count);
            });

            countInput.focus();
        }
    });
}

export async function openCreatePartyGroupFromActorsDialog(seedActor = null, preselectedActorIds = null)
{
    const preselectedSet = new Set(
        Array.isArray(preselectedActorIds)
            ? preselectedActorIds.map((id) => String(id ?? "")).filter(Boolean)
            : []
    );

    const allActors = Array.from(game.actors?.contents ?? [])
        .filter((actor) => actor instanceof Actor)
        .filter((actor) => !isGroupActor(actor))
        .sort((left, right) => String(left.name ?? "").localeCompare(String(right.name ?? "")));

    if (allActors.length < 2)
    {
        ui.notifications?.warn(t("RALLY.Errors.InvalidPartyActorSelectionCount"));
        return null;
    }

    const actorRows = allActors.map((actor) =>
    {
        const actorName = String(actor.name ?? "-");
        const escapedName = foundry.utils.escapeHTML(actorName);
        const escapedType = foundry.utils.escapeHTML(String(actor.type ?? ""));
        const isPlayerCharacter = isLikelyPlayerCharacter(actor);
        const isNonPlayerCharacter = !isPlayerCharacter;
        const shouldCheck = preselectedSet.has(String(actor.id ?? "")) || seedActor?.id === actor.id;
        const checked = shouldCheck ? " checked" : "";
        return `
            <label class="rally-party-actor-option" data-ag="party-actor-option" data-actor-name="${foundry.utils.escapeHTML(actorName.toLowerCase())}" data-actor-type="${escapedType.toLowerCase()}" data-actor-is-pc="${isPlayerCharacter ? "1" : "0"}" data-actor-is-npc="${isNonPlayerCharacter ? "1" : "0"}">
                <input type="checkbox" name="memberActorIds" value="${actor.id}"${checked}>
                <span class="rally-party-actor-name">${escapedName}</span>
                <small class="rally-party-actor-type">(${escapedType || "actor"})</small>
            </label>
        `;
    }).join("");

    const defaultSelectedCount = allActors.reduce((count, actor) =>
    {
        const isSelected = preselectedSet.has(String(actor.id ?? "")) || seedActor?.id === actor.id;
        return isSelected ? count + 1 : count;
    }, 0);
    const defaultGroupName = tf("RALLY.DialogPartyGroupDefaultName", {
        count: Math.max(defaultSelectedCount, 2)
    });

    const content = `
        <form class="rally-dialog rally-token-dialog rally-party-actors-dialog">
            <div class="form-group">
                <label>${t("RALLY.DialogGroupName")}</label>
                <input data-ag="create-party-group-name" type="text" name="groupName" value="${foundry.utils.escapeHTML(defaultGroupName)}" required>
            </div>
            <div class="form-group">
                <label>${t("RALLY.DialogPartyActorSearch")}</label>
                <input data-ag="party-actor-filter" type="text" autocomplete="off" placeholder="${foundry.utils.escapeHTML(t("RALLY.DialogPartyActorSearchPlaceholder"))}">
            </div>
            <div class="form-group rally-checkbox-group rally-party-filter-options">
                <label>
                    <input data-ag="party-filter-pc" type="checkbox" name="showOnlyPlayerCharacters">
                    ${t("RALLY.DialogPartyFilterOnlyPlayerCharacters")}
                </label>
                <label>
                    <input data-ag="party-filter-npc" type="checkbox" name="showOnlyNonPlayerCharacters">
                    ${t("RALLY.DialogPartyFilterOnlyNonPlayerCharacters")}
                </label>
            </div>
            <div class="form-group rally-checkbox-group">
                <label>
                    <input data-ag="create-party-place-token" type="checkbox" name="placeTokenOnScene">
                    ${t("RALLY.DialogPlacePartyTokenOnScene")}
                </label>
            </div>
            <div class="rally-party-actor-list" data-ag="party-actor-list">
                ${actorRows}
            </div>
        </form>
    `;

    return openDialogCompat({
        title: t("RALLY.ContextCreatePartyGroup"),
        content,
        buttons: {
            create: {
                icon: "<i class=\"fas fa-check\"></i>",
                label: t("RALLY.ButtonCreate"),
                callback: async (html) =>
                {
                    const groupName = String(getInputValue(html, "groupName") ?? "").trim();
                    const placeTokenOnScene = isCheckboxChecked(html, "placeTokenOnScene");

                    const root = html instanceof HTMLElement ? html : html?.[0];
                    const selectedIds = Array.from(root?.querySelectorAll?.("input[name='memberActorIds']:checked") ?? [])
                        .map((input) => String(input.value ?? ""))
                        .filter(Boolean);
                    const selectedActors = selectedIds
                        .map((id) => game.actors?.get(id))
                        .filter((actor) => actor instanceof Actor && !isGroupActor(actor));

                    if (selectedActors.length < 2)
                    {
                        ui.notifications?.warn(t("RALLY.Errors.InvalidPartyActorSelectionCount"));
                        return;
                    }

                    await createPartyProxyGroupFromActors(selectedActors, {
                        groupName,
                        placeTokenOnScene
                    });
                }
            },
            cancel: {
                icon: "<i class=\"fas fa-times\"></i>",
                label: t("RALLY.ButtonCancel")
            }
        },
        default: "create",
        render: (html) =>
        {
            const root = html instanceof HTMLElement ? html : html?.[0];
            const searchInput = root?.querySelector?.("[data-ag='party-actor-filter']");
            const playerCharacterFilter = root?.querySelector?.("[data-ag='party-filter-pc']");
            const nonPlayerCharacterFilter = root?.querySelector?.("[data-ag='party-filter-npc']");
            if (!(searchInput instanceof HTMLInputElement)) return;
            if (!(playerCharacterFilter instanceof HTMLInputElement)) return;
            if (!(nonPlayerCharacterFilter instanceof HTMLInputElement)) return;

            const applyFilter = () =>
            {
                const query = String(searchInput.value ?? "").trim().toLowerCase();
                const showOnlyPlayerCharacters = playerCharacterFilter.checked;
                const showOnlyNonPlayerCharacters = nonPlayerCharacterFilter.checked;
                const rows = Array.from(root.querySelectorAll("[data-ag='party-actor-option']"));
                for (const row of rows)
                {
                    const name = String(row.getAttribute("data-actor-name") ?? "");
                    const type = String(row.getAttribute("data-actor-type") ?? "");
                    const isPlayerCharacter = row.getAttribute("data-actor-is-pc") === "1";
                    const isNonPlayerCharacter = row.getAttribute("data-actor-is-npc") === "1";
                    const matchesQuery = !query || name.includes(query) || type.includes(query);

                    let matchesTypeFilter = true;
                    if (showOnlyPlayerCharacters || showOnlyNonPlayerCharacters)
                    {
                        matchesTypeFilter = (showOnlyPlayerCharacters && isPlayerCharacter)
                            || (showOnlyNonPlayerCharacters && isNonPlayerCharacter);
                    }

                    row.style.display = (matchesQuery && matchesTypeFilter) ? "" : "none";
                }
            };

            searchInput.addEventListener("input", applyFilter);
            playerCharacterFilter.addEventListener("change", applyFilter);
            nonPlayerCharacterFilter.addEventListener("change", applyFilter);
            applyFilter();
        }
    });
}

export async function openSplitGroupDialog(groupActor, options = {})
{
    const flags = getGroupFlags(groupActor);
    const totalCount = Math.max(Number(flags.remainingCount) || 0, 0);
    if (totalCount <= 1)
    {
        ui.notifications?.warn(t("RALLY.Errors.InvalidSplitGroupCount"));
        return null;
    }

    const defaultGroups = 2;
    const defaultCounts = suggestSplitCounts(totalCount, defaultGroups);
    const splitCountsHint = tf("RALLY.DialogSplitCountsHint", { total: totalCount, example: defaultCounts });
    const content = await renderRallyTemplate("dialog-split-group", {
        sourceActorName: groupActor.name,
        totalCount,
        defaultGroups,
        defaultCounts,
        splitCountsHint
    });

    return openDialogCompat({
        title: t("RALLY.ContextSplitGroup"),
        content,
        buttons: {
            split: {
                icon: "<i class=\"fas fa-code-branch\"></i>",
                label: t("RALLY.ButtonSplit"),
                callback: async (html) =>
                {
                    const splitGroupCount = Number(getInputValue(html, "splitGroupCount"));
                    const splitIndividuals = isCheckboxChecked(html, "splitIndividuals");
                    const splitCountsRaw = String(getInputValue(html, "splitCounts") ?? "");
                    const splitCounts = splitIndividuals
                        ? Array.from({ length: totalCount }, () => 1)
                        : parseSplitCounts(splitCountsRaw);
                    const expectedGroupCount = splitIndividuals ? totalCount : splitGroupCount;

                    if (!Number.isInteger(expectedGroupCount) || expectedGroupCount < 2 || expectedGroupCount > totalCount)
                    {
                        ui.notifications?.error(t("RALLY.Errors.InvalidSplitGroupCount"));
                        return;
                    }
                    if (!splitCounts.every((value) => Number.isInteger(value) && value > 0))
                    {
                        ui.notifications?.error(t("RALLY.Errors.InvalidSplitCountsFormat"));
                        return;
                    }
                    if (splitCounts.length !== expectedGroupCount)
                    {
                        ui.notifications?.error(t("RALLY.Errors.InvalidSplitCountsLength"));
                        return;
                    }

                    const totalRequested = splitCounts.reduce((sum, value) => sum + value, 0);
                    if (totalRequested !== totalCount)
                    {
                        ui.notifications?.error(tf("RALLY.Errors.InvalidSplitCountsTotal", {
                            total: totalCount
                        }));
                        return;
                    }

                    await splitGroupActor(groupActor, splitCounts, options);
                }
            },
            cancel: {
                icon: "<i class=\"fas fa-times\"></i>",
                label: t("RALLY.ButtonCancel")
            }
        },
        default: "split",
        render: (html) =>
        {
            const root = getDialogContentRoot(html);
            const inputCount = getNamedInput(root, "splitGroupCount");
            const inputCounts = getNamedInput(root, "splitCounts");
            const inputSplitIndividuals = getNamedInput(root, "splitIndividuals");
            if (!(inputCount instanceof HTMLInputElement)
                || !(inputCounts instanceof HTMLInputElement)
                || !(inputSplitIndividuals instanceof HTMLInputElement)) return;

            const setIndividualsMode = (isIndividuals) =>
            {
                if (isIndividuals)
                {
                    inputCount.value = String(totalCount);
                    inputCounts.value = Array.from({ length: totalCount }, () => 1).join(", ");
                    inputCount.disabled = true;
                    inputCounts.disabled = true;
                    return;
                }

                inputCount.disabled = false;
                inputCounts.disabled = false;
                const requestedGroups = Number(inputCount.value) || defaultGroups;
                const normalizedGroups = clampNumber(Math.round(requestedGroups), 2, totalCount);
                inputCount.value = String(normalizedGroups);
                inputCounts.value = suggestSplitCounts(totalCount, normalizedGroups);
            };

            inputCount.addEventListener("change", () =>
            {
                if (inputSplitIndividuals.checked) return;
                const requestedGroups = Number(inputCount.value) || defaultGroups;
                const normalizedGroups = clampNumber(Math.round(requestedGroups), 2, totalCount);
                inputCount.value = String(normalizedGroups);
                inputCounts.value = suggestSplitCounts(totalCount, normalizedGroups);
            });

            inputSplitIndividuals.addEventListener("change", () =>
            {
                setIndividualsMode(inputSplitIndividuals.checked);
            });

            setIndividualsMode(false);
            inputCount.focus();
        }
    });
}

export async function showQuickStartPrompt()
{
    const content = await renderRallyTemplate("help-quick-start-prompt");

    openDialogCompat({
        title: t("RALLY.HelpPromptTitle"),
        content,
        buttons: {
            show: {
                icon: "<i class=\"fas fa-book-open\"></i>",
                label: t("RALLY.HelpPromptShow"),
                callback: async () => showQuickStartGuide()
            },
            close: {
                icon: "<i class=\"fas fa-check\"></i>",
                label: t("RALLY.HelpPromptDismiss")
            }
        },
        default: "show"
    });
}

export async function showQuickStartGuide()
{
    const content = await renderRallyTemplate("help-quick-start-guide");

    openDialogCompat({
        title: t("RALLY.HelpGuideTitle"),
        content,
        buttons: {
            close: {
                icon: "<i class=\"fas fa-check\"></i>",
                label: t("RALLY.ButtonClose")
            }
        },
        default: "close"
    });
}

