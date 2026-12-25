/** The address would bring back the lab as it was shared, for example after a reload. */
export function forgetLink(): void {
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
}
