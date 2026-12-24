// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { ComponentType } from "react";

function installFakeWebxdc(): void {
  (globalThis.window as unknown as { webxdc: unknown }).webxdc = {
    selfAddr: "alice@example.com",
    selfName: "Alice",
    setUpdateListener: () => Promise.resolve(),
    sendUpdate: () => {},
  };
}

let App: ComponentType;
let store: typeof import("../src/store");

const EMPTY = {
  version: 1 as const,
  exportedAt: 0,
  items: [],
  aisleOrder: [],
  overrides: {},
  customAisles: [],
};

beforeAll(async () => {
  installFakeWebxdc();
  App = (await import("../src/app/App")).App;
  store = await import("../src/store");
});

beforeEach(() => {
  store.importState(EMPTY);
  localStorage.clear();
});
afterEach(cleanup);

function add(name: string): void {
  const input = screen.getByPlaceholderText("Add an item…") as HTMLInputElement;
  fireEvent.change(input, { target: { value: name } });
  fireEvent.submit(input.closest("form")!);
}
function tap(el: Element): void {
  fireEvent.pointerDown(el);
  fireEvent.pointerUp(el);
}
function openSettings(): void {
  fireEvent.click(screen.getByLabelText("Settings"));
}
function clickText(text: string): void {
  fireEvent.click(screen.getByText(text));
}

describe("React app", () => {
  it("shows the empty state, then adds and auto-categorizes an item", () => {
    render(<App />);
    expect(document.querySelector(".empty")).not.toBeNull();
    add("Whole Milk");
    expect(screen.getByText("Whole Milk")).toBeTruthy();
    expect(screen.getByText("Dairy & Eggs")).toBeTruthy(); // section header
  });

  it("tapping a row toggles its checked state", () => {
    render(<App />);
    add("Apples");
    const row = document.querySelector(".row")!;
    expect(row.className).not.toContain("checked");
    tap(row);
    expect(document.querySelector(".row")!.className).toContain("checked");
  });

  it("who-added is hidden by default and revealed from Settings", () => {
    render(<App />);
    add("Milk");
    expect(document.querySelector(".row .who")).toBeNull();
    openSettings();
    clickText("Show who added items");
    expect(document.querySelector(".row .who")).not.toBeNull();
  });

  it("focused add field suggests checked item names, tap re-adds (feature E)", () => {
    render(<App />);
    add("Milk");
    tap(document.querySelector(".row")!); // check it
    const input = screen.getByPlaceholderText(
      "Add an item…",
    ) as HTMLInputElement;
    fireEvent.focus(input);
    const suggestion = screen.getByRole("option", { name: "Milk" });
    fireEvent.click(suggestion);
    expect(document.querySelector(".suggestions")).toBeNull(); // consumed
    expect(document.querySelector(".row")!.className).not.toContain("checked");
    expect(input.value).toBe("");
  });

  it("completed visibility modes from Settings (feature B)", () => {
    render(<App />);
    add("Bananas");

    // choose "Hide after restart" (session) then check the item
    openSettings();
    clickText("Hide after restart");
    clickText("Done");
    tap(document.querySelector(".row")!); // check this session
    // session mode: a just-checked item stays visible for correction
    expect(document.querySelector(".row.checked")).not.toBeNull();

    // switch to "Always hide" → the checked item disappears
    openSettings();
    clickText("Always hide");
    clickText("Done");
    expect(document.querySelector(".row.checked")).toBeNull();
    expect(document.querySelector(".row")).toBeNull(); // nothing left
  });

  it("custom group: create via Manage, appears in the item move menu (feature C)", () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      add("Gizmo"); // → Other

      // create a custom group via Manage aisles
      fireEvent.click(screen.getByText("Aisles"));
      fireEvent.change(screen.getByPlaceholderText("New group name"), {
        target: { value: "Garage" },
      });
      fireEvent.click(document.querySelector(".add-group button")!); // "Add"
      expect(store.customAisles()).toContain("Garage");
      clickText("Done");

      // open the item menu via its ⋮ button, then go to the move list
      fireEvent.click(document.querySelector(".row .item-menu-btn")!);
      fireEvent.click(screen.getByText(/Move to aisle…/));
      // the custom group is offered as a destination
      const target = screen.getByText("Garage");
      fireEvent.click(target);
      const item = store.allItems().find((i) => i.name === "Gizmo")!;
      expect(item.category).toBe("Garage");
    } finally {
      vi.useRealTimers();
    }
  });

  it("custom group: delete moves its items back to Other (feature C)", () => {
    (window as unknown as { confirm: () => boolean }).confirm = () => true;
    render(<App />);
    store.addCustomAisle("Garage");
    add("Gizmo");
    const item = store.allItems().find((i) => i.name === "Gizmo")!;
    act(() => store.recategorize(item.id, "Garage"));

    fireEvent.click(screen.getByText("Aisles"));
    fireEvent.click(screen.getByLabelText("Delete group"));
    expect(store.customAisles()).not.toContain("Garage");
    expect(store.allItems().find((i) => i.id === item.id)!.category).toBe(
      "Other",
    );
  });

  it("switching language localizes the UI", () => {
    render(<App />);
    add("Apples");
    openSettings();
    clickText("Deutsch");
    expect(screen.getByText("Einkaufsliste")).toBeTruthy(); // h1
    expect(screen.getByText("Obst & Gemüse")).toBeTruthy(); // Produce label
  });

  const rows = () =>
    [...document.querySelectorAll(".row .name")].map((e) => e.textContent);
  const swipe = (el: Element, dx: number, dy = 0) => {
    fireEvent.pointerDown(el, { clientX: 300, clientY: 100 });
    fireEvent.pointerMove(el, { clientX: 300 + dx / 2, clientY: 100 + dy / 2 });
    fireEvent.pointerMove(el, { clientX: 300 + dx, clientY: 100 + dy });
  };
  const openMenu = () =>
    fireEvent.click(document.querySelector(".item-menu-btn")!);

  describe("row gestures", () => {
    it("a short swipe snaps back without deleting or ticking", () => {
      render(<App />);
      add("Milk");
      const row = document.querySelector<HTMLElement>(".row")!;
      swipe(row, -100);
      expect(row.style.transform).toBe("translateX(-100px)");
      fireEvent.pointerUp(row);
      expect(row.style.transform).toBe("translateX(0px)");
      expect(store.allItems()).toMatchObject([{ checked: false }]);
    });

    it("scrolling and swiping right change nothing", () => {
      render(<App />);
      add("Milk");
      const row = document.querySelector(".row")!;
      swipe(row, -10, 80);
      fireEvent.pointerUp(row);
      swipe(row, 200);
      fireEvent.pointerUp(row);
      expect(store.allItems()).toMatchObject([{ checked: false }]);
    });

    it("a swipe the browser cancels does not delete", () => {
      render(<App />);
      add("Milk");
      const row = document.querySelector<HTMLElement>(".row")!;
      swipe(row, -200);
      fireEvent.pointerCancel(row);
      expect(row.style.transform).toBe("translateX(0px)");
      expect(rows()).toEqual(["Milk"]);
    });

    it("pressing ⋮ does not tick the item", () => {
      render(<App />);
      add("Milk");
      tap(document.querySelector(".item-menu-btn")!);
      expect(store.allItems()[0].checked).toBe(false);
    });
  });

  describe("undo bar", () => {
    const swipeAway = (name: string) => {
      const row = screen.getByText(name).closest(".row")!;
      swipe(row, -200);
      fireEvent.pointerUp(row);
    };
    const bar = () => document.querySelector(".undobar");

    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("closes after 8 seconds and leaves the item deleted", () => {
      render(<App />);
      add("Milk");
      swipeAway("Milk");
      act(() => void vi.advanceTimersByTime(7999));
      expect(bar()).not.toBeNull();
      act(() => void vi.advanceTimersByTime(1));
      expect(bar()).toBeNull();
      expect(store.allItems()).toEqual([]);
    });

    it("a second delete gets its own 8 seconds", () => {
      render(<App />);
      add("Milk");
      add("Bread");
      swipeAway("Milk");
      act(() => void vi.advanceTimersByTime(5000));
      swipeAway("Bread");
      act(() => void vi.advanceTimersByTime(5000));
      expect(bar()!.textContent).toContain("Bread");
      clickText("Undo");
      expect(rows()).toEqual(["Bread"]);
      expect(bar()).toBeNull();
    });

    it("shows special characters in names as typed", () => {
      render(<App />);
      add("$& deal");
      swipeAway("$& deal");
      expect(bar()!.textContent).toContain("Deleted “$& deal”");
    });
  });

  describe("suggestions", () => {
    const setup = (...names: string[]) => {
      render(<App />);
      for (const n of names) add(n);
      for (const i of store.allItems()) {
        act(() => store.toggleChecked(i.id));
      }
      const input = screen.getByPlaceholderText("Add an item…");
      fireEvent.focus(input);
      return input;
    };
    const options = () =>
      screen.queryAllByRole("option").map((o) => o.textContent);

    it("match anywhere in the name, but not the exact name", () => {
      const input = setup("Oat Milk", "Milk", "Bread");
      fireEvent.change(input, { target: { value: " MILK" } });
      expect(options()).toEqual(["Oat Milk"]);
      fireEvent.blur(input);
      expect(options()).toEqual([]);
    });

    it("show at most six", () => {
      setup("Aa", "Bb", "Cc", "Dd", "Ee", "Ff", "Gg", "Hh");
      expect(options()).toHaveLength(6);
    });

    it("a tap adds once, although a click follows it", () => {
      setup("Milk", "Bread");
      const milk = screen.getByRole("option", { name: "Milk" });
      tap(milk);
      fireEvent.click(milk, { detail: 1 });
      const open = store.allItems().filter((i) => !i.checked);
      expect(open.map((i) => i.name)).toEqual(["Milk"]);
    });

    it("a drag that starts elsewhere or leaves adds nothing", () => {
      setup("Milk", "Bread");
      const [milk, bread] = screen.getAllByRole("option");
      fireEvent.pointerUp(milk); // press started outside the list
      fireEvent.pointerDown(milk);
      fireEvent.pointerUp(bread); // started on another suggestion
      fireEvent.pointerDown(milk);
      fireEvent.pointerCancel(milk); // scrolled
      fireEvent.pointerUp(milk);
      expect(store.allItems().every((i) => i.checked)).toBe(true);
    });
  });

  describe("item menu", () => {
    it("renames with Enter, and keeps the name if left blank", () => {
      render(<App />);
      add("Milk");
      for (const [typed, result] of [
        ["Oat Milk", "Oat Milk"],
        ["  ", "Oat Milk"],
      ]) {
        openMenu();
        clickText("✏️ Rename");
        const input = screen.getByPlaceholderText("Rename item");
        fireEvent.change(input, { target: { value: typed } });
        fireEvent.keyDown(input, { key: "Enter" });
        expect(document.querySelector(".sheet")).toBeNull();
        expect(rows()).toEqual([result]);
      }
    });

    it("closes when someone else deletes the item", () => {
      render(<App />);
      add("Milk");
      openMenu();
      act(() => void store.deleteItem(store.allItems()[0].id));
      expect(document.querySelector(".overlay")).toBeNull();
    });

    it("closes on a tap outside, but not on a tap inside", () => {
      render(<App />);
      add("Milk");
      openMenu();
      fireEvent.click(document.querySelector(".sheet-title")!);
      expect(document.querySelector(".sheet")).not.toBeNull();
      fireEvent.click(document.querySelector(".overlay")!);
      expect(document.querySelector(".sheet")).toBeNull();
    });
  });

  it("a group stays when its deletion is not confirmed", () => {
    vi.stubGlobal("confirm", () => false);
    try {
      render(<App />);
      act(() => store.addCustomAisle("Garage"));
      clickText("Aisles");
      fireEvent.click(screen.getByLabelText("Delete group"));
      expect(store.customAisles()).toEqual(["Garage"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("settings are kept for the next start", () => {
    const first = render(<App />);
    add("Milk");
    openSettings();
    clickText("Always hide");
    clickText("Show who added items");
    clickText("Deutsch");
    clickText("Fertig");
    clickText("Spalten");
    first.unmount();

    render(<App />);
    expect(document.querySelector(".board .kcard .who")).not.toBeNull();
    fireEvent.click(screen.getByLabelText("Einstellungen"));
    const selected = [...document.querySelectorAll(".settings-row.selected")];
    expect(selected.map((e) => e.textContent)).toEqual([
      "Immer ausblenden✓",
      "Deutsch✓",
    ]);
  });

  it("the chat message switch is stored where the store reads it", () => {
    render(<App />);
    openSettings();
    const toggle = screen.getByRole("switch", { name: /Notify chat/ });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(localStorage.getItem("grocery.notify")).toBe("0");
  });

  describe("export and import", () => {
    const host = () => window.webxdc as unknown as Record<string, unknown>;
    const open = (entry: string) => {
      render(<App />);
      add("Milk");
      openSettings();
      clickText(entry);
    };
    const choose = async (importFiles: () => Promise<unknown[]>) => {
      host().importFiles = importFiles;
      await act(async () => clickText("Choose file…"));
    };

    it("sends the list as a JSON file", async () => {
      const sendToChat = vi.fn(() => Promise.resolve());
      host().sendToChat = sendToChat;
      open("Export list…");
      await act(async () => clickText("Send to chat"));
      const [message] = sendToChat.mock.calls[0] as unknown as [
        { file: { name: string; plainText: string } },
      ];
      expect(message.file.name).toBe("grocery-list.json");
      expect(JSON.parse(message.file.plainText).items).toMatchObject([
        { name: "Milk" },
      ]);
      expect(document.querySelector(".sheet")).toBeNull();
    });

    it("closes the sheet when sending is cancelled", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      host().sendToChat = () => Promise.reject(new Error("cancelled"));
      open("Export list…");
      await act(async () => clickText("Send to chat"));
      expect(document.querySelector(".sheet")).toBeNull();
      log.mockRestore();
    });

    it("reports an unreadable file, then accepts a good one", async () => {
      open("Import list…");
      await choose(async () => [new File(["not json"], "a.json")]);
      expect(screen.getByText("Could not read that file.")).toBeTruthy();
      expect(store.allItems().map((i) => i.name)).toEqual(["Milk"]);

      const good = { ...EMPTY, items: [{ name: "Bread" }] };
      await choose(async () => [new File([JSON.stringify(good)], "a.json")]);
      expect(document.querySelector(".sheet")).toBeNull();
      expect(rows()).toEqual(["Bread"]);
    });

    it("does nothing when no file is chosen", async () => {
      open("Import list…");
      await choose(async () => []);
      expect(document.querySelector(".import-error")).toBeNull();
      expect(document.querySelector(".sheet")).not.toBeNull();
      expect(store.allItems()).toHaveLength(1);
    });
  });
});
