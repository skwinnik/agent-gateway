// Number collisions before filtering so a selection keeps its label as options disappear.
export function listLabels(entries: Iterable<[string, string]>) {
  const labels = new Map(entries);
  const counts = new Map<string, number>();
  for (const name of labels.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  const positions = new Map<string, number>();
  for (const [id, name] of labels) {
    if (counts.get(name) === 1) continue;
    let position = positions.get(name) ?? 0;
    do {
      position++;
    } while (counts.has(`${name} (${position})`));
    positions.set(name, position);
    labels.set(id, `${name} (${position})`);
  }
  return labels;
}
