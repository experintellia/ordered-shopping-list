// @vitest-environment happy-dom
import { beforeEach, expect, it } from "vitest";
import { makeRoom, settle } from "./room";

// What an edit shows in the chat: the info line, the app title and the summary.

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("grocery.lang", "en");
});

it("one info line per person and session: started, then updated", async () => {
  const room = makeRoom();
  const a = await room.join("Alice");
  a.store.addItem("Milk");
  a.store.addItem("Bread");
  const b = await room.join("Bob");
  b.store.addItem("Eggs");
  b.store.addItem("Jam");
  expect(room.log.map((u) => u.info)).toEqual([
    "Alice started a shared grocery list",
    undefined,
    "Bob updated the grocery list",
    undefined,
  ]);
});

it("the summary counts items and names the last editor", async () => {
  const room = makeRoom();
  const a = await room.join("Alice");
  a.store.addItem("Milk");
  a.store.addItem("Bread");
  a.store.deleteItem(a.store.allItems()[0].id);
  expect(room.log.map((u) => u.summary)).toEqual([
    "1 item · last edit by Alice",
    "2 items · last edit by Alice",
    "1 item · last edit by Alice",
  ]);
  expect(room.log[0].document).toBe("Grocery Board");
});

it("no info line when the setting is off", async () => {
  localStorage.setItem("grocery.notify", "0");
  const room = makeRoom();
  const a = await room.join("Alice");
  a.store.addItem("Milk");
  expect(room.log).toHaveLength(1);
  expect(room.log[0].info).toBeUndefined();
});

it("the info line uses the sender's language", async () => {
  localStorage.setItem("grocery.lang", "de");
  const room = makeRoom();
  const a = await room.join("Alice");
  a.store.addItem("Milch");
  expect(room.log[0].info).toBe(
    "Alice hat eine geteilte Einkaufsliste gestartet",
  );
});

it("opening the app or receiving edits sends nothing", async () => {
  const room = makeRoom();
  const a = await room.join("Alice");
  await room.join("Bob");
  expect(room.log).toHaveLength(0);
  a.store.addItem("Milk");
  await room.join("Carol");
  await settle();
  expect(room.log).toHaveLength(1);
});
