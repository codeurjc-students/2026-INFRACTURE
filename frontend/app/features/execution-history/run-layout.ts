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

// Room kept around the drawings, in pixels: the names stay readable at any scale, so they do not grow with it.
const EDGE = { x: 44, y: 16 };
const NAME_ROOM = 60;
const NAME_WIDTH = 168;
const ROW_GAP = 14;
const LEAST_SCALE = 0.42;
const MOST_SCALE = 1.3;

export interface BoardFit {
  scale: number;
  // In pixels. Larger than the room when not even the smallest scale fits, and then it scrolls.
  width: number;
  height: number;
  // The top left corner of a drawing, in pixels.
  place: (cell: Cell) => { x: number; y: number };
}

// The largest drawings that fit in the room. What is left over spreads them apart, up to a point.
export function fitBoard(
  cells: Cell[],
  room: { width: number; height: number },
  piece: { width: number; height: number },
): BoardFit {
  const columns = Math.max(0, ...cells.map(({ column }) => column));
  const rows = Math.max(0, ...cells.map(({ row }) => row));
  // What fits between two drawings: the figure of their cable.
  const gap = room.width < 700 ? 56 : 88;
  const inner = {
    width: room.width - 2 * EDGE.x,
    height: room.height - 2 * EDGE.y,
  };
  const scale = Math.min(
    MOST_SCALE,
    Math.max(
      LEAST_SCALE,
      Math.min(
        (inner.width - columns * gap) / ((columns + 1) * piece.width),
        (inner.height - (rows + 1) * NAME_ROOM - rows * ROW_GAP) /
          ((rows + 1) * piece.height),
      ),
    ),
  );
  const own = { width: piece.width * scale, height: piece.height * scale };
  const spread = (free: number, steps: number, least: number, extra: number) =>
    steps === 0 ? 0 : Math.min(least + extra, Math.max(least, free / steps));
  const step = {
    x: spread(
      inner.width - own.width,
      columns,
      Math.max(own.width + gap, NAME_WIDTH),
      170,
    ),
    y: spread(
      inner.height - own.height - NAME_ROOM,
      rows,
      own.height + NAME_ROOM + ROW_GAP,
      80,
    ),
  };
  const used = {
    width: columns * step.x + own.width,
    height: rows * step.y + own.height + NAME_ROOM,
  };
  const width = Math.max(room.width, used.width + 2 * EDGE.x);
  const height = Math.max(room.height, used.height + 2 * EDGE.y);
  return {
    scale,
    width,
    height,
    place: ({ column, row }) => ({
      x: (width - used.width) / 2 + column * step.x,
      y: (height - used.height) / 2 + row * step.y,
    }),
  };
}
