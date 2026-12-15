declare const __GF_VERSION__: string;
declare const __GF_COMMIT__: string;
export const buildMetadata = {
  name: 'GrocyFlow',
  version: __GF_VERSION__,
  commit: __GF_COMMIT__,
  repository: 'https://github.com/TimberlAndRE-de/GrocyFlow',
  releaseNotes: `https://github.com/TimberlAndRE-de/GrocyFlow/releases/tag/v${__GF_VERSION__}`,
  recovery: `https://github.com/TimberlAndRE-de/GrocyFlow/blob/${/^[a-f0-9]{40}$/.test(__GF_COMMIT__) ? __GF_COMMIT__ : 'main'}/docs/disaster-recovery.md`,
};
