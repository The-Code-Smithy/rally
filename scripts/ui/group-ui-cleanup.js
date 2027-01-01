import { getUnusedRallyActors } from "../actors/group-library.js";
import { getGroupFlags, isPartyProxyGroupActor, isSingleCreature } from "../actors/group-model.js";
import { t, tf } from "../core/text.js";
import { openDialogCompat } from "./group-ui-dialog-utils.js";

/** List group actors that nothing uses. Leftovers start checked; groups a GM may want again do not. */
export function openCleanupDialog()
{
    const unused = getUnusedRallyActors();
    if (unused.length < 1)
    {
        ui.notifications?.info(t("RALLY.Notifications.NothingToCleanUp"));
        return null;
    }

    const rows = unused.map((actor) =>
    {
        const { remainingCount = 0, creatureCount = 0, currentGroupHP = 0 } = getGroupFlags(actor);
        const isLeftover = isSingleCreature(actor) || (!isPartyProxyGroupActor(actor) && !(remainingCount > 0));
        let detail = tf("RALLY.CleanupMob", { remaining: remainingCount, total: creatureCount, hp: currentGroupHP });
        if (isSingleCreature(actor)) detail = t("RALLY.CleanupSingle");
        else if (isPartyProxyGroupActor(actor)) detail = tf("RALLY.CleanupParty", { count: creatureCount });
        return `
            <label class="rally-party-actor-option">
                <input type="checkbox" name="cleanupActorIds" value="${actor.id}"${isLeftover ? " checked" : ""}>
                <span class="rally-party-actor-name">${foundry.utils.escapeHTML(actor.name)}</span>
                <small class="rally-party-actor-type">${detail}</small>
            </label>
        `;
    }).join("");

    return openDialogCompat({
        title: t("RALLY.ContextCleanUp"),
        content: `
            <form class="rally-dialog rally-form">
                <p>${t("RALLY.CleanupIntro")}</p>
                <div class="rally-party-actor-list">${rows}</div>
            </form>
        `,
        buttons: {
            remove: {
                icon: "<i class=\"fas fa-trash\"></i>",
                label: t("RALLY.ButtonDeleteChecked"),
                callback: async (html) =>
                {
                    const root = html instanceof HTMLElement ? html : html?.[0];
                    const checked = new Set(Array.from(root?.querySelectorAll?.("input[name='cleanupActorIds']:checked") ?? [])
                        .map((input) => input.value));
                    // Check again, in case one was placed while the dialog was open.
                    const ids = getUnusedRallyActors().map((actor) => actor.id).filter((id) => checked.has(id));
                    if (ids.length < 1) return;

                    await Actor.deleteDocuments(ids);
                    ui.notifications?.info(tf("RALLY.Notifications.CleanedUp", { count: ids.length }));
                }
            },
            cancel: {
                icon: "<i class=\"fas fa-times\"></i>",
                label: t("RALLY.ButtonCancel")
            }
        },
        default: "cancel"
    });
}
