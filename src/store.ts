import * as Y from "yjs";
import WebxdcProvider from "y-webxdc";
import { categorize, normalize } from "./categorizer";
import { CATEGORIES } from "./categories";
import { resolveLang, t } from "./i18n";

// An "aisle" / category is a free string: a built-in category key or a
// user-created custom group name.
export type Aisle = string;

export interface Item {
  id: string;
  name: string;
  category: Aisle;
  checked: boolean;
  addedBy: string;
  ts: number;
}

// --- shared document ----------------------------------------------------------

const ydoc = new Y.Doc();

/** id -> Y.Map<{name, category, checked, addedBy, ts}> */
const yItems = ydoc.getMap<Y.Map<unknown>>("items");
/** starting store layout from an import or an older version; read-only
 *  otherwise. Reorders go to yAislePos, never here (see moveAisle). */
const yAisleOrder = ydoc.getArray<string>("aisleOrder");
/** aisle -> sort position, only for aisles that were moved or created */
const yAislePos = ydoc.getMap<number>("aislePos");
/** normalizedName -> Aisle, shared learned recategorizations */
const yOverrides = ydoc.getMap<string>("overrides");
/** user-created custom group names (shared) */
const yCustomAisles = ydoc.getArray<string>("customAisles");

const webxdc = window.webxdc;

// True only when this session created the list from empty (see addItem). The
// info line shown in chat is gated to the first sync per session by y-webxdc, so
// this only needs to be right by then — addItem's synchronous flush() ensures it.
let freshStart = false;

// Reopening the app replays the whole chat history through the same listener as
// live updates. The host resolves this promise once that replay is done.
let historyLoaded = false;

const provider = new WebxdcProvider({
  webxdc: {
    sendUpdate: (update, descr) => webxdc.sendUpdate(update, descr),
    setUpdateListener: async (listener, serial) => {
      await webxdc.setUpdateListener(listener, serial);
      historyLoaded = true;
    },
  },
  ydoc,
  autosaveInterval: 10 * 1000,
  getEditInfo: () => {
    const me = webxdc.selfName || webxdc.selfAddr || "someone";
    const count = yItems.size;
    // Per-device opt-out of the chat info message (settings toggle).
    const notify = localStorage.getItem("grocery.notify") !== "0";
    const info = t(freshStart ? "info_started" : "info_updated", resolveLang());
    return {
      document: "Grocery Board",
      summary: `${count} item${count === 1 ? "" : "s"} · last edit by ${me}`,
      // undefined → y-webxdc sends no info line, so the chat stays quiet.
      startinfo: notify ? info.replace("{name}", me) : undefined,
    };
  },
  resendAllUpdates: false,
});

// Flush immediately on local edits so peers see changes without waiting for the
// autosave tick (autosave remains the safety net / batcher).
export function flush(): void {
  provider.syncToChatPeers();
}

// --- subscriptions (also feeds React's useSyncExternalStore) ------------------

type Listener = () => void;
const listeners = new Set<Listener>();
let version = 0;

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Monotonic snapshot token: changes whenever shared state changes. */
export function getSnapshot(): number {
  return version;
}

function notify(): void {
  version++;
  scheduleCleanup();
  for (const fn of listeners) fn();
}

yItems.observeDeep((events) => {
  if (historyLoaded) trackChecks(events);
  notify();
});
yAisleOrder.observe(notify);
yAislePos.observe(notify);
yOverrides.observe(notify);
yCustomAisles.observe(notify);

// Items checked by anyone during THIS app session (reset on reload). Used by the
// "keep just-checked items visible until restart" visibility mode so a misclick
// can be corrected, and an item a peer checks doesn't vanish as if deleted,
// without revealing the whole backlog of completed items. Not synced — it is a
// per-device, per-session affordance.
const sessionChecked = new Set<string>();
export function wasCheckedThisSession(id: string): boolean {
  return sessionChecked.has(id);
}

function trackChecks(events: Y.YEvent<Y.AbstractType<unknown>>[]): void {
  for (const e of events) {
    if (!(e.target instanceof Y.Map) || e.target === yItems) continue;
    const change = e.changes.keys.get("checked");
    if (change && !change.oldValue && e.target.get("checked")) {
      sessionChecked.add(String(e.path[0]));
    }
  }
}

// --- reads --------------------------------------------------------------------

function itemFromMap(id: string, m: Y.Map<unknown>): Item {
  return {
    id,
    name: (m.get("name") as string) ?? "",
    category: (m.get("category") as string) ?? "Other",
    checked: Boolean(m.get("checked")),
    addedBy: (m.get("addedBy") as string) ?? "",
    ts: (m.get("ts") as number) ?? 0,
  };
}

export function allItems(): Item[] {
  // An item can point to a group that a peer deleted at the same time. Show it
  // in Other, but don't write that: the group may just not have arrived yet.
  const known = new Map(knownAisles().map((a) => [aisleKey(a), a]));
  const out: Item[] = [];
  yItems.forEach((m, id) => {
    const item = itemFromMap(id, m);
    item.category = known.get(aisleKey(item.category)) ?? "Other";
    out.push(item);
  });
  return out;
}

/** Group names are unique regardless of case. */
const aisleKey = (name: Aisle) => name.toLowerCase();

/** First occurrence wins, so all peers pick the same survivor. */
function uniqueBy(list: string[], key: (s: string) => string): string[] {
  const seen = new Set<string>();
  return list.filter((s) => !seen.has(key(s)) && seen.add(key(s)));
}

export function customAisles(): Aisle[] {
  // two peers creating the same group at once leave two entries until cleanup()
  return uniqueBy(yCustomAisles.toArray(), aisleKey);
}

/** Every known aisle: built-in categories plus custom groups. */
export function knownAisles(): Aisle[] {
  return [...CATEGORIES, ...customAisles()];
}

/** Sort position of every aisle: its explicit position if it has one, otherwise
 *  its index in the starting layout. */
function aislePositions(): Map<Aisle, number> {
  const base = uniqueBy([...yAisleOrder.toArray(), ...knownAisles()], (a) => a);
  const pos = new Map(base.map((a, i) => [a, i]));
  yAislePos.forEach((p, a) => pos.set(a, p));
  return pos;
}

/** All known aisles, each exactly once, in the shared store layout. */
export function effectiveAisleOrder(): Aisle[] {
  const pos = aislePositions();
  // peers can pick the same position concurrently; break ties by name
  return knownAisles().sort(
    (a, b) => pos.get(a)! - pos.get(b)! || (a < b ? -1 : 1),
  );
}

export interface AisleGroup {
  category: Aisle;
  items: Item[];
}

/** Items grouped by aisle in effective order. Within an aisle, unchecked items
 *  come first (checked sink to the bottom), then by insertion time. */
export function itemsByAisle(): AisleGroup[] {
  const byCat = new Map<Aisle, Item[]>();
  for (const cat of effectiveAisleOrder()) byCat.set(cat, []);
  for (const item of allItems()) byCat.get(item.category)!.push(item);
  const sortItems = (a: Item, b: Item) =>
    Number(a.checked) - Number(b.checked) || a.ts - b.ts;
  const groups: AisleGroup[] = [];
  for (const cat of byCat.keys()) {
    const items = byCat.get(cat)!.sort(sortItems);
    groups.push({ category: cat, items });
  }
  return groups;
}

/** Distinct names of currently-checked ("closed"), non-deleted items — the
 *  source for add-field autocomplete. */
export function checkedItemNames(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of allItems()) {
    if (!item.checked) continue;
    const key = item.name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item.name);
    }
  }
  return out;
}

// --- writes -------------------------------------------------------------------

let idCounter = 0;
function newId(): string {
  // clientID makes ids unique across peers without needing Math.random/Date.
  idCounter += 1;
  return `${ydoc.clientID.toString(36)}-${idCounter.toString(36)}-${yItems.size}`;
}

function findItemIdByName(name: string): string | null {
  const key = normalize(name);
  let found: string | null = null;
  yItems.forEach((m, id) => {
    if (!found && normalize(m.get("name") as string) === key) found = id;
  });
  return found;
}

export function addItem(rawName: string): void {
  const name = rawName.trim();
  if (!name) return;
  // dedupe by name: never create a second item with the same (normalized) name.
  const existing = findItemIdByName(name);
  if (existing) {
    const m = yItems.get(existing);
    if (m && m.get("checked")) {
      m.set("checked", false); // re-adding a bought item brings it back
      flush();
    }
    return;
  }
  // ponytail: a peer re-adding to a fully-emptied list also reads "started"; acceptable edge.
  if (yItems.size === 0) freshStart = true;
  const category = categorize(name, yOverrides, resolveLang());
  ydoc.transact(() => {
    const m = new Y.Map<unknown>();
    yItems.set(newId(), m);
    m.set("name", name);
    m.set("category", category);
    m.set("checked", false);
    m.set("addedBy", webxdc.selfName || webxdc.selfAddr || "");
    m.set("ts", Date.now());
  });
  flush();
}

// Repair what concurrent edits can leave behind. Scheduled off the observe path.
let cleanupPending = false;
function scheduleCleanup(): void {
  if (cleanupPending) return;
  cleanupPending = true;
  queueMicrotask(() => {
    cleanupPending = false;
    dedupe();
    dedupeAisles();
  });
}

/** Delete repeated entries, keeping the first. Every peer keeps the same one, so
 *  concurrent cleanups can't delete an entry entirely. */
function pruneDuplicates(
  arr: Y.Array<string>,
  key: (s: string) => string,
): void {
  const keys = arr.toArray().map(key);
  for (let i = keys.length - 1; i > 0; i--) {
    if (keys.indexOf(keys[i]) < i) arr.delete(i, 1);
  }
}

// Collapse groups created twice, and aisle orders that older versions repeated
// when two peers reordered at once.
function dedupeAisles(): void {
  let changed = false;
  ydoc.transact((tr) => {
    pruneDuplicates(yCustomAisles, aisleKey);
    pruneDuplicates(yAisleOrder, (a) => a);
    // "garage" lost to "Garage": bring its items and corrections along
    const known = new Map(knownAisles().map((a) => [aisleKey(a), a]));
    const survivor = (a: Aisle) => known.get(aisleKey(a)) ?? a;
    yItems.forEach((m) => {
      const cat = m.get("category") as Aisle | undefined;
      if (cat && survivor(cat) !== cat) m.set("category", survivor(cat));
    });
    yOverrides.forEach((cat, name) => {
      if (survivor(cat) !== cat) yOverrides.set(name, survivor(cat));
    });
    changed = tr.changed.size > 0;
  });
  if (changed) flush();
}

// Collapse duplicate-named items (e.g. created by two peers adding the same
// thing concurrently). Deterministic across peers — keep the earliest by
// (ts, id), merge "checked" if any duplicate was checked, delete the rest — so
// every peer converges on the same result.
function dedupe(): void {
  const groups = new Map<string, string[]>();
  yItems.forEach((m, id) => {
    const key = normalize(m.get("name") as string);
    const arr = groups.get(key);
    if (arr) arr.push(id);
    else groups.set(key, [id]);
  });

  const toDelete: string[] = [];
  const toCheck: string[] = [];
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    ids.sort((a, b) => {
      const ta = yItems.get(a)!.get("ts") as number;
      const tb = yItems.get(b)!.get("ts") as number;
      return ta - tb || (a < b ? -1 : 1);
    });
    const keep = ids[0];
    const anyChecked = ids.some((id) => yItems.get(id)!.get("checked"));
    // if a duplicate was on screen, the merged item must not vanish either
    const wasVisible = (id: string) =>
      !yItems.get(id)!.get("checked") || sessionChecked.has(id);
    if (historyLoaded && anyChecked && ids.some(wasVisible)) {
      sessionChecked.add(keep);
    }
    for (let i = 1; i < ids.length; i++) toDelete.push(ids[i]);
    if (anyChecked && !yItems.get(keep)!.get("checked")) toCheck.push(keep);
  }
  if (!toDelete.length && !toCheck.length) return;

  ydoc.transact(() => {
    for (const id of toCheck) yItems.get(id)?.set("checked", true);
    for (const id of toDelete) yItems.delete(id);
  });
  flush();
}

export function toggleChecked(id: string): void {
  const m = yItems.get(id);
  if (!m) return;
  const nowChecked = !m.get("checked");
  if (nowChecked) sessionChecked.add(id);
  m.set("checked", nowChecked);
  flush();
}

export function renameItem(id: string, rawName: string): void {
  const name = rawName.trim();
  const m = yItems.get(id);
  if (!m || !name) return;
  const key = normalize(name);
  ydoc.transact(() => {
    // Take over an item that already has this name. Unlike dedupe(), stay open
    // if either is open: a purchase from earlier must not tick this one.
    yItems.forEach((other, otherId) => {
      if (otherId === id || normalize(other.get("name") as string) !== key) {
        return;
      }
      if (!other.get("checked")) m.set("checked", false);
      yItems.delete(otherId);
    });
    m.set("name", name);
    // re-resolve category for the new name (respecting existing overrides)
    m.set("category", categorize(name, yOverrides, resolveLang()));
  });
  flush();
}

/** What deleteItem removed, so restoreItem can bring it back. */
export interface DeletedItem {
  item: Item;
  override?: Aisle;
}

export function deleteItem(id: string): DeletedItem | null {
  const m = yItems.get(id);
  if (!m) return null;
  const item = itemFromMap(id, m);
  const key = normalize(item.name);
  const override = yOverrides.get(key);
  ydoc.transact(() => {
    yItems.delete(id);
    // also forget any manual aisle correction learned for this name
    yOverrides.delete(key);
  });
  flush();
  return { item, override };
}

/** Undo a deleteItem for everyone. No-op if the item was re-added meanwhile. */
export function restoreItem({ item, override }: DeletedItem): void {
  if (yItems.has(item.id) || findItemIdByName(item.name)) return;
  const known = knownAisles();
  const { id, ...fields } = item;
  // its group may have been deleted in the meantime
  if (!known.includes(fields.category)) fields.category = "Other";
  const key = normalize(item.name);
  ydoc.transact(() => {
    yItems.set(id, new Y.Map<unknown>(Object.entries(fields)));
    if (override && known.includes(override) && !yOverrides.has(key)) {
      yOverrides.set(key, override);
    }
  });
  flush();
}

/** Manually move an item to a different aisle and remember the correction for
 *  everyone via the shared overrides map (keyed by normalized name). */
export function recategorize(id: string, category: Aisle): void {
  const m = yItems.get(id);
  if (!m) return;
  const name = m.get("name") as string;
  ydoc.transact(() => {
    m.set("category", category);
    yOverrides.set(normalize(name), category);
  });
  flush();
}

/**
 * Move an aisle to index `to` of the effective order. Only the moved aisle's
 * position is written (halfway between its new neighbours), so moves made by
 * several peers at once merge instead of overwriting or duplicating the order.
 */
export function moveAisle(category: Aisle, to: number): void {
  const order = effectiveAisleOrder();
  const from = order.indexOf(category);
  if (from === -1 || to === from || to < 0 || to >= order.length) return;
  order.splice(from, 1);
  const pos = aislePositions();
  const before = to > 0 ? pos.get(order[to - 1])! : pos.get(order[0])! - 2;
  const after = to < order.length ? pos.get(order[to])! : before + 2;
  const mid = (before + after) / 2;
  order.splice(to, 0, category);
  ydoc.transact(() => {
    if (before < mid && mid < after) yAislePos.set(category, mid);
    // no room left between the neighbours: space everything out again
    else order.forEach((a, i) => yAislePos.set(a, i));
  });
  flush();
}

// --- custom groups ------------------------------------------------------------

/** Create a custom group. Items only ever enter it via a manual move — it is
 *  never an auto-categorization target. No-op on blank/duplicate names. */
export function addCustomAisle(rawName: string): void {
  const name = rawName.trim();
  if (!name) return;
  if (knownAisles().some((a) => aisleKey(a) === aisleKey(name))) return;
  ydoc.transact(() => {
    const last = Math.max(...aislePositions().values());
    yCustomAisles.push([name]);
    yAislePos.set(name, last + 1);
  });
  flush();
}

/** Delete a custom group; its items fall back to "Other". */
export function deleteCustomAisle(name: Aisle): void {
  if (!isCustomAisle(name)) return;
  ydoc.transact(() => {
    // every copy, in case a concurrent duplicate isn't cleaned up yet
    const all = yCustomAisles.toArray();
    for (let i = all.length - 1; i >= 0; i--) {
      if (aisleKey(all[i]) === aisleKey(name)) yCustomAisles.delete(i, 1);
    }
    yItems.forEach((m) => {
      if (m.get("category") === name) m.set("category", "Other");
    });
    // stays in yAisleOrder: removing it there would shift the other aisles
    yAislePos.delete(name);
  });
  flush();
}

export function isCustomAisle(name: Aisle): boolean {
  return customAisles().includes(name);
}

// --- import / export ----------------------------------------------------------

export interface ExportData {
  version: 1;
  exportedAt: number;
  items: Array<{
    name: string;
    category: string;
    checked: boolean;
    addedBy: string;
    ts: number;
  }>;
  aisleOrder: string[];
  overrides: Record<string, string>;
  customAisles: string[];
}

/** Serialize the full shared state for export. */
export function exportState(): ExportData {
  return {
    version: 1,
    exportedAt: Date.now(),
    items: allItems().map(({ name, category, checked, addedBy, ts }) => ({
      name,
      category,
      checked,
      addedBy,
      ts,
    })),
    // empty while the household still uses the default layout
    aisleOrder:
      yAisleOrder.length || yAislePos.size ? effectiveAisleOrder() : [],
    overrides: Object.fromEntries(yOverrides.entries()) as Record<
      string,
      string
    >,
    customAisles: customAisles(),
  };
}

/** Replace the entire shared state from exported data (syncs to peers). */
export function importState(data: ExportData): void {
  if (!data || data.version !== 1 || !Array.isArray(data.items)) {
    throw new Error("Unrecognized import format");
  }
  // Read the whole file before touching the list: Yjs has no rollback, so an
  // error halfway through the transaction would wipe the list for everyone.
  const items = data.items.map((it) => {
    if (!it || typeof it !== "object") {
      throw new Error("Unrecognized import format");
    }
    return Object.entries({
      name: String(it.name ?? ""),
      category: String(it.category ?? "Other"),
      checked: Boolean(it.checked),
      addedBy: String(it.addedBy ?? ""),
      ts: Number(it.ts ?? Date.now()),
    });
  });
  const strings = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  const groups = strings(data.customAisles);
  let order = strings(data.aisleOrder);
  // Files from older versions can leave groups out of the order. List them, or
  // deleting one would shift the others against aisles with a fixed position.
  if (groups.length) order.push(...CATEGORIES, ...groups);
  // those files can also list aisles more than once
  order = uniqueBy(order, (a) => a);
  const overrides = Object.entries(data.overrides ?? {}).map(
    ([k, v]) => [k, String(v)] as const,
  );

  ydoc.transact(() => {
    for (const id of [...yItems.keys()]) yItems.delete(id);
    yAisleOrder.delete(0, yAisleOrder.length);
    for (const k of [...yAislePos.keys()]) yAislePos.delete(k);
    for (const k of [...yOverrides.keys()]) yOverrides.delete(k);
    yCustomAisles.delete(0, yCustomAisles.length);

    for (const fields of items) {
      yItems.set(newId(), new Y.Map<unknown>(fields));
    }
    yAisleOrder.insert(0, order);
    for (const [k, v] of overrides) yOverrides.set(k, v);
    yCustomAisles.insert(0, groups);
  });
  flush();
}

export { ydoc };
