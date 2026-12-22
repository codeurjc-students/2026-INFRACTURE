export interface Cell {
  column: number;
  row: number;
}

interface Link {
  from: string;
  to: string;
}

// A run does not keep where its components were, so they are placed by the way the work travels: each one
// a column after whoever calls it.
export function layOut(keys: string[], links: Link[]): Map<string, Cell> {
  const forward = withoutLoops(keys, links);
  const columns = new Map(keys.map((key) => [key, 0]));
  for (let pass = 0; pass < keys.length; pass++) {
    for (const { from, to } of forward) {
      columns.set(to, Math.max(columns.get(to)!, columns.get(from)! + 1));
    }
  }

  // A connection that jumps over a column keeps a free row in it, so it does not cross a component.
  const last = Math.max(0, ...columns.values());
  const places: { id: string; parents: string[] }[][] = Array.from(
    { length: last + 1 },
    () => [],
  );
  const parents = new Map<string, string[]>(keys.map((key) => [key, []]));
  for (const { from, to } of forward) {
    let before = from;
    for (
      let column = columns.get(from)! + 1;
      column < columns.get(to)!;
      column++
    ) {
      const id = `${from}>${to}@${column}`;
      places[column].push({ id, parents: [before] });
      before = id;
    }
    parents.get(to)!.push(before);
  }
  for (const key of [...keys].reverse())
    places[columns.get(key)!].unshift({ id: key, parents: parents.get(key)! });

  const rows = new Map<string, number>();
  for (const column of places) {
    const wish = new Map(
      column.map(({ id, parents: before }) => [
        id,
        before.length > 0
          ? before.reduce((sum, one) => sum + rows.get(one)!, 0) / before.length
          : 0,
      ]),
    );
    [...column]
      .sort((a, b) => wish.get(a.id)! - wish.get(b.id)!)
      .forEach(({ id }, i) => rows.set(id, i - (column.length - 1) / 2));
  }
  const top = Math.min(0, ...keys.map((key) => rows.get(key)!));
  return new Map(
    keys.map((key) => [
      key,
      { column: columns.get(key)!, row: rows.get(key)! - top },
    ]),
  );
}

// Services may call each other in a circle: the connection that closes it does not move anything.
function withoutLoops(keys: string[], links: Link[]) {
  const forward: Link[] = [];
  const open = new Set<string>();
  const done = new Set<string>();
  function visit(key: string) {
    open.add(key);
    for (const link of links.filter(({ from }) => from === key)) {
      if (open.has(link.to) || !keys.includes(link.to)) continue;
      forward.push(link);
      if (!done.has(link.to)) visit(link.to);
    }
    open.delete(key);
    done.add(key);
  }
  for (const key of keys) if (!done.has(key)) visit(key);
  return forward;
}
