// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { CATEGORIES } from "../src/categories";
import { Peer, makeRoom, settle } from "./room";

async function twoPeers() {
  const room = makeRoom();
  return { room, a: await room.join("Alice"), b: await room.join("Bob") };
}

const visible = (p: Peer) =>
  p.vis.visibleGroups("session").flatMap((g) => g.items.map((i) => i.name));

const itemId = (p: Peer, name: string) =>
  p.store.allItems().find((i) => i.name === name)!.id;

describe("concurrent aisle reorders", () => {
  it("keep every aisle once and apply both moves", async () => {
    const { room, a, b } = await twoPeers();
    b.offline();
    a.store.moveAisle("Bakery", 0);
    b.store.moveAisle("Frozen", 10);
    await b.online();

    const order = a.store.effectiveAisleOrder();
    expect([...order].sort()).toEqual([...CATEGORIES].sort());
    expect(order[0]).toBe("Bakery");
    expect(order[10]).toBe("Frozen");
    expect(b.store.effectiveAisleOrder()).toEqual(order);
    const reopened = await room.join("Alice");
    expect(reopened.store.effectiveAisleOrder()).toEqual(order);
  });

  it("converge when both move the same aisle or use the same slot", async () => {
    const { a, b } = await twoPeers();
    b.offline();
    a.store.moveAisle("Other", 0);
    b.store.moveAisle("Other", 5);
    a.store.moveAisle("Snacks", 3);
    b.store.moveAisle("Frozen", 2);
    await b.online();
    const order = a.store.effectiveAisleOrder();
    expect([...order].sort()).toEqual([...CATEGORIES].sort());
    expect(b.store.effectiveAisleOrder()).toEqual(order);
  });

  it("place the aisle exactly where asked, however often it is repeated", async () => {
    const { a, b } = await twoPeers();
    // always inserting into the same gap exhausts the space between positions
    const expected: string[] = [...CATEGORIES];
    for (let i = 0; i < 200; i++) {
      const cat = expected[2];
      expected.splice(2, 1);
      expected.splice(1, 0, cat);
      a.store.moveAisle(cat, 1);
      expect(a.store.effectiveAisleOrder()).toEqual(expected);
    }
    await settle();
    expect(b.store.effectiveAisleOrder()).toEqual(expected);
  });

  it("repair an order that already contains duplicates", async () => {
    const { room, a } = await twoPeers();
    const order = [...CATEGORIES].reverse();
    // what v0.4 left in the shared document
    a.store.ydoc
      .getArray<string>("aisleOrder")
      .insert(0, [...order, ...CATEGORIES, ...CATEGORIES]);
    a.store.flush();
    await settle();
    const late = await room.join("Carol");
    for (const p of [a, late]) {
      expect(p.store.effectiveAisleOrder()).toEqual(order);
      expect(p.store.ydoc.getArray("aisleOrder").length).toBe(11);
    }
  });

  it("repair an imported file with duplicates", async () => {
    const { a } = await twoPeers();
    a.store.importState({
      ...a.store.exportState(),
      aisleOrder: ["Bakery", ...CATEGORIES, ...CATEGORIES],
    });
    expect(a.store.effectiveAisleOrder()).toHaveLength(11);
    expect(a.store.exportState().aisleOrder).toHaveLength(11);
    expect(a.store.effectiveAisleOrder()[0]).toBe("Bakery");
  });

  it("deleting a group leaves the other aisles where they were", async () => {
    const { a } = await twoPeers();
    a.store.importState({
      ...a.store.exportState(),
      aisleOrder: ["Garage", ...CATEGORIES],
      customAisles: ["Garage"],
    });
    a.store.moveAisle("Snacks", 3);
    const before = a.store.effectiveAisleOrder();
    a.store.deleteCustomAisle("Garage");
    expect(a.store.effectiveAisleOrder()).toEqual(before.slice(1));
  });
});

describe("concurrent group creation", () => {
  it("creates the group once, with both peers' items in it", async () => {
    const { a, b } = await twoPeers();
    b.offline();
    for (const [p, group, item] of [
      [a, "Garage", "Gizmo"],
      [b, "garage", "Widget"],
    ] as const) {
      p.store.addCustomAisle(group);
      p.store.addItem(item);
      p.store.recategorize(itemId(p, item), group);
    }
    await b.online();

    expect(a.store.customAisles()).toHaveLength(1);
    const [group] = a.store.customAisles();
    for (const p of [a, b]) {
      expect(p.store.customAisles()).toEqual([group]);
      expect(p.store.ydoc.getArray("customAisles").length).toBe(1);
      expect(p.store.allItems().map((i) => i.category)).toEqual([group, group]);
      expect(p.store.effectiveAisleOrder()).toHaveLength(12);
    }

    b.store.deleteCustomAisle(group);
    await settle();
    expect(a.store.customAisles()).toEqual([]);
    expect(a.store.effectiveAisleOrder()).toHaveLength(11);
  });
});

describe("'Hide after restart' with several people", () => {
  it("keeps an item a peer checks visible until restart", async () => {
    const { room, a, b } = await twoPeers();
    a.store.addItem("Milk");
    await settle();
    b.store.toggleChecked(itemId(b, "Milk"));
    await settle();
    expect(a.store.allItems()[0].checked).toBe(true);
    expect(visible(a)).toEqual(["Milk"]);

    const reopened = await room.join("Alice");
    expect(visible(reopened)).toEqual([]);
  });

  it("keeps an item visible when it merges with a peer's checked one", async () => {
    const { a, b } = await twoPeers();
    b.offline();
    b.store.addItem("Milk");
    b.store.toggleChecked(itemId(b, "Milk"));
    a.store.addItem("milk");
    await b.online();
    expect(a.store.allItems()).toHaveLength(1);
    expect(visible(a)).toHaveLength(1);
  });
});

describe("undo delete", () => {
  it("restores the item and its learned aisle for everyone", async () => {
    const { a, b } = await twoPeers();
    a.store.addItem("Pasta");
    a.store.recategorize(itemId(a, "Pasta"), "Produce");
    a.store.toggleChecked(itemId(a, "Pasta"));
    await settle();
    const before = b.store.exportState();

    const deleted = a.store.deleteItem(itemId(a, "Pasta"))!;
    await settle();
    expect(b.store.allItems()).toEqual([]);
    a.store.restoreItem(deleted);
    await settle();
    const after = b.store.exportState();
    expect(after.items).toEqual(before.items);
    expect(after.overrides).toEqual({ pasta: "Produce" });
    expect(visible(a)).toEqual(["Pasta"]);
  });

  it("does nothing if a peer re-added the item meanwhile", async () => {
    const { a, b } = await twoPeers();
    a.store.addItem("Pasta");
    await settle();
    const deleted = a.store.deleteItem(itemId(a, "Pasta"))!;
    await settle();
    b.store.addItem("pasta");
    await settle();
    a.store.restoreItem(deleted);
    expect(a.store.allItems().map((i) => i.name)).toEqual(["pasta"]);
  });
});

// Open bugs. it.fails passes while the bug exists and fails once it is fixed:
// change it to a plain it() then.
describe("known bugs", () => {
  it.fails(
    "renaming to a name bought earlier keeps the item open",
    async () => {
      const { room, a } = await twoPeers();
      a.store.addItem("Milk");
      a.store.toggleChecked(itemId(a, "Milk"));
      await settle();
      const reopened = await room.join("Alice");
      reopened.store.addItem("Mlk");
      reopened.store.renameItem(itemId(reopened, "Mlk"), "Milk");
      await settle();
      expect(reopened.store.allItems().map((i) => i.checked)).toEqual([false]);
    },
  );

  it.fails(
    "an item moved into a group a peer deletes goes to Other",
    async () => {
      const { a, b } = await twoPeers();
      a.store.addCustomAisle("Garage");
      a.store.addItem("Gizmo");
      await settle();
      b.offline();
      b.store.recategorize(itemId(b, "Gizmo"), "Garage");
      a.store.deleteCustomAisle("Garage");
      await b.online();
      expect(a.store.allItems().map((i) => i.category)).toEqual(["Other"]);
    },
  );
});

describe("importing files", () => {
  const file = (over: object) => ({
    version: 1 as const,
    exportedAt: 0,
    items: [],
    aisleOrder: [],
    overrides: {},
    customAisles: [],
    ...over,
  });

  it("leaves the list alone when the file is damaged", async () => {
    const { a, b } = await twoPeers();
    a.store.addItem("Milk");
    await settle();
    const damaged = [
      { items: [null] },
      { items: ["Milk"] },
      { items: [{ name: { toString: 1 } }] },
      { customAisles: [{ toString: 1 }] },
    ];
    for (const over of damaged) {
      expect(() => a.store.importState(file(over) as never)).toThrow();
    }
    a.store.addItem("Bread");
    await settle();
    const names = b.store.allItems().map((i) => i.name);
    expect(names.sort()).toEqual(["Bread", "Milk"]);
  });

  // v0.4.1 left groups out of aisleOrder until the next reorder
  it.each([
    ["the default order", (_: string[]) => [] as string[]],
    ["a custom order", (builtIn: string[]) => [...builtIn].reverse()],
  ])("keeps the order when a group is deleted, with %s", async (_, order) => {
    const { a, b } = await twoPeers();
    const builtIn = a.store.effectiveAisleOrder();
    a.store.importState(
      file({
        aisleOrder: order(builtIn),
        customAisles: ["Garage", "Pets", "Garden"],
      }),
    );
    const expected = order(builtIn).length ? order(builtIn) : builtIn;
    expect(a.store.effectiveAisleOrder()).toEqual([
      ...expected,
      "Garage",
      "Pets",
      "Garden",
    ]);
    a.store.moveAisle("Snacks", builtIn.length); // between Garage and Pets
    const before = a.store.effectiveAisleOrder();
    expect(before.slice(-4)).toEqual(["Garage", "Snacks", "Pets", "Garden"]);
    a.store.deleteCustomAisle("Garage");
    await settle();
    for (const p of [a, b]) {
      expect(p.store.effectiveAisleOrder()).toEqual(
        before.filter((x) => x !== "Garage"),
      );
    }
  });
});
