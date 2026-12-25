import { createGetUrl } from 'fumadocs-core/source';

export const appName = 'CampusRelay 文档';
export const docsRoute = '/docs';
export const docsImageRoute = '/og/docs';

export const gitConfig = {
  user: 'CampusRelay',
  repo: 'CampusRelayDocs',
  branch: 'main',
};

const getImageUrl = createGetUrl(docsImageRoute);
export function getPageImageUrl(page: { slugs: string[]; locale?: string }) {
  return { segments: [...page.slugs, 'image.png'], url: getImageUrl([...page.slugs, 'image.png'], page.locale) };
}
