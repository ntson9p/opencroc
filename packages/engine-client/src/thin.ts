/**
 * Chooses about `most` points of several curves over the same moments, so that the
 * picture stays nearly the same. The newest half stays as it is. The time before is
 * divided into equal spans. Of each span, every curve keeps its first, lowest,
 * highest and last point.
 *
 * Equal spans of time matter: if old points were thinned out by their number, each
 * further call would leave less of the beginning, until only a line is left.
 */
export function simplified(
  times: readonly number[],
  curves: readonly (readonly number[])[],
  most: number,
): number[] {
  const count = times.length;
  if (count <= most) return times.map((_, index) => index);
  const recent = count - Math.floor(most / 2);
  const start = times[0] ?? 0;
  const length = (times[recent] ?? 0) - start;
  const spans = Math.max(Math.floor(most / 2 / (2 * curves.length + 2)), 1);
  const spanOf = (index: number) =>
    Math.min(Math.floor((((times[index] ?? 0) - start) / length) * spans), spans - 1);
  const kept: number[] = [];
  for (let from = 0; from < recent; ) {
    const span = spanOf(from);
    let to = from + 1;
    while (to < recent && spanOf(to) === span) to += 1;
    const chosen = new Set([from, to - 1]);
    for (const curve of curves) {
      let [low, high] = [-1, -1];
      for (let at = from; at < to; at += 1) {
        const value = curve[at] ?? Number.NaN;
        if (Number.isNaN(value)) continue;
        if (low < 0 || value < (curve[low] ?? 0)) low = at;
        if (high < 0 || value > (curve[high] ?? 0)) high = at;
      }
      if (low >= 0) chosen.add(low).add(high);
    }
    kept.push(...[...chosen].sort((one, other) => one - other));
    from = to;
  }
  for (let index = recent; index < count; index += 1) kept.push(index);
  return kept;
}
