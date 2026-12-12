/** Links into the public repository, so every claim on the Judges and Break-it pages can be checked. */
export const REPO = "https://github.com/linoxbt/chek";
export const src = (path: string, line?: number) => `${REPO}/blob/main/${path}${line ? `#L${line}` : ""}`;
export const CONTRACT = "move/chek/sources/campaign.move";
/** A Move test, found by name: search links survive line drift. */
export const moveTest = (name: string) => `${REPO}/search?q=${encodeURIComponent(`fun ${name}`)}&type=code`;
