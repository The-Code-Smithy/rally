// Picks the next version number, then writes it to module.json and the release notes to release-notes.md.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)$/;

const repositoryUrl = `https://github.com/${process.env.GITHUB_REPOSITORY}`;
const manifest = JSON.parse(readFileSync("module.json", "utf8"));
const version = getNextVersion(manifest.version, listTags());

manifest.version = version;
manifest.url = repositoryUrl;
manifest.manifest = `${repositoryUrl}/releases/latest/download/module.json`;
manifest.download = `${repositoryUrl}/releases/download/${version}/module.zip`;
writeFileSync("module.json", `${JSON.stringify(manifest, null, 4)}\n`);

const notes = getChangelogSection(version);
writeFileSync("release-notes.md", notes);

// A commit that already has a release must not get a second one when the workflow is re-run.
const alreadyReleased = listTags("--points-at", "HEAD").some(parseVersion);

if (process.env.GITHUB_OUTPUT)
{
    appendFileSync(
        process.env.GITHUB_OUTPUT,
        `version=${version}\nhas_notes=${Boolean(notes)}\nalready_released=${alreadyReleased}\n`
    );
}
console.log(alreadyReleased ? "This commit already has a release." : `Next version: ${version}`);

/** The version in module.json if it is newer than every release, otherwise the latest release plus 0.0.1. */
function getNextVersion(manifestVersion, tags)
{
    const wanted = parseVersion(manifestVersion);
    if (!wanted) throw new Error(`module.json has an invalid version: ${manifestVersion}`);

    const latest = tags.map(parseVersion).filter(Boolean).sort(compareVersions).at(-1);
    if (!latest || compareVersions(wanted, latest) > 0) return wanted.join(".");
    return [latest[0], latest[1], latest[2] + 1].join(".");
}

function listTags(...args)
{
    return execFileSync("git", ["tag", "--list", ...args], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
}

function parseVersion(text)
{
    return VERSION_PATTERN.exec(text)?.slice(1).map(Number) ?? null;
}

function compareVersions(a, b)
{
    return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function getChangelogSection(name)
{
    const sections = readFileSync("changelog.md", "utf8").replace(/\r\n/g, "\n").split(/^## /m).slice(1);
    const section = sections.find((text) => text.split("\n", 1)[0].trim() === name);
    return section ? section.slice(section.indexOf("\n") + 1).trim() : "";
}
