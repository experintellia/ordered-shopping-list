// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { Peer, makeRoom, settle } from "./room";

// Concurrent edits made through the app's own store on independent peers must
// end in the same list for everyone.

beforeEach(() => localStorage.clear());

async function twoPeers() {
  const room = makeRoom();
  return { room, a: await room.join("Alice"), b: await room.join("Bob") };
}

const itemId = (p: Peer, name: string) =>
  p.store.allItems().find((i) => i.name === name)!.id;

const names = (p: Peer) =>
  p.store
    .allItems()
    .map((i) => i.name)
    .sort();

function snapshot(p: Peer) {
  return {
    items: p.store.allItems().sort((x, y) => (x.id < y.id ? -1 : 1)),
    order: p.store.effectiveAisleOrder(),
    overrides: p.store.exportState().overrides,
    groups: p.store.customAisles(),
  };
}

describe("convergence", () => {
  it("concurrent adds from two peers: both see all items", async () => {
    const { a, b } = await twoPeers();
    b.offline();
    a.store.addItem("Milk");
    a.store.addItem("Apples");
    b.store.addItem("Chicken");
    b.store.addItem("Bread");
    await b.online();
    expect(names(a)).toEqual(["Apples", "Bread", "Chicken", "Milk"]);
    expect(snapshot(b)).toEqual(snapshot(a));
  });

  it("the same item added by both ends up on the list once", async () => {
    const { a, b } = await twoPeers();
    b.offline();
    a.store.addItem("Tomatoes");
    b.store.addItem("tomato");
    await b.online();
    expect(a.store.allItems()).toHaveLength(1);
    expect(snapshot(b)).toEqual(snapshot(a));
  });

  it("concurrent check and move of the same item both survive", async () => {
    const { a, b } = await twoPeers();
    a.store.addItem("Olive Oil");
    await settle();
    b.offline();
    a.store.toggleChecked(itemId(a, "Olive Oil"));
    b.store.recategorize(itemId(b, "Olive Oil"), "Household");
    await b.online();
    expect(a.store.allItems()).toMatchObject([
      { checked: true, category: "Household" },
    ]);
    expect(snapshot(b)).toEqual(snapshot(a));
  });

  it("deleting beats a concurrent check", async () => {
    const { a, b } = await twoPeers();
    a.store.addItem("Milk");
    await settle();
    b.offline();
    a.store.deleteItem(itemId(a, "Milk"));
    b.store.toggleChecked(itemId(b, "Milk"));
    await b.online();
    expect(names(a)).toEqual([]);
    expect(names(b)).toEqual([]);
  });

  it("a corrected aisle applies when a peer adds that name", async () => {
    const { a, b } = await twoPeers();
    a.store.addItem("Ketchup");
    a.store.recategorize(itemId(a, "Ketchup"), "Snacks");
    a.store.renameItem(itemId(a, "Ketchup"), "Mustard"); // frees the name
    await settle();
    b.store.addItem("ketchup");
    expect(b.store.allItems().find((i) => i.name === "ketchup")).toMatchObject({
      category: "Snacks",
      addedBy: "Bob",
    });
  });

  it("an import replaces the list for everyone", async () => {
    const { a, b } = await twoPeers();
    a.store.addItem("Milk");
    const file = a.store.exportState();
    b.store.addItem("Bread");
    b.store.addCustomAisle("Garage");
    await settle();
    a.store.importState(file);
    await settle();
    expect(names(b)).toEqual(["Milk"]);
    expect(b.store.customAisles()).toEqual([]);
    expect(snapshot(b)).toEqual(snapshot(a));
  });

  it("a late joiner gets everything, whatever order updates arrive in", async () => {
    const { room, a, b } = await twoPeers();
    a.store.addItem("Milk");
    b.store.addItem("Bread");
    a.store.toggleChecked(itemId(a, "Milk"));
    b.store.addCustomAisle("Garage");
    b.store.recategorize(itemId(b, "Bread"), "Garage");
    a.store.moveAisle("Garage", 0);
    await settle();
    const expected = snapshot(a);
    expect(snapshot(b)).toEqual(expected);
    expect(snapshot(await room.join("Carol"))).toEqual(expected);

    room.log.reverse();
    room.log.push(...room.log); // and every update twice
    expect(snapshot(await room.join("Dave"))).toEqual(expected);
  });
});
