/** Counts the times the operator went to the search box, so a finishing search does not take the keyboard from them. */
let count = 0;
export const searchFocusCount = (): number => count;
export const noteSearchFocus = (): void => { count += 1; };
