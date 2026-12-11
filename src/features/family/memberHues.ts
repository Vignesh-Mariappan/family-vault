/** One hue per member, in family order, so neighbours never share a colour. */
export const MEMBER_HUES = [124, 255, 30, 330, 190, 80];

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
