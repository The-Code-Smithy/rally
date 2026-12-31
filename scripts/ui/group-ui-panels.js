import { FLAG_SCOPE } from "../core/constants.js";
import { clampNumber, getInputValue, getRootElement } from "../core/helpers.js";
import { getGroupFlags, getHitPointPaths, getMobDisplayName, getSourceActorId, isGroupActor, isPartyProxyGroupActor } from "../actors/group-model.js";
import { formatMoraleStatus, resetMoraleFlags } from "../actors/morale.js";
import { canJoinParty, createPartyMember, getPartyMemberActor, getPartyMemberEffects, getPartyMembers, getPartyMemberValue } from "../actors/party-members.js";
import { setPartyMembers } from "../actors/pc-group.js";
import { getSystemAdapter } from "../systems/system-adapter.js";
import { t, tf } from "../core/text.js";
import { resolveFirstNumericPath } from "./group-ui-data-utils.js";
import { openDialogCompat, renderRallyTemplate } from "./group-ui-dialog-utils.js";

export async function injectGroupPanel(actor, html)
{
    const root = getRootElement(html);
    if (!root) return;
    const isPartyProxy = isPartyProxyGroupActor(actor);
    if (!isPartyProxy && root.querySelector(".rally-panel"))
    {
        refreshGroupPanel(actor, root);
        return;
    }

    const flags = getGroupFlags(actor);
    const showMorale = shouldDisplayMoraleUI();
    const panel = isPartyProxy
        ? await renderRallyTemplate("group-panel-party", buildPartyPanelData(actor))
        : await renderRallyTemplate("group-panel", {
            sourceActorName: flags.sourceActorName ?? "-",
            creatureCount: Number(flags.creatureCount) || 0,
            remainingCount: Number(flags.remainingCount) || 0,
            hpPerCreature: Number(flags.hpPerCreature) || 0,
            maxGroupHP: Number(flags.maxGroupHP) || 0,
            currentGroupHP: Number(flags.currentGroupHP) || 0,
            moraleStatus: formatMoraleStatus(flags),
            isGM: Boolean(game.user?.isGM),
            showMorale
        });

    const target = root.querySelector("form")
        ?? root.querySelector(".window-content")
        ?? root;

    const fragment = document.createElement("div");
    fragment.innerHTML = panel.trim();
    const panelElement = fragment.firstElementChild;
    if (!panelElement) return;

    if (isPartyProxy)
    {
        root.querySelectorAll(".rally-panel").forEach((node) => node.remove());
        // Party proxies use a dedicated management layout instead of the base system sheet.
        target.innerHTML = "";
        target.append(panelElement);
        root.classList.add("rally-party-sheet-layout");
    }
    else
    {
        root.classList.remove("rally-party-sheet-layout");
        target.prepend(panelElement);
    }

    refreshGroupPanel(actor, root);
}

export function removeGroupPanel(html)
{
    getRootElement(html)?.querySelectorAll(".rally-panel").forEach((node) => node.remove());
}

export function wireGroupPanelActions(actor, html)
{
    const root = getRootElement(html);
    const panel = root?.querySelector?.(".rally-panel");
    if (!panel) return;

    if (isPartyProxyGroupActor(actor))
    {
        wirePartyProxyPanelActions(actor, panel);
        return;
    }

    wireMobGroupPanelActions(actor, panel);

    const moraleButton = panel.querySelector(".rally-reset-morale");
    if (moraleButton && moraleButton.dataset.rallyBound !== "1")
    {
        moraleButton.dataset.rallyBound = "1";
        moraleButton.addEventListener("click", async (event) =>
        {
            event.preventDefault();
            if (!game.user?.isGM) return;

            await resetMoraleFlags(actor);
            ui.notifications?.info(tf("RALLY.Notifications.MoraleReset", {
                name: actor.name
            }));
            refreshOpenGroupPanels(actor);
        });
    }

    const hpInput = panel.querySelector(".rally-current-hp-input");
    if (hpInput && hpInput.dataset.rallyBound !== "1")
    {
        hpInput.dataset.rallyBound = "1";
        hpInput.addEventListener("focus", (event) =>
        {
            event.currentTarget?.select?.();
        });

        hpInput.addEventListener("blur", async () =>
        {
            await applyCurrentHPFromPanel(actor, panel);
        });

        hpInput.addEventListener("keydown", async (event) =>
        {
            if (event.key !== "Enter") return;
            event.preventDefault();
            await applyCurrentHPFromPanel(actor, panel);
        });
    }
}

function wireMobGroupPanelActions(actor, panel)
{
    const removeButton = panel.querySelector("[data-ag-action='remove-mob-creatures']");
    if (removeButton && removeButton.dataset.rallyBound !== "1")
    {
        removeButton.dataset.rallyBound = "1";
        removeButton.addEventListener("click", async (event) =>
        {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation?.();
            if (!game.user?.isGM) return;
            await openRemoveMobCreaturesDialog(actor);
        });
    }

    const dropZone = panel.querySelector("[data-ag-section='mob-dropzone']");
    if (!(dropZone instanceof HTMLElement)) return;

    const consumeDropEvent = (event) =>
    {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
    };

    const clearDropTarget = () =>
    {
        dropZone.classList.remove("is-drop-target");
    };

    if (dropZone.dataset.rallyDropBound !== "1")
    {
        dropZone.dataset.rallyDropBound = "1";

        dropZone.addEventListener("dragover", (event) =>
        {
            if (!game.user?.isGM) return;
            consumeDropEvent(event);
            event.dataTransfer.dropEffect = "copy";
            dropZone.classList.add("is-drop-target");
        }, true);

        dropZone.addEventListener("dragenter", (event) =>
        {
            if (!game.user?.isGM) return;
            consumeDropEvent(event);
            dropZone.classList.add("is-drop-target");
        }, true);

        dropZone.addEventListener("dragleave", (event) =>
        {
            if (game.user?.isGM) consumeDropEvent(event);
            clearDropTarget();
        }, true);

        dropZone.addEventListener("drop", async (event) =>
        {
            if (!game.user?.isGM) return;
            consumeDropEvent(event);
            clearDropTarget();

            const droppedActors = await getDroppedActorsFromEvent(event);
            if (droppedActors.length < 1)
            {
                ui.notifications?.warn(t("RALLY.Errors.MobDropActorsOnly"));
                return;
            }

            const flags = getGroupFlags(actor);
            const sourceActorId = String(flags.sourceActorId ?? actor.id ?? "");
            const hpPerCreature = Math.max(Number(flags.hpPerCreature) || 0, 1);
            let addedCreatureCount = 0;

            for (const droppedActor of droppedActors)
            {
                if (!(droppedActor instanceof Actor)) continue;

                if (!isGroupActor(droppedActor))
                {
                    if (getSourceActorId(droppedActor) === sourceActorId)
                    {
                        addedCreatureCount += 1;
                    }
                    continue;
                }

                if (isPartyProxyGroupActor(droppedActor)) continue;
                const droppedFlags = getGroupFlags(droppedActor);
                const droppedSourceActorId = String(droppedFlags.sourceActorId ?? droppedActor.id ?? "");
                if (droppedSourceActorId !== sourceActorId) continue;

                addedCreatureCount += Math.max(Number(droppedFlags.remainingCount) || 0, 0);
            }

            if (addedCreatureCount < 1)
            {
                ui.notifications?.warn(t("RALLY.Errors.MobDropSourceOnly"));
                return;
            }

            const currentFlags = getGroupFlags(actor);
            const currentCreatureCount = Math.max(Number(currentFlags.creatureCount) || 0, 0);
            const currentRemainingCount = Math.max(Number(currentFlags.remainingCount) || 0, 0);
            const currentMaxGroupHP = Math.max(Number(currentFlags.maxGroupHP) || 0, 0);
            const currentGroupHP = Math.max(Number(currentFlags.currentGroupHP) || 0, 0);

            const hpDelta = addedCreatureCount * hpPerCreature;
            const nextCreatureCount = currentCreatureCount + addedCreatureCount;
            const nextRemainingCount = currentRemainingCount + addedCreatureCount;
            const nextMaxGroupHP = currentMaxGroupHP + hpDelta;
            const nextCurrentGroupHP = currentGroupHP + hpDelta;
            const nextName = getMobDisplayName({
                customName: currentFlags.customName,
                sourceActorName: currentFlags.sourceActorName ?? actor.name
            }, nextRemainingCount);

            const updates = {
                [`flags.${FLAG_SCOPE}.creatureCount`]: nextCreatureCount,
                [`flags.${FLAG_SCOPE}.remainingCount`]: nextRemainingCount,
                [`flags.${FLAG_SCOPE}.maxGroupHP`]: nextMaxGroupHP,
                [`flags.${FLAG_SCOPE}.currentGroupHP`]: nextCurrentGroupHP,
                name: nextName,
                "prototypeToken.name": nextName
            };

            const hpPaths = getHitPointPaths(actor.system ?? {});
            if (hpPaths)
            {
                updates[hpPaths.current] = nextCurrentGroupHP;
                updates[hpPaths.max] = nextMaxGroupHP;
            }

            await actor.update(updates);

            ui.notifications?.info(tf("RALLY.Notifications.GroupCreaturesAdded", {
                count: addedCreatureCount,
                name: actor.name
            }));
            refreshOpenGroupPanels(actor);
        }, true);
    }
}

async function openRemoveMobCreaturesDialog(groupActor)
{
    const flags = getGroupFlags(groupActor);
    const remainingCount = Math.max(Number(flags.remainingCount) || 0, 0);
    if (remainingCount <= 1)
    {
        ui.notifications?.warn(t("RALLY.Errors.GroupRemoveNeedAtLeastOne"));
        return;
    }

    const maxRemovable = Math.max(remainingCount - 1, 1);
    const content = `
        <form class="rally-dialog rally-token-dialog">
            <div class="form-group">
                <label>${foundry.utils.escapeHTML(t("RALLY.ButtonRemoveCreatures"))}</label>
                <input type="number" name="removeCreatureCount" min="1" max="${maxRemovable}" value="1" step="1">
            </div>
        </form>
    `;

    openDialogCompat({
        title: t("RALLY.ButtonRemoveCreatures"),
        content,
        buttons: {
            remove: {
                icon: "<i class=\"fas fa-minus\"></i>",
                label: t("RALLY.ButtonRemove"),
                callback: async (html) =>
                {
                    const rawValue = Number(getInputValue(html, "removeCreatureCount"));
                    const removeCount = Math.floor(rawValue);
                    if (!Number.isInteger(removeCount) || removeCount < 1 || removeCount > maxRemovable)
                    {
                        ui.notifications?.error(t("RALLY.Errors.GroupRemoveInvalidCount"));
                        return;
                    }

                    await removeCreaturesFromMobGroup(groupActor, removeCount);
                }
            },
            cancel: {
                icon: "<i class=\"fas fa-times\"></i>",
                label: t("RALLY.ButtonCancel")
            }
        },
        default: "remove"
    });
}

async function removeCreaturesFromMobGroup(groupActor, removeCount)
{
    const flags = getGroupFlags(groupActor);
    const hpPerCreature = Math.max(Number(flags.hpPerCreature) || 0, 1);
    const currentCreatureCount = Math.max(Number(flags.creatureCount) || 0, 0);
    const currentRemainingCount = Math.max(Number(flags.remainingCount) || 0, 0);
    const currentMaxGroupHP = Math.max(Number(flags.maxGroupHP) || 0, 0);
    const currentGroupHP = Math.max(Number(flags.currentGroupHP) || 0, 0);

    const safeRemoveCount = Math.min(removeCount, Math.max(currentRemainingCount - 1, 0));
    if (safeRemoveCount < 1)
    {
        ui.notifications?.warn(t("RALLY.Errors.GroupRemoveNeedAtLeastOne"));
        return;
    }

    const hpDelta = safeRemoveCount * hpPerCreature;
    const nextCreatureCount = Math.max(currentCreatureCount - safeRemoveCount, 1);
    const nextRemainingCount = Math.max(currentRemainingCount - safeRemoveCount, 1);
    const nextMaxGroupHP = Math.max(currentMaxGroupHP - hpDelta, hpPerCreature);
    const nextCurrentGroupHP = clampNumber(currentGroupHP - hpDelta, 0, nextMaxGroupHP);

    const nextName = getMobDisplayName({
        customName: flags.customName,
        sourceActorName: flags.sourceActorName ?? groupActor.name,
        creatureCount: nextCreatureCount
    }, nextRemainingCount);
    const updates = {
        [`flags.${FLAG_SCOPE}.creatureCount`]: nextCreatureCount,
        [`flags.${FLAG_SCOPE}.remainingCount`]: nextRemainingCount,
        [`flags.${FLAG_SCOPE}.maxGroupHP`]: nextMaxGroupHP,
        [`flags.${FLAG_SCOPE}.currentGroupHP`]: nextCurrentGroupHP,
        name: nextName,
        "prototypeToken.name": nextName
    };

    const hpPaths = getHitPointPaths(groupActor.system ?? {});
    if (hpPaths)
    {
        updates[hpPaths.current] = nextCurrentGroupHP;
        updates[hpPaths.max] = nextMaxGroupHP;
    }

    await groupActor.update(updates);
    ui.notifications?.info(tf("RALLY.Notifications.GroupCreaturesRemoved", {
        count: safeRemoveCount,
        name: groupActor.name
    }));
    refreshOpenGroupPanels(groupActor);
}

export function refreshGroupPanel(actor, html)
{
    const root = getRootElement(html);
    const panel = root?.querySelector?.(".rally-panel");
    if (!panel) return;

    if (isPartyProxyGroupActor(actor))
    {
        refreshPartyProxyPanel(actor, panel);
        return;
    }

    const flags = getGroupFlags(actor);
    setPanelField(panel, "sourceActorName", flags.sourceActorName ?? "-");
    setPanelField(panel, "creatureCount", Number(flags.creatureCount) || 0);
    setPanelField(panel, "remainingCount", Number(flags.remainingCount) || 0);
    setPanelField(panel, "hpPerCreature", Number(flags.hpPerCreature) || 0);
    setPanelField(panel, "maxGroupHP", Number(flags.maxGroupHP) || 0);
    setPanelField(panel, "currentGroupHP", Number(flags.currentGroupHP) || 0);
    setPanelInput(panel, "currentGroupHP", Number(flags.currentGroupHP) || 0);
    setPanelField(panel, "moraleStatus", formatMoraleStatus(flags));

    const showMorale = shouldDisplayMoraleUI();
    const moraleRow = panel.querySelector("[data-ag-section='morale-row']");
    if (moraleRow instanceof HTMLElement)
    {
        moraleRow.style.display = showMorale ? "" : "none";
    }

    const moraleActions = panel.querySelector("[data-ag-section='morale-actions']");
    if (moraleActions instanceof HTMLElement)
    {
        moraleActions.style.display = showMorale ? "" : "none";
    }
}

export function refreshOpenGroupPanels(actor)
{
    const windows = Object.values(ui.windows ?? {});
    for (const app of windows)
    {
        const appActor = app?.actor ?? app?.document;
        if (!appActor || appActor.id !== actor.id) continue;
        const host = app.element ?? app;
        refreshGroupPanel(actor, host);
    }
}

function setPanelField(panel, fieldName, value)
{
    const node = panel.querySelector(`[data-ag-field='${fieldName}']`);
    if (!node) return;
    node.textContent = String(value ?? "");
}

function setPanelInput(panel, fieldName, value)
{
    const input = panel.querySelector(`[data-ag-input='${fieldName}']`);
    if (!(input instanceof HTMLInputElement)) return;
    input.value = String(value ?? "");
}

function buildPartyPanelData(actor)
{
    const flags = getGroupFlags(actor);
    const members = buildPartyMemberRows(actor);

    return {
        sourceActorName: flags.sourceActorName ?? "-",
        creatureCount: Number(flags.creatureCount) || members.length,
        remainingCount: Number(flags.remainingCount) || members.length,
        isGM: Boolean(game.user?.isGM),
        hasMembers: members.length > 0,
        members
    };
}

function buildPartyMemberRows(groupActor)
{
    return getPartyMembers(groupActor)
        .map((member) => ({ member, memberActor: getPartyMemberActor(member) }))
        .filter((entry) => entry.memberActor)
        .map(({ member, memberActor }) => buildPartyMemberDisplayData(member, memberActor));
}

function buildPartyMemberDisplayData(member, memberActor)
{
    const getValue = (path) => getPartyMemberValue(member, memberActor, path);
    const hpPaths = getHitPointPaths(memberActor.system ?? {});
    const hpCurrent = hpPaths ? (Number(getValue(hpPaths.current)) || 0) : 0;
    const hpMax = hpPaths ? (Number(getValue(hpPaths.max)) || 0) : 0;

    const acPath = resolveFirstNumericPath(memberActor, getSystemAdapter().acPathCandidates);
    const armorClass = acPath ? Number(getValue(acPath)) : Number.NaN;
    const acValue = Number.isFinite(armorClass) ? armorClass : "-";

    const conditions = getPartyMemberEffects(member, memberActor)
        .filter((effect) => !effect?.disabled && !effect?.isSuppressed)
        .map((effect) => String(effect?.name ?? effect?.label ?? "").trim())
        .filter(Boolean)
        .join(", ") || "-";

    const hpPercent = hpMax > 0
        ? clampNumber((hpCurrent / hpMax) * 100, 0, 100)
        : 0;

    return {
        memberId: String(member.memberId),
        actorId: String(memberActor.id ?? ""),
        img: member.token?.texture?.src || memberActor.prototypeToken?.texture?.src || memberActor.img || "icons/svg/mystery-man.svg",
        name: String(member.token?.name || memberActor.name || "-"),
        // Some systems only roll HP when a token is placed.
        hpLabel: hpMax > 0 || hpCurrent > 0 ? `${hpCurrent}/${hpMax}` : "-",
        hpPercent,
        ac: acValue,
        conditions
    };
}

function refreshPartyProxyPanel(actor, panel)
{
    const flags = getGroupFlags(actor);
    setPanelField(panel, "creatureCount", Number(flags.creatureCount) || 0);
    setPanelField(panel, "remainingCount", Number(flags.remainingCount) || 0);

    const membersHost = panel.querySelector("[data-ag-section='party-members']");
    if (!(membersHost instanceof HTMLElement)) return;

    const members = buildPartyMemberRows(actor);
    if (members.length < 1)
    {
        membersHost.innerHTML = `<div class="rally-party-member-empty">${foundry.utils.escapeHTML(t("RALLY.PanelPartyNoMembers"))}</div>`;
        return;
    }

    const removeLabel = foundry.utils.escapeHTML(t("RALLY.ButtonRemove"));
    membersHost.innerHTML = members.map((member) => `
        <div class="rally-party-member-row" data-ag-party-member-row="${foundry.utils.escapeHTML(member.actorId)}">
            <img class="rally-party-member-portrait" src="${foundry.utils.escapeHTML(member.img)}" alt="${foundry.utils.escapeHTML(member.name)}">
            <div class="rally-party-member-main">
                <div class="rally-party-member-name">${foundry.utils.escapeHTML(member.name)}</div>
                <div class="rally-party-member-hpbar" aria-label="HP ${member.hpLabel}">
                    <div class="rally-party-member-hpfill" style="width: ${member.hpPercent}%;"></div>
                </div>
                <div class="rally-party-member-meta">HP ${member.hpLabel} | AC ${member.ac} | ${foundry.utils.escapeHTML(member.conditions)}</div>
            </div>
            ${game.user?.isGM ? `<button type="button" class="rally-party-member-remove rally-button" data-ag-action="remove-party-member" data-ag-member-id="${foundry.utils.escapeHTML(member.memberId)}">${removeLabel}</button>` : ""}
        </div>
    `).join("");

    wirePartyProxyPanelActions(actor, panel);
}

function wirePartyProxyPanelActions(actor, panel)
{
    const consumeDropEvent = (event) =>
    {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
    };

    const dropZones = [
        panel.querySelector("[data-ag-section='party-dropzone']"),
        panel.querySelector("[data-ag-section='party-members']")
    ].filter((element) => element instanceof HTMLElement);

    for (const dropZone of dropZones)
    {
        if (dropZone.dataset.rallyDropBound === "1") continue;
        dropZone.dataset.rallyDropBound = "1";

        const clearDropTarget = () =>
        {
            dropZone.classList.remove("is-drop-target");
        };

        dropZone.addEventListener("dragover", (event) =>
        {
            if (!game.user?.isGM) return;
            consumeDropEvent(event);
            event.dataTransfer.dropEffect = "copy";
            dropZone.classList.add("is-drop-target");
        }, true);

        dropZone.addEventListener("dragenter", (event) =>
        {
            if (!game.user?.isGM) return;
            consumeDropEvent(event);
            dropZone.classList.add("is-drop-target");
        }, true);

        dropZone.addEventListener("dragleave", (event) =>
        {
            if (game.user?.isGM) consumeDropEvent(event);
            clearDropTarget();
        }, true);

        dropZone.addEventListener("drop", async (event) =>
        {
            if (!game.user?.isGM) return;
            consumeDropEvent(event);
            clearDropTarget();

            const droppedActors = await getDroppedActorsFromEvent(event);
            if (droppedActors.length < 1)
            {
                ui.notifications?.warn(t("RALLY.Errors.PartyDropActorsOnly"));
                return;
            }

            const currentMembers = getPartyMembers(actor);
            const actorsToAdd = droppedActors.filter((memberActor) => canJoinParty(memberActor, currentMembers));

            if (actorsToAdd.length < 1)
            {
                ui.notifications?.warn(t("RALLY.Errors.PartyDropNoNewMembers"));
                return;
            }

            const nextMembers = [...currentMembers, ...actorsToAdd.map((memberActor) => createPartyMember(memberActor))];
            const updated = await setPartyMembers(actor, nextMembers);
            if (!updated) return;

            ui.notifications?.info(tf("RALLY.Notifications.PartyMembersAdded", {
                count: actorsToAdd.length
            }));
            refreshOpenGroupPanels(actor);
        }, true);
    }

    const addButton = panel.querySelector("[data-ag-action='add-party-members']");
    if (addButton && addButton.dataset.rallyBound !== "1")
    {
        addButton.dataset.rallyBound = "1";
        addButton.addEventListener("click", async (event) =>
        {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation?.();
            if (!game.user?.isGM) return;
            await openAddPartyMembersDialog(actor);
        });
    }

    const removeButtons = panel.querySelectorAll("[data-ag-action='remove-party-member']");
    for (const button of removeButtons)
    {
        if (button.dataset.rallyBound === "1") continue;
        button.dataset.rallyBound = "1";
        button.addEventListener("click", async (event) =>
        {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation?.();
            if (!game.user?.isGM) return;

            const memberId = String(button.getAttribute("data-ag-member-id") ?? "").trim();
            if (!memberId) return;

            const nextMembers = getPartyMembers(actor).filter((member) => member.memberId !== memberId);
            if (nextMembers.length < 1)
            {
                ui.notifications?.warn(t("RALLY.Errors.PartyGroupNeedsOneMember"));
                return;
            }

            const updated = await setPartyMembers(actor, nextMembers);
            if (!updated) return;
            refreshOpenGroupPanels(actor);
        });
    }
}

async function getDroppedActorsFromEvent(event)
{
    const data = getDragDataFromEvent(event);
    if (!data) return [];

    if (Array.isArray(data))
    {
        const resolved = [];
        for (const entry of data)
        {
            const actor = await resolveActorFromDragData(entry);
            if (actor instanceof Actor) resolved.push(actor);
        }
        return uniqueActors(resolved);
    }

    const single = await resolveActorFromDragData(data);
    return single instanceof Actor ? [single] : [];
}

function getDragDataFromEvent(event)
{
    try
    {
        const textEditorImpl = foundry?.applications?.ux?.TextEditor?.implementation;
        const dragData = textEditorImpl?.getDragEventData?.(event);
        if (dragData && Object.keys(dragData).length > 0) return dragData;
    }
    catch (_error)
    {
        // Fall through to manual parsing.
    }

    const plain = event?.dataTransfer?.getData?.("text/plain")
        || event?.dataTransfer?.getData?.("application/json")
        || "";
    if (!plain) return null;

    try
    {
        return JSON.parse(plain);
    }
    catch (_error)
    {
        return null;
    }
}

async function resolveActorFromDragData(data)
{
    if (!data || typeof data !== "object") return null;

    const type = String(data.type ?? "").toLowerCase();
    const directId = String(data.actorId ?? data.id ?? "").trim();
    if ((type === "actor" || !type) && directId)
    {
        const actor = game.actors?.get(directId);
        if (actor instanceof Actor) return actor;
    }

    const uuid = String(data.uuid ?? data.documentUuid ?? "").trim();
    if (uuid)
    {
        try
        {
            const document = await fromUuid(uuid);
            if (document instanceof Actor) return document;
        }
        catch (_error)
        {
            return null;
        }
    }

    return null;
}

function uniqueActors(actors)
{
    const byId = new Map();
    for (const actor of actors)
    {
        if (!(actor instanceof Actor)) continue;
        byId.set(String(actor.id ?? ""), actor);
    }
    return Array.from(byId.values());
}

async function openAddPartyMembersDialog(groupActor)
{
    const existingMembers = getPartyMembers(groupActor);
    const candidates = Array.from(game.actors?.contents ?? [])
        .filter((actor) => canJoinParty(actor, existingMembers));

    if (candidates.length < 1)
    {
        ui.notifications?.warn(t("RALLY.Errors.PartyGroupNoEligibleMembersToAdd"));
        return;
    }

    const rows = candidates.map((actor) => `
        <label class="rally-party-actor-option" data-ag="party-actor-option" data-actor-name="${foundry.utils.escapeHTML(String(actor.name ?? "").toLowerCase())}" data-actor-type="${foundry.utils.escapeHTML(String(actor.type ?? "").toLowerCase())}">
            <input type="checkbox" name="memberActorIds" value="${foundry.utils.escapeHTML(String(actor.id ?? ""))}">
            <span class="rally-party-actor-name">${foundry.utils.escapeHTML(String(actor.name ?? "-"))}</span>
            <small class="rally-party-actor-type">(${foundry.utils.escapeHTML(String(actor.type ?? "actor"))})</small>
        </label>
    `).join("");

    const content = `
        <form class="rally-dialog rally-token-dialog rally-party-actors-dialog">
            <div class="form-group">
                <label>${t("RALLY.DialogPartyActorSearch")}</label>
                <input data-ag="party-actor-filter" type="text" autocomplete="off" placeholder="${foundry.utils.escapeHTML(t("RALLY.DialogPartyActorSearchPlaceholder"))}">
            </div>
            <div class="rally-party-actor-list" data-ag="party-actor-list">
                ${rows}
            </div>
        </form>
    `;

    openDialogCompat({
        title: t("RALLY.DialogAddPartyMembersTitle"),
        content,
        buttons: {
            add: {
                icon: "<i class=\"fas fa-plus\"></i>",
                label: t("RALLY.ButtonAddMembers"),
                callback: async (html) =>
                {
                    const root = html instanceof HTMLElement ? html : html?.[0];
                    const selectedIds = Array.from(root?.querySelectorAll?.("input[name='memberActorIds']:checked") ?? [])
                        .map((input) => String(input.value ?? ""))
                        .filter(Boolean);
                    if (selectedIds.length < 1) return;

                    const selectedActors = selectedIds
                        .map((id) => game.actors?.get(id))
                        .filter((actor) => actor instanceof Actor && !isGroupActor(actor));
                    if (selectedActors.length < 1) return;

                    const mergedMembers = [
                        ...getPartyMembers(groupActor),
                        ...selectedActors.map((actor) => createPartyMember(actor))
                    ];
                    const updated = await setPartyMembers(groupActor, mergedMembers);
                    if (!updated) return;

                    ui.notifications?.info(tf("RALLY.Notifications.PartyMembersAdded", {
                        count: selectedActors.length
                    }));
                    refreshOpenGroupPanels(groupActor);
                }
            },
            cancel: {
                icon: "<i class=\"fas fa-times\"></i>",
                label: t("RALLY.ButtonCancel")
            }
        },
        default: "add",
        render: (html) =>
        {
            const root = html instanceof HTMLElement ? html : html?.[0];
            const searchInput = root?.querySelector?.("[data-ag='party-actor-filter']");
            if (!(searchInput instanceof HTMLInputElement)) return;

            const applyFilter = () =>
            {
                const query = String(searchInput.value ?? "").trim().toLowerCase();
                const rows = Array.from(root.querySelectorAll("[data-ag='party-actor-option']"));
                for (const row of rows)
                {
                    const name = String(row.getAttribute("data-actor-name") ?? "");
                    const type = String(row.getAttribute("data-actor-type") ?? "");
                    const isMatch = !query || name.includes(query) || type.includes(query);
                    row.style.display = isMatch ? "" : "none";
                }
            };

            searchInput.addEventListener("input", applyFilter);
            applyFilter();
        }
    });
}

async function applyCurrentHPFromPanel(actor, panel)
{
    if (!game.user?.isGM) return;
    if (panel?.dataset?.rallyUpdatingCurrentHp === "1") return;

    const hpInput = panel?.querySelector?.(".rally-current-hp-input");
    if (!(hpInput instanceof HTMLInputElement)) return;

    const flags = getGroupFlags(actor);
    const existingCurrentHP = Math.max(Number(flags.currentGroupHP) || 0, 0);
    const maxGroupHP = Math.max(Number(flags.maxGroupHP) || 0, 0);
    const requestedHP = parseCurrentHPInput(hpInput.value, existingCurrentHP);
    if (!Number.isFinite(requestedHP))
    {
        ui.notifications?.error(t("RALLY.Errors.InvalidCurrentHP"));
        refreshOpenGroupPanels(actor);
        return;
    }

    const currentGroupHP = clampNumber(requestedHP, 0, maxGroupHP);
    if (Number(flags.currentGroupHP) === currentGroupHP)
    {
        refreshOpenGroupPanels(actor);
        return;
    }

    const hpPaths = getHitPointPaths(actor.system ?? {});
    const updates = {};
    if (hpPaths)
    {
        updates[hpPaths.current] = currentGroupHP;
    }
    else
    {
        updates[`flags.${FLAG_SCOPE}.currentGroupHP`] = currentGroupHP;
    }

    panel.dataset.rallyUpdatingCurrentHp = "1";
    try
    {
        await actor.update(updates);
    }
    finally
    {
        panel.dataset.rallyUpdatingCurrentHp = "0";
    }
}

function parseCurrentHPInput(rawValue, baseValue)
{
    const value = String(rawValue ?? "").trim();
    if (!value) return Number.NaN;

    const deltaMatch = value.match(/^([+-])\s*(\d+(?:\.\d+)?)$/);
    if (deltaMatch)
    {
        const delta = Number(deltaMatch[2]);
        if (!Number.isFinite(delta)) return Number.NaN;
        return deltaMatch[1] === "-"
            ? Number(baseValue) - delta
            : Number(baseValue) + delta;
    }

    return Number(value);
}

function shouldDisplayMoraleUI()
{
    try
    {
        const enabledSetting = Boolean(game.settings.get(FLAG_SCOPE, "enableMoraleCheck"));
        return getSystemAdapter().shouldShowMoraleUI(enabledSetting);
    }
    catch (_error)
    {
        return false;
    }
}

