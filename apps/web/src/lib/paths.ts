// The site can live under a sub-path (GitHub Pages project sites: /<repository>/). Next.js adds the
// base path to links and its own assets; files we fetch ourselves need it added by hand.
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export const asset = (path: string): string => `${BASE_PATH}${path}`;
