/** A wire between two ends, by their numbers. */
export type Edge = readonly [from: number, to: number];

/**
 * How currents divide in one net of wires. The engine knows only what flows into
 * each part; how parallel wires share it cannot be known, so all wires count as
 * equal small resistances.
 *
 * Returns one row per wire: its current from `from` to `to` is the sum of the
 * row's numbers times the currents that enter the net at each end. The currents
 * must add up to 0.
 */
export function shares(ends: number, edges: readonly Edge[]): Float64Array[] {
  // Potentials for a current of 1 that enters at one end and leaves at the last.
  const size = ends - 1;
  const matrix = Array.from({ length: size }, (_, row) => {
    const numbers = new Float64Array(2 * size);
    numbers[size + row] = 1;
    return numbers;
  });
  const add = (row: number, column: number, value: number) => {
    const numbers = matrix[row];
    if (numbers && column < size) numbers[column] = (numbers[column] ?? 0) + value;
  };
  for (const [from, to] of edges) {
    if (from === to) continue;
    add(from, from, 1);
    add(to, to, 1);
    add(from, to, -1);
    add(to, from, -1);
  }
  // Gauss and Jordan. The matrix is positive definite, so no rows are swapped.
  for (const [pivot, row] of matrix.entries()) {
    const head = row[pivot] || 1;
    for (let k = pivot; k < 2 * size; k += 1) row[k] = (row[k] ?? 0) / head;
    for (const other of matrix) {
      const factor = other === row ? 0 : (other[pivot] ?? 0);
      if (factor === 0) continue;
      for (let k = pivot; k < 2 * size; k += 1) other[k] = (other[k] ?? 0) - factor * (row[k] ?? 0);
    }
  }
  return edges.map(([from, to]) =>
    Float64Array.from({ length: ends }, (_, end) => {
      if (end === size) return 0;
      const potential = (at: number) => matrix[at]?.[size + end] ?? 0;
      const share = potential(from) - potential(to);
      return Math.abs(share) < 1e-12 ? 0 : share;
    }),
  );
}
