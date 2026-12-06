/** A film maker's name as the server's logo route takes it: lower-case, other characters as single hyphens. */
export const makerSlug = (maker: string): string =>
  maker
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
