import { clampNumber, getInputValue, getRootElement } from "../core/helpers.js";
import { canPlaceAsCreatures, placeMobsAndCreatures } from "../actors/creature-tokens.js";
import { deleteReplacedMobs, getNextMobLabel } from "../actors/group-library.js";
import { formatGroupName, getDefaultHPPerCreature, getGroupFlags, getSourceActorId, isGroupActor, isPartyProxyGroupActor, numberCustomName, parseCustomName } from "../actors/group-model.js";
import { buildCreatures, getActorCreatures, systemRollsHP } from "../actors/mob-hp.js";
import { getSystemAdapter } from "../systems/system-adapter.js";
import { createPartyProxyGroupActor, splitPartyProxyGroupActor } from "../actors/pc-group.js";
import { createGroupActor } from "./group-ui-actors.js";
import { openSplitGroupDialog } from "./group-ui-dialogs.js";
import { getActorFolderOptions, getCreateDialogStatConfig, parseOptionalNumericInput, parseSplitCounts, resolveFolderChoice, suggestSplitCounts, validateCreatureInputs } from "./group-ui-data-utils.js";
import { getDialogContentRoot, getNamedInput, isCheckboxChecked, openDialogCompat, renderRallyTemplate } from "./group-ui-dialog-utils.js";
import { t, tf } from "../core/text.js";

export function injectTokenHudGroupAction(token, html)
{
    if (!game.user?.isGM) return;
    const root = getRootElement(html);
    if (!root) return;

    const existingCreate = root.querySelector(".control-icon.rally-create-group");
    if (existingCreate) existingCreate.remove();
    const existingSplit = root.querySelector(".control-icon.rally-split-group");
    if (existingSplit) existingSplit.remove();
    const existingCreateParty = root.querySelector(".control-icon.rally-create-party-group");
    if (existingCreateParty) existingCreateParty.remove();
    const existingSplitParty = root.querySelector(".control-icon.rally-split-party-group");
    if (existingSplitParty) existingSplitParty.remove();

    const host = root.querySelector(".col.right") ?? root.querySelector(".right") ?? root;

    const selection = getSelectedTokenGroupingData(token);
    if (selection)
    {
        const createButton = createTokenHudControlButton({
            cssClass: "rally-create-group",
            action: "rally-create-group",
            title: t("RALLY.HudCreateGroupFromSelection"),
            iconClass: "fa-skull",
            label: t("RALLY.HudLabelMob"),
            kind: "mob",
            onClick: async (event) =>
            {
                event.preventDefault();
                event.stopPropagation();
                await openCreateGroupFromTokensDialog(selection.tokens, selection.sourceActor, token, selection.totalCreatureCount);
            }
        });

        host.prepend(createButton);
    }

    const partySelection = getSelectedPartyTokenGroupingData(token);
    if (partySelection)
    {
        const createPartyButton = createTokenHudControlButton({
            cssClass: "rally-create-party-group",
            action: "rally-create-party-group",
            title: t("RALLY.HudCreatePartyGroupFromSelection"),
            iconClass: "fa-users",
            label: t("RALLY.HudLabelParty"),
            kind: "party",
            onClick: async (event) =>
            {
                event.preventDefault();
                event.stopPropagation();
                await openCreatePartyGroupDialog(partySelection.tokens, token);
            }
        });

        host.prepend(createPartyButton);
    }

    const splitData = getSplitTokenGroupingData(token);
    if (splitData)
    {
        const splitButton = createTokenHudControlButton({
            cssClass: "rally-split-group",
            action: "rally-split-group",
            title: t("RALLY.HudSplitGroupFromToken"),
            iconClass: "fa-code-branch",
            label: t("RALLY.HudLabelSplitMob"),
            kind: "mob",
            onClick: async (event) =>
            {
                event.preventDefault();
                event.stopPropagation();
                await openSplitGroupDialog(splitData.groupActor, {
                    referenceToken: token
                });
            }
        });

        host.prepend(splitButton);
    }

    const partySplitData = getSplitPartyTokenGroupingData(token);
    if (partySplitData)
    {
        const splitPartyButton = createTokenHudControlButton({
            cssClass: "rally-split-party-group",
            action: "rally-split-party-group",
            title: t("RALLY.HudSplitPartyGroupFromToken"),
            iconClass: "fa-code-branch",
            label: t("RALLY.HudLabelSplitParty"),
            kind: "party",
            onClick: async (event) =>
            {
                event.preventDefault();
                event.stopPropagation();
                await splitPartyProxyGroupActor(partySplitData.groupActor, token);
            }
        });

        host.prepend(splitPartyButton);
    }
}

function createTokenHudControlButton({ cssClass, action, title, iconClass, label, kind, onClick })
{
    const button = document.createElement("button");
    button.type = "button";
    button.classList.add("control-icon", "rally-hud-button", `rally-hud-button--${kind}`, cssClass);
    button.dataset.action = action;
    button.dataset.tooltip = "";
    button.ariaLabel = title;
    button.innerHTML = `<i class="fa-solid ${iconClass}" inert></i><span class="rally-hud-label">${label}</span>`;

    button.addEventListener("click", async (event) =>
    {
        if (typeof onClick === "function")
        {
            await onClick(event);
        }
    });

    return button;
}

function getSplitTokenGroupingData(token)
{
    const groupActor = token?.actor;
    if (!(groupActor instanceof Actor)) return null;
    if (!isGroupActor(groupActor)) return null;
    if (isPartyProxyGroupActor(groupActor)) return null;

    const flags = getGroupFlags(groupActor);
    const remainingCount = Number(flags.remainingCount) || 0;
    if (remainingCount <= 1) return null;

    return { groupActor };
}

function getSplitPartyTokenGroupingData(token)
{
    const groupActor = token?.actor;
    if (!(groupActor instanceof Actor)) return null;
    if (!isPartyProxyGroupActor(groupActor)) return null;

    const flags = getGroupFlags(groupActor);
    const members = Array.isArray(flags.memberTokens) ? flags.memberTokens : [];
    if (members.length <= 1) return null;

    return { groupActor };
}

async function openCreateGroupFromTokensDialog(selectedTokens, sourceActor, referenceToken, initialCreatureCount)
{
    const tokenCount = selectedTokens.length;
    if (tokenCount < 2)
    {
        ui.notifications?.warn(t("RALLY.Errors.InvalidTokenSelectionCount"));
        return null;
    }

    const defaultCreatureCount = Math.max(Number(initialCreatureCount) || tokenCount, 1);
    const selectedActors = selectedTokens.map((entry) => entry.actor);
    const readSelection = () => selectedActors.flatMap((actor) => getActorCreatures(actor, { isPlaced: true }));
    const knownHP = readSelection().filter(Boolean).map((creature) => creature.max);
    const averageHP = knownHP.length > 0
        ? Math.ceil(knownHP.reduce((total, value) => total + value, 0) / knownHP.length)
        : getDefaultHPPerCreature(sourceActor);
    // A blank HP field keeps each creature's own HP, so start blank whenever they can differ.
    const hpFormula = getSystemAdapter().getHPFormula(sourceActor);
    const startRolled = systemRollsHP(sourceActor)
        || selectedActors.some((actor) => getGroupFlags(actor).hpRolled)
        || new Set(knownHP).size > 1;
    const label = getNextMobLabel(sourceActor.name);
    const labelledName = `${sourceActor.name} ${label}`;
    const defaultName = formatGroupName(labelledName, defaultCreatureCount);
    const defaultGroupCount = 1;
    const folderOptions = getActorFolderOptions();
    const createStats = getCreateDialogStatConfig(sourceActor);
    const getCountsHint = (total) => tf("RALLY.DialogCreateCountsHint", { total, example: suggestSplitCounts(total, 2) });
    const content = await renderRallyTemplate("dialog-create-group-from-tokens", {
        sourceActorName: sourceActor.name,
        defaultGroupName: defaultName,
        tokenCount,
        defaultCreatureCount,
        defaultGroupCount,
        defaultHP: startRolled ? "" : averageHP,
        hpPlaceholder: hpFormula ? "Rolled" : "Varies",
        hpNote: hpFormula
            ? tf("RALLY.DialogHPRollSelectedNote", { formula: hpFormula })
            : tf("RALLY.DialogHPKeepSelectedNote", { hp: averageHP }),
        maxResultGroupCount: defaultCreatureCount,
        createCountsHint: getCountsHint(defaultCreatureCount),
        folderOptions,
        showMoraleField: createStats.showMoraleField,
        defaultMorale: createStats.defaultMorale,
        showArmorClassField: createStats.showArmorClassField,
        defaultArmorClass: createStats.defaultArmorClass
    });

    return openDialogCompat({
        title: t("RALLY.HudCreateGroupFromSelection"),
        content,
        buttons: {
            create: {
                icon: "<i class=\"fas fa-check\"></i>",
                label: t("RALLY.ButtonCreate"),
                callback: async (html) =>
                {
                    const groupName = String(getInputValue(html, "groupName") ?? "").trim();
                    const creatureCount = Number(getInputValue(html, "creatureCount"));
                    const resultGroupCount = Number(getInputValue(html, "resultGroupCount"));
                    const groupCountsRaw = String(getInputValue(html, "groupCounts") ?? "");
                    const hpPerCreature = parseOptionalNumericInput(getInputValue(html, "hpPerCreature"));
                    if (!validateCreatureInputs(creatureCount, hpPerCreature)) return;
                    const replaceSelectedTokens = isCheckboxChecked(html, "replaceSelectedTokens");
                    const moraleValue = createStats.showMoraleField
                        ? parseOptionalNumericInput(getInputValue(html, "morale"))
                        : null;
                    const armorClassValue = createStats.showArmorClassField
                        ? parseOptionalNumericInput(getInputValue(html, "armorClass"))
                        : null;

                    if (!Number.isInteger(resultGroupCount) || resultGroupCount < 1 || resultGroupCount > creatureCount)
                    {
                        ui.notifications?.error(t("RALLY.Errors.InvalidSplitGroupCount"));
                        return;
                    }

                    let requestedCounts = [creatureCount];
                    if (resultGroupCount > 1)
                    {
                        const parsedCounts = parseSplitCounts(groupCountsRaw);
                        if (!parsedCounts.every((value) => Number.isInteger(value) && value > 0))
                        {
                            ui.notifications?.error(t("RALLY.Errors.InvalidSplitCountsFormat"));
                            return;
                        }
                        if (parsedCounts.length !== resultGroupCount)
                        {
                            ui.notifications?.error(t("RALLY.Errors.InvalidSplitCountsLength"));
                            return;
                        }

                        const requestedTotal = parsedCounts.reduce((sum, value) => sum + value, 0);
                        if (requestedTotal !== creatureCount)
                        {
                            ui.notifications?.error(tf("RALLY.Errors.InvalidSplitCountsTotal", {
                                total: creatureCount
                            }));
                            return;
                        }

                        requestedCounts = parsedCounts;
                    }

                    const creatures = await buildCreatures(readSelection(), {
                        count: creatureCount,
                        hpPerCreature,
                        sourceActor
                    });

                    const customName = parseCustomName(groupName, sourceActor.name, label);
                    const folderId = await resolveFolderChoice(getInputValue(html, "targetFolder"));
                    // A group of one goes on the map as an ordinary creature, without an actor of its own.
                    const singlesAsTokens = replaceSelectedTokens && Boolean(canvas?.scene) && canPlaceAsCreatures(sourceActor);
                    const singles = [];
                    const createdActors = [];
                    for (let index = 0; index < requestedCounts.length; index++)
                    {
                        const count = requestedCounts[index];
                        if (count === 1 && singlesAsTokens)
                        {
                            singles.push(...creatures.splice(0, 1));
                            continue;
                        }
                        const createdActor = await createGroupActor(sourceActor, {
                            groupName: numberCustomName(customName, index),
                            folderId,
                            creatures: creatures.splice(0, count),
                            hpRolled: hpPerCreature === null,
                            moralePath: createStats.moralePath,
                            moraleValue,
                            armorClassPath: createStats.armorClassPath,
                            armorClassValue,
                            renderSheet: false,
                            notify: false
                        });
                        if (createdActor) createdActors.push(createdActor);
                    }

                    if (createdActors.length + singles.length === 0) return;

                    ui.notifications?.info(tf("RALLY.Notifications.GroupsCreatedFromTokens", {
                        groups: requestedCounts.length,
                        count: selectedTokens.length
                    }));

                    if (!replaceSelectedTokens) return;
                    const changes = {};
                    if (moraleValue !== null) changes[createStats.moralePath] = moraleValue;
                    if (armorClassValue !== null) changes[createStats.armorClassPath] = armorClassValue;
                    await replaceSelectedTokensWithGroups(selectedTokens, referenceToken, {
                        mobActors: createdActors,
                        creatures: singles,
                        sourceActor,
                        baseName: customName || sourceActor.name,
                        changes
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
            const resultGroupCountInput = getNamedInput(root, "resultGroupCount");
            const groupCountsInput = getNamedInput(root, "groupCounts");
            if (!(nameInput instanceof HTMLInputElement)
                || !(countInput instanceof HTMLInputElement)
                || !(resultGroupCountInput instanceof HTMLInputElement)
                || !(groupCountsInput instanceof HTMLInputElement)) return;
            let nameDirty = false;

            nameInput.addEventListener("input", () =>
            {
                nameDirty = true;
            });

            const refreshGroupCounts = () =>
            {
                const total = Math.max(Number(countInput.value) || 1, 1);
                const hint = root.querySelector("[data-ag='create-counts-hint']");
                if (hint) hint.textContent = getCountsHint(total);
                const requestedGroups = Math.max(Number(resultGroupCountInput.value) || 1, 1);
                const normalizedGroups = clampNumber(Math.round(requestedGroups), 1, total);
                resultGroupCountInput.value = String(normalizedGroups);
                if (normalizedGroups <= 1)
                {
                    groupCountsInput.value = String(total);
                    return;
                }

                groupCountsInput.value = suggestSplitCounts(total, normalizedGroups);
            };

            countInput.addEventListener("change", () =>
            {
                const count = Math.max(Number(countInput.value) || 1, 1);
                if (!nameDirty)
                {
                    nameInput.value = formatGroupName(labelledName, count);
                }
                refreshGroupCounts();
            });

            resultGroupCountInput.addEventListener("change", () =>
            {
                refreshGroupCounts();
            });

            refreshGroupCounts();
            countInput.focus();
        }
    });
}

async function openCreatePartyGroupDialog(selectedTokens, referenceToken)
{
    const tokenCount = Array.isArray(selectedTokens) ? selectedTokens.length : 0;
    if (tokenCount < 2)
    {
        ui.notifications?.warn(t("RALLY.Errors.InvalidTokenSelectionCount"));
        return null;
    }

    const defaultGroupName = tf("RALLY.DialogPartyGroupDefaultName", { count: tokenCount });
    const content = `
        <form class="rally-dialog rally-token-dialog">
            <div class="form-group">
                <label>${t("RALLY.DialogSelectedTokenCount")}</label>
                <input type="number" value="${tokenCount}" disabled>
            </div>
            <div class="form-group">
                <label>${t("RALLY.DialogGroupName")}</label>
                <input data-ag="create-party-group-name" type="text" name="groupName" value="${foundry.utils.escapeHTML(defaultGroupName)}" required>
            </div>
            <div class="form-group rally-checkbox-group">
                <label>
                    <input data-ag="create-party-replace-selected-tokens" type="checkbox" name="replaceSelectedTokens" checked>
                    ${t("RALLY.DialogReplaceSelectedTokens")}
                </label>
            </div>
        </form>
    `;

    return openDialogCompat({
        title: t("RALLY.HudCreatePartyGroupFromSelection"),
        content,
        buttons: {
            create: {
                icon: "<i class=\"fas fa-check\"></i>",
                label: t("RALLY.ButtonCreate"),
                callback: async (html) =>
                {
                    const groupName = String(getInputValue(html, "groupName") ?? "").trim();
                    const replaceSelectedTokens = isCheckboxChecked(html, "replaceSelectedTokens");

                    await createPartyProxyGroupActor(selectedTokens, {
                        groupName,
                        replaceSelectedTokens,
                        referenceToken
                    });
                }
            },
            cancel: {
                icon: "<i class=\"fas fa-times\"></i>",
                label: t("RALLY.ButtonCancel")
            }
        },
        default: "create"
    });
}

function getSelectedTokenGroupingData(token)
{
    const selected = canvas?.tokens?.controlled ?? [];
    const tokens = selected.length > 0
        ? selected
        : (token ? [token] : []);

    if (tokens.length < 2) return null;

    const tokenActors = tokens.map((entry) => entry?.actor);
    if (!tokenActors.every((actor) => actor instanceof Actor)) return null;

    const firstActor = tokenActors[0];
    const sourceActorId = getSourceActorId(firstActor);
    if (!sourceActorId) return null;

    const hasSameSource = tokenActors.every((actor) => getSourceActorId(actor) === sourceActorId);
    if (!hasSameSource) return null;

    const totalCreatureCount = tokenActors.reduce((sum, actor) =>
    {
        if (!(actor instanceof Actor)) return sum;
        if (!isGroupActor(actor)) return sum + 1;
        const flags = getGroupFlags(actor);
        return sum + Math.max(Number(flags.remainingCount) || 0, 0);
    }, 0);
    if (totalCreatureCount < 2) return null;

    const sourceActor = game.actors?.get(sourceActorId) ?? firstActor;

    return {
        sourceActor,
        tokens,
        totalCreatureCount
    };
}

function getSelectedPartyTokenGroupingData(token)
{
    const selected = canvas?.tokens?.controlled ?? [];
    const tokens = selected.length > 0
        ? selected
        : (token ? [token] : []);

    if (tokens.length < 2) return null;

    const tokenActors = tokens.map((entry) => entry?.actor);
    if (!tokenActors.every((actor) => actor instanceof Actor)) return null;
    if (tokenActors.some((actor) => isGroupActor(actor))) return null;

    return {
        tokens
    };
}

async function replaceSelectedTokensWithGroups(selectedTokens, referenceToken, placement)
{
    const scene = canvas?.scene;
    if (!scene)
    {
        ui.notifications?.warn(t("RALLY.Errors.NoActiveScene"));
        return;
    }

    const anchorToken = referenceToken ?? selectedTokens[0] ?? null;
    const anchorDocument = anchorToken?.document ?? null;
    if (!anchorDocument)
    {
        ui.notifications?.warn(t("RALLY.Errors.TokenNotFound"));
        return;
    }

    const placed = await placeMobsAndCreatures(scene, { ...placement, anchorDocument, includeAnchorSlot: true });
    if (!placed)
    {
        await deleteReplacedMobs(placement.mobActors);
        ui.notifications?.error(t("RALLY.Errors.MobSplitIncomplete"));
        return;
    }

    const replacedActors = selectedTokens.map((entry) => entry.actor).filter(Boolean);
    const deleteIds = Array.from(new Set(
        selectedTokens
            .map((entry) => entry?.document?.id)
            .filter(Boolean)
    )).filter((id) => scene?.tokens?.has(id));

    if (deleteIds.length > 0)
    {
        await scene.deleteEmbeddedDocuments("Token", deleteIds);
        await deleteReplacedMobs(replacedActors);
    }
}

