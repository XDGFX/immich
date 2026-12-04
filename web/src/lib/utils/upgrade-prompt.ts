// Immich fork: the prompt "Copy upgrade prompt" puts on the clipboard, for an agent to assess an
// upgrade of this fork to a new Immich release. There is no automated rebase.

export const upgradePrompt = ({ serverVersion, releaseVersion }: { serverVersion: string; releaseVersion: string }) =>
  [
    `Immich ${releaseVersion} is out. Cal's fork (XDGFX/immich, private) runs ${serverVersion} with a Fotufilm-based editor.`,
    '',
    `Assess the upgrade path from ${serverVersion} to ${releaseVersion} and what it gains:`,
    `1. Read the release notes from ${serverVersion} to ${releaseVersion} (https://github.com/immich-app/immich/releases) and list what Cal would gain.`,
    '2. Find what in those releases touches the files the fork changes (the editor mount in the asset viewer, the edited-thumbnail job and media service, the base service and its repositories, the schema index, the OpenAPI spec and SDK) and how hard each conflict is.',
    "3. Check whether upstream's sharp replacement has shipped, which would mean redoing the render seam.",
    '4. Recommend whether to upgrade now, wait, or skip this release, with the steps and the risks.',
    '',
    'Do not change anything yet: this is an assessment. Never open issues or pull requests against immich-app/immich.',
  ].join('\n');
