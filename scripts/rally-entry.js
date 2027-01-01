import { FLAG_SCOPE, MODULE_ID, UPDATE_GUARD } from "./core/constants.js";
import { isActiveGM } from "./core/helpers.js";
import { getActorFolderFromDirectoryLi, getActorFromDirectoryLi, isGroupActor, isMobGroupActor, isSingleCreature } from "./actors/group-model.js";
import
{
    injectTokenHudGroupAction,
    openCreatePartyGroupFromActorsDialog,
    openSplitGroupDialog,
    injectGroupPanel,
    openCreateGroupDialog,
    refreshOpenGroupPanels,
    removeGroupPanel,
    showQuickStartPrompt,
    wireGroupPanelActions
} from "./ui/group-ui.js";
import { syncGroupActor, syncSingleCreature } from "./actors/group-sync.js";
import { refreshTokenCountBadges, removeTokenCountBadge, renderTokenCountBadge } from "./actors/actor-badge.js";
import { ensureUniqueGroupActorToken } from "./actors/group-token-isolation.js";
import { getGroupFolder, isRallyActor } from "./actors/group-library.js";
import { openCleanupDialog } from "./ui/group-ui-cleanup.js";
import { getSystemAdapter } from "./systems/system-adapter.js";
import { migrateFromMobTokens } from "./core/migration.js";
import { t } from "./core/text.js";

Hooks.once("init", () =>
{
    console.log(`${MODULE_ID} | Initializing`);
    const moduleRecord = game.modules?.get(MODULE_ID);
    if (moduleRecord)
    {
        moduleRecord.api = {
            ...(moduleRecord.api ?? {}),
            openCreatePartyGroupFromActorsDialog
        };
    }

    const defaultMoraleEnabled = getSystemAdapter().moraleEnabledByDefault;

    game.settings.register(MODULE_ID, "enableMoraleCheck", {
        name: "Enable 50% morale checks",
        hint: "When a mob drops to half HP (or lower) for the first time, roll morale.",
        scope: "world",
        config: true,
        type: Boolean,
        default: defaultMoraleEnabled
    });

    game.settings.register(MODULE_ID, "welcomePromptSeen", {
        name: "Rally Welcome Prompt Seen",
        hint: "Tracks whether the world has already shown the Rally quick-start prompt.",
        scope: "world",
        config: false,
        type: Boolean,
        default: false
    });

    game.settings.register(MODULE_ID, "moraleSettingInitialized", {
        name: "Rally Morale Setting Initialized",
        hint: "Tracks whether morale default has been initialized for this world.",
        scope: "world",
        config: false,
        type: Boolean,
        default: false
    });

    game.settings.register(MODULE_ID, "legacyMigrated", {
        name: "Rally Migrated From Mob Tokens",
        hint: "Tracks whether data from the former Mob Tokens module has been copied over.",
        scope: "world",
        config: false,
        type: Boolean,
        default: false
    });
});

Hooks.once("ready", async () =>
{
    // One GM client handles world setup, so two GMs can't run the migration at once.
    if (!isActiveGM()) return;

    await migrateFromMobTokens();
    await ensureMoraleSettingInitialized();
    await labelExistingMobs();

    const welcomePromptSeen = game.settings.get(MODULE_ID, "welcomePromptSeen");
    if (welcomePromptSeen) return;

    await game.settings.set(MODULE_ID, "welcomePromptSeen", true);
    await showQuickStartPrompt();
});

/** Give mobs made before letters existed one, keeping any name the GM chose. */
async function labelExistingMobs()
{
    for (const actor of Array.from(game.actors.values()))
    {
        if (isMobGroupActor(actor) && !actor.flags[FLAG_SCOPE].label) await syncGroupActor(actor, { name: actor.name });
    }
}

async function ensureMoraleSettingInitialized()
{
    const initialized = Boolean(game.settings.get(MODULE_ID, "moraleSettingInitialized"));
    if (initialized) return;

    const enabledByDefault = getSystemAdapter().moraleEnabledByDefault;
    await game.settings.set(MODULE_ID, "enableMoraleCheck", enabledByDefault);
    await game.settings.set(MODULE_ID, "moraleSettingInitialized", true);
}

Hooks.on("getActorContextOptions", (_app, entryOptions) =>
{
    addActorContextEntries(entryOptions);
});

Hooks.on("getActorDirectoryFolderContext", (_app, entryOptions) =>
{
    addActorFolderContextEntries(entryOptions);
});

Hooks.on("getDocumentDirectoryFolderContext", (_app, entryOptions) =>
{
    addActorFolderContextEntries(entryOptions);
});

Hooks.on("getFolderContextOptions", (app, entryOptions) =>
{
    if (!isActorDirectoryApp(app)) return;
    addActorFolderContextEntries(entryOptions);
});

Hooks.on("updateActor", async (actor, changed, options) =>
{
    const isSingle = isSingleCreature(actor);
    if (!isSingle && !isGroupActor(actor)) return;

    // Every client redraws. Only the active GM's client changes data, so morale is rolled once.
    refreshTokenCountBadges(actor);
    if (!isSingle) refreshOpenGroupPanels(actor);
    if (options?.[UPDATE_GUARD] || !isActiveGM()) return;

    if (isSingle)
    {
        const justBecameSingle = changed.flags?.[FLAG_SCOPE]?.creatureCount !== undefined;
        if (justBecameSingle) await syncSingleCreature(actor);
        return;
    }
    if (isMobGroupActor(actor)) await syncGroupActor(actor, changed);
});

Hooks.on("renderActorSheetV2", async (app, element) =>
{
    const actor = app.actor ?? app.document;
    if (!(actor instanceof Actor)) return;
    if (!isGroupActor(actor))
    {
        // An open sheet keeps its old panel when a mob becomes a single creature.
        removeGroupPanel(element);
        return;
    }
    await injectGroupPanel(actor, element);
    wireGroupPanelActions(actor, element);
});

Hooks.on("canvasReady", () =>
{
    for (const token of canvas.tokens?.placeables ?? [])
    {
        renderTokenCountBadge(token);
    }
});

Hooks.on("refreshToken", (token) =>
{
    renderTokenCountBadge(token);
});

Hooks.on("destroyToken", (token) =>
{
    removeTokenCountBadge(token);
});

Hooks.on("renderTokenHUD", (app, html) =>
{
    const token = app?.object ?? app?.token ?? app?.document?.object ?? null;
    if (!token) return;
    injectTokenHudGroupAction(token, html);
});

Hooks.on("createToken", async (tokenDocument, options, userId) =>
{
    if (!game.user?.isGM) return;
    if (game.user.id !== userId) return;
    await ensureUniqueGroupActorToken(tokenDocument, options);
});

function addActorContextEntries(entryOptions)
{
    if (!Array.isArray(entryOptions)) return;
    addCleanupEntry(entryOptions, (li) => isRallyActor(getActorFromDirectoryLi(li)));

    const createLabel = t("RALLY.ContextCreateGroup");
    if (!entryOptions.some((entry) => entry.label === createLabel || entry.name === createLabel))
    {
        entryOptions.push({
            label: createLabel,
            icon: "<i class=\"fas fa-people-group\"></i>",
            visible: (li) =>
            {
                if (!game.user?.isGM) return false;
                const actor = getActorFromDirectoryLi(li);
                if (!(actor instanceof Actor)) return true;
                return !isGroupActor(actor);
            },
            onClick: async (_event, li) =>
            {
                const actor = getActorFromDirectoryLi(li);
                if (!(actor instanceof Actor))
                {
                    ui.notifications?.error(t("RALLY.Errors.ActorNotFound"));
                    return;
                }

                await openCreateGroupDialog(actor);
            }
        });
    }

    const splitLabel = t("RALLY.ContextSplitGroup");
    if (!entryOptions.some((entry) => entry.label === splitLabel || entry.name === splitLabel))
    {
        entryOptions.push({
            label: splitLabel,
            icon: "<i class=\"fas fa-people-group\"></i>",
            visible: (li) =>
            {
                if (!game.user?.isGM) return false;
                const actor = getActorFromDirectoryLi(li);
                if (!(actor instanceof Actor)) return false;
                if (!isMobGroupActor(actor)) return false;
                const remainingCount = Number(actor.flags?.[FLAG_SCOPE]?.remainingCount) || 0;
                return remainingCount > 1;
            },
            onClick: async (_event, li) =>
            {
                const actor = getActorFromDirectoryLi(li);
                if (!(actor instanceof Actor))
                {
                    ui.notifications?.error(t("RALLY.Errors.ActorNotFound"));
                    return;
                }

                await openSplitGroupDialog(actor);
            }
        });
    }

    const createPartyLabel = t("RALLY.ContextCreatePartyGroup");
    if (!entryOptions.some((entry) => entry.label === createPartyLabel || entry.name === createPartyLabel))
    {
        entryOptions.push({
            label: createPartyLabel,
            icon: "<i class=\"fas fa-users\"></i>",
            visible: (li) =>
            {
                if (!game.user?.isGM) return false;
                const actor = getActorFromDirectoryLi(li);
                return actor instanceof Actor && !isGroupActor(actor);
            },
            onClick: async (_event, li) =>
            {
                const actor = getActorFromDirectoryLi(li);
                await openCreatePartyGroupFromActorsDialog(actor instanceof Actor ? actor : null);
            }
        });
    }
}

function addCleanupEntry(entryOptions, isVisible)
{
    const label = t("RALLY.ContextCleanUp");
    if (entryOptions.some((entry) => entry.label === label || entry.name === label)) return;
    entryOptions.push({
        label,
        icon: "<i class=\"fas fa-broom\"></i>",
        visible: (li) => Boolean(game.user?.isGM) && isVisible(li),
        onClick: () => openCleanupDialog()
    });
}

function addActorFolderContextEntries(entryOptions)
{
    if (!Array.isArray(entryOptions)) return;
    addCleanupEntry(entryOptions, (li) =>
    {
        const folder = getActorFolderFromDirectoryLi(li);
        return Boolean(folder) && folder.id === getGroupFolder()?.id;
    });

    const createPartyFromFolderLabel = t("RALLY.ContextCreatePartyGroupFromFolder");
    if (entryOptions.some((entry) => entry.label === createPartyFromFolderLabel || entry.name === createPartyFromFolderLabel)) return;

    entryOptions.push({
        label: createPartyFromFolderLabel,
        icon: "<i class=\"fas fa-folder-plus\"></i>",
        visible: (li) =>
        {
            if (!game.user?.isGM) return false;
            const folder = getActorFolderFromDirectoryLi(li);
            if (!folder) return false;
            const actorsInFolder = (game.actors?.contents ?? []).filter((actor) =>
                actor instanceof Actor
                && !isGroupActor(actor)
                && String(actor.folder?.id ?? "") === String(folder.id)
            );
            return actorsInFolder.length >= 2;
        },
        onClick: async (_event, li) =>
        {
            const folder = getActorFolderFromDirectoryLi(li);
            if (!folder)
            {
                ui.notifications?.error(t("RALLY.Errors.ActorNotFound"));
                return;
            }

            const actorsInFolder = (game.actors?.contents ?? []).filter((actor) =>
                actor instanceof Actor
                && !isGroupActor(actor)
                && String(actor.folder?.id ?? "") === String(folder.id)
            );

            if (actorsInFolder.length < 2)
            {
                ui.notifications?.warn(t("RALLY.Errors.InvalidPartyActorSelectionCount"));
                return;
            }

            await openCreatePartyGroupFromActorsDialog(null, actorsInFolder.map((actor) => actor.id));
        }
    });
}

function isActorDirectoryApp(app)
{
    const documentName = String(app?.documentName ?? app?.options?.documentName ?? "").toLowerCase();
    if (documentName === "actor") return true;
    return app?.collection === game.actors;
}

