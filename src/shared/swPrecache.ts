export const SW_BUILD_ASSETS_MARKER = '/* __SW_BUILD_ASSETS__ */ []';

export function injectSwBuildAssets(swSource: string, assetUrls: string[]): string {
  if (!swSource.includes(SW_BUILD_ASSETS_MARKER)) {
    throw new Error(`Missing SW assets placeholder: ${SW_BUILD_ASSETS_MARKER}`);
  }
  const uniqueSorted = Array.from(new Set(assetUrls)).sort();
  return swSource.replace(SW_BUILD_ASSETS_MARKER, JSON.stringify(uniqueSorted));
}
