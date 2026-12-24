import { Page, expect, test } from "@playwright/test";

// Each test gets an isolated browser context, so mockWebxdc starts from a clean
// shared state every time.

async function addItem(page: Page, name: string): Promise<void> {
  const input = page.getByPlaceholder("Add an item…");
  await input.fill(name);
  await input.press("Enter");
}

function row(page: Page, name: string) {
  return page.locator(".row", { hasText: name }).first();
}

// section header for a given aisle (the <h2> with the aisle name)
function sectionHeader(page: Page, aisle: string) {
  return page.locator("section.section h2 span", { hasText: aisle }).first();
}

// Open an item's options sheet via its ⋮ menu button.
async function openItemMenu(page: Page, name: string) {
  await row(page, name).locator(".item-menu-btn").click();
  await expect(page.locator(".sheet")).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("Groceries");
  // The mockWebxdc emulator injects a fixed control panel (Reset / Add Peer) at
  // bottom-left with z-index:9999 that overlaps the app's add-bar and would
  // intercept pointer events. Hide it; it does not exist in a real messenger.
  await page.addStyleTag({
    content: 'div[style*="z-index: 9999"]{display:none !important}',
  });
});

test("shows the empty state on first load", async ({ page }) => {
  await expect(page.locator(".empty")).toBeVisible();
  await expect(page.locator(".empty")).toContainText("empty");
  await expect(page.locator("form.addbar")).toBeVisible();
});

test("adds items and auto-categorizes them into aisle sections", async ({
  page,
}) => {
  await addItem(page, "Whole Milk");
  await addItem(page, "Bananas");
  await addItem(page, "Chicken breast");
  await addItem(page, "Sourdough bread");

  await expect(sectionHeader(page, "Dairy & Eggs")).toBeVisible();
  await expect(sectionHeader(page, "Produce")).toBeVisible();
  await expect(sectionHeader(page, "Meat & Seafood")).toBeVisible();
  await expect(sectionHeader(page, "Bakery")).toBeVisible();

  // milk lands under Dairy & Eggs specifically
  const dairy = page
    .locator("section.section")
    .filter({ has: page.locator("h2 span", { hasText: "Dairy & Eggs" }) });
  await expect(dairy.locator(".row .name")).toHaveText(["Whole Milk"]);
});

test("tapping a row checks it (strike-through) and keeps its aisle", async ({
  page,
}) => {
  await addItem(page, "Whole Milk");
  const milk = row(page, "Whole Milk");
  await expect(milk).not.toHaveClass(/checked/);

  await milk.click();
  await expect(row(page, "Whole Milk")).toHaveClass(/checked/);
  // still under Dairy & Eggs after checking
  await expect(sectionHeader(page, "Dairy & Eggs")).toBeVisible();

  // tapping again unchecks
  await row(page, "Whole Milk").click();
  await expect(row(page, "Whole Milk")).not.toHaveClass(/checked/);
});

test("checked items sink below unchecked ones in the same aisle", async ({
  page,
}) => {
  await addItem(page, "Apples");
  await addItem(page, "Bananas");
  await row(page, "Apples").click(); // check the first one

  const produce = page
    .locator("section.section")
    .filter({ has: page.locator("h2 span", { hasText: "Produce" }) });
  // unchecked "Bananas" should now be above checked "Apples"
  await expect(produce.locator(".row .name")).toHaveText(["Bananas", "Apples"]);
});

test("menu → move to aisle recategorizes; deleting forgets the correction", async ({
  page,
}) => {
  await addItem(page, "Pasta"); // → Pantry & Baking by keyword
  await expect(sectionHeader(page, "Pantry & Baking")).toBeVisible();

  await openItemMenu(page, "Pasta");
  await page.getByRole("button", { name: /Move to aisle/ }).click();
  await page.locator(".sheet button.action", { hasText: "Produce" }).click();

  // moved to Produce
  const produce = page
    .locator("section.section")
    .filter({ has: page.locator("h2 span", { hasText: "Produce" }) });
  await expect(
    produce.locator(".row .name", { hasText: "Pasta" }),
  ).toBeVisible();

  // deleting the item also drops its override: re-adding the same name falls
  // back to its keyword aisle (Pantry & Baking), NOT Produce
  await openItemMenu(page, "Pasta");
  await page.getByRole("button", { name: /Delete/ }).click();
  await expect(page.locator(".row", { hasText: "Pasta" })).toHaveCount(0);

  await addItem(page, "Pasta");
  const pantry = page
    .locator("section.section")
    .filter({ has: page.locator("h2 span", { hasText: "Pantry & Baking" }) });
  await expect(pantry.locator(".row .name", { hasText: "Pasta" })).toHaveCount(
    1,
  );
  await expect(produce.locator(".row .name", { hasText: "Pasta" })).toHaveCount(
    0,
  );
});

test("menu → rename updates the item (in-app, no system prompt)", async ({
  page,
}) => {
  await addItem(page, "Milk");
  await openItemMenu(page, "Milk");
  await page.getByRole("button", { name: /Rename/ }).click();
  await page.locator(".sheet .add-group input").fill("Oat Milk");
  await page.locator(".sheet .add-group button").click();
  await expect(row(page, "Oat Milk")).toBeVisible();
});

test("menu → delete removes the item", async ({ page }) => {
  await addItem(page, "Tomatoes");
  await openItemMenu(page, "Tomatoes");
  await page.getByRole("button", { name: /Delete/ }).click();
  await expect(page.locator(".row", { hasText: "Tomatoes" })).toHaveCount(0);
  await expect(page.locator(".empty")).toBeVisible();
});

test("adding the same item twice does not duplicate it (feature H)", async ({
  page,
}) => {
  await addItem(page, "bread");
  await addItem(page, "bread");
  await addItem(page, "bread");
  await expect(page.locator(".row", { hasText: "bread" })).toHaveCount(1);
});

test("re-adding a checked item brings it back unchecked (feature H)", async ({
  page,
}) => {
  await addItem(page, "Eggs");
  await row(page, "Eggs").click(); // check it
  await expect(row(page, "Eggs")).toHaveClass(/checked/);

  await addItem(page, "eggs"); // same name, different case
  await expect(row(page, "Eggs")).not.toHaveClass(/checked/);
  await expect(page.locator(".row", { hasText: "Eggs" })).toHaveCount(1);
});

test("swipe a row left to delete it (feature I)", async ({ page }) => {
  await addItem(page, "Tomatoes");
  const r = row(page, "Tomatoes");
  const b = await r.boundingBox();
  if (!b) throw new Error("row not laid out");
  const cy = b.y + b.height / 2;

  await page.mouse.move(b.x + b.width / 2, cy);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - 60, cy, { steps: 4 }); // start swiping
  await page.mouse.move(b.x + 12, cy, { steps: 12 }); // past the delete threshold
  await page.mouse.up();

  await expect(page.locator(".row", { hasText: "Tomatoes" })).toHaveCount(0);

  // a swipe deletes for everyone, so it can be undone
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Tomatoes")).toBeVisible();
  await expect(page.locator(".undobar")).toHaveCount(0);
});

// Drag a finger (real touch events, so the browser scrolls or cancels itself).
async function touchDrag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, touchPoints: { x: number; y: number }[]) =>
    cdp.send("Input.dispatchTouchEvent", { type: type as never, touchPoints });
  await send("touchStart", [from]);
  for (let i = 1; i <= 10; i++) {
    await send("touchMove", [
      {
        x: from.x + ((to.x - from.x) * i) / 10,
        y: from.y + ((to.y - from.y) * i) / 10,
      },
    ]);
  }
  await send("touchEnd", []);
}

async function swipeAway(page: Page, name: string) {
  const b = (await row(page, name).boundingBox())!;
  const y = b.y + b.height / 2;
  await touchDrag(page, { x: b.x + 250, y }, { x: b.x + 30, y });
  await expect(page.locator(".row", { hasText: name })).toHaveCount(0);
}

const MANY = Array.from({ length: 16 }, (_, i) => `Thing ${i + 10}`);

test("undo works right after adding, with suggestions open", async ({
  page,
}) => {
  await addItem(page, "Milk");
  await row(page, "Milk").click(); // checked items become suggestions
  await addItem(page, "Eggs");
  await expect(page.locator(".suggestions")).toBeVisible();
  await swipeAway(page, "Eggs");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Eggs")).toBeVisible();
  await expect(row(page, "Milk")).toHaveClass(/checked/);
});

for (const view of ["List", "Columns"]) {
  test(`the undo bar leaves the last item reachable: ${view}`, async ({
    page,
  }) => {
    for (const n of MANY) await addItem(page, n);
    await page.clock.install();
    await openItemMenu(page, MANY[0]);
    await page.getByRole("button", { name: /Delete/ }).click();
    await page.getByRole("button", { name: view }).click();
    const last = page.locator(".row, .kcard").last();
    await page
      .locator(view === "List" ? "main.content" : ".board")
      .evaluate((el) => el.scrollTo(0, el.scrollHeight));
    const item = (await last.boundingBox())!;
    const bar = (await page.locator(".undobar").boundingBox())!;
    expect(item.y + item.height).toBeLessThanOrEqual(bar.y);

    // nothing moves under the finger when the bar goes away
    await page.clock.fastForward(8000);
    await expect(page.locator(".undobar")).toHaveCount(0);
    expect((await last.boundingBox())!.y).toBe(item.y);
  });
}

test("the list scrolls when the touch starts on a ⋮ button", async ({
  page,
}) => {
  for (const n of MANY) await addItem(page, n);
  const main = page.locator("main.content");
  await main.evaluate((el) => el.scrollTo(0, 0));
  const b = (await page.locator(".item-menu-btn").nth(6).boundingBox())!;
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await touchDrag(page, { x, y }, { x, y: y - 200 });
  await expect
    .poll(() => main.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(50);
  await expect(page.locator(".sheet")).toHaveCount(0);
});

test("tap targets are at least 44 px", async ({ page }) => {
  await addItem(page, "Tomatoes");
  const expectTappable = async (selector: string) => {
    const targets = await page.locator(selector).all();
    expect(targets.length, selector).toBeGreaterThan(0);
    for (const target of targets) {
      const box = (await target.boundingBox())!;
      expect(box.width, selector).toBeGreaterThanOrEqual(44);
      expect(box.height, selector).toBeGreaterThanOrEqual(44);
    }
  };
  await expectTappable("header button");
  await expectTappable(".item-menu-btn");
  await expectTappable("form.addbar input, form.addbar button");
  await page.getByRole("button", { name: "Columns" }).click();
  await expectTappable(".chip");
  await expectTappable(".item-menu-btn");
  await page.getByRole("button", { name: "Aisles" }).click();
  await page.getByPlaceholder("New group name").fill("Garage");
  await page.locator(".add-group button").click();
  await expectTappable(".add-group input, .add-group button, .del-aisle");
});

async function openSettings(page: Page) {
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.locator(".sheet-title")).toContainText("Settings");
}

test("there is no Clear button (clearing was removed)", async ({ page }) => {
  await addItem(page, "Apples");
  await expect(page.getByRole("button", { name: /Clear/ })).toHaveCount(0);
});

test("settings: 'Always hide' removes checked rows from the list (feature B)", async ({
  page,
}) => {
  await addItem(page, "Apples");
  await addItem(page, "Bananas");
  await row(page, "Apples").click(); // check Apples
  await expect(page.locator(".row.checked")).toHaveCount(1);

  await openSettings(page);
  await page.locator(".settings-row", { hasText: "Always hide" }).click();
  await page.locator(".sheet button.done").click();

  await expect(page.locator(".row.checked")).toHaveCount(0);
  await expect(row(page, "Bananas")).toBeVisible(); // unchecked stays
});

test("settings: 'Hide after restart' keeps just-checked items until reload (feature B)", async ({
  page,
}) => {
  await addItem(page, "Apples");

  await openSettings(page);
  await page
    .locator(".settings-row", { hasText: "Hide after restart" })
    .click();
  await page.locator(".sheet button.done").click();

  // check it this session → stays visible so a misclick can be corrected
  await row(page, "Apples").click();
  await expect(page.locator(".row.checked")).toHaveCount(1);

  // after closing & reopening the app, the previously-checked item is hidden
  await page.reload();
  await expect(page.locator("h1")).toHaveText("Groceries");
  await expect(page.locator(".row")).toHaveCount(0);

  // ...but it still exists — switching to "Always show" brings it back checked,
  // proving it persisted across reload and was merely hidden by session reset.
  await openSettings(page);
  await page.locator(".settings-row", { hasText: "Always show" }).click();
  await page.locator(".sheet button.done").click();
  await expect(page.locator(".row.checked")).toHaveCount(1);
});

test("settings: who-added is hidden by default and can be shown", async ({
  page,
}) => {
  await addItem(page, "Apples");
  await expect(page.locator(".row .who")).toHaveCount(0); // hidden by default

  await openSettings(page);
  await page.locator(".settings-row", { hasText: "who" }).click();
  await page.locator(".sheet button.done").click();

  await expect(page.locator(".row .who")).toHaveCount(1);
});

test("settings: switching language localizes the UI and aisle names", async ({
  page,
}) => {
  await addItem(page, "Apples"); // Produce

  await openSettings(page);
  await page.locator(".settings-row", { hasText: "Deutsch" }).click();
  await page.locator(".sheet button.done").click();

  await expect(page.locator("h1")).toHaveText("Einkaufsliste");
  await expect(page.getByPlaceholder("Artikel hinzufügen…")).toBeVisible();
  await expect(page.locator("section.section h2 span").first()).toHaveText(
    "Obst & Gemüse",
  );
});

test("columns view: board + aisle switcher, switching scrolls columns, pref persists", async ({
  page,
}) => {
  await addItem(page, "Apples"); // Produce
  await addItem(page, "Milk"); // Dairy & Eggs

  await page.getByRole("button", { name: "Columns" }).click();
  await expect(page.locator(".board")).toBeVisible();
  await expect(page.locator(".aisle-switch")).toBeVisible();

  // first column (Produce) is active; tap the Dairy chip to page to it
  await expect(page.locator(".column h2").first()).toHaveText("Produce");
  await page.locator(".chip", { hasText: "Dairy & Eggs" }).click();
  await expect(page.locator(".chip.active")).toContainText("Dairy & Eggs");

  // a card in the board can be checked too
  const card = page.locator(".kcard", { hasText: "Milk" });
  await card.click();
  await expect(page.locator(".kcard", { hasText: "Milk" })).toHaveClass(
    /checked/,
  );

  // view preference persists across reload
  await page.reload();
  await expect(page.locator(".board")).toBeVisible();
});

// react-draggable engages on mouse events, which need a non-touch context to
// fire cleanly — run this one in a desktop profile and drive it with page.mouse.
test.describe("manage aisles (desktop)", () => {
  test.use({
    hasTouch: false,
    isMobile: false,
    viewport: { width: 1280, height: 1400 },
  });

  test("drag-and-drop reorder moves a section to the top", async ({ page }) => {
    await addItem(page, "Apples"); // Produce (default first)
    await addItem(page, "Sourdough bread"); // Bakery (default second)
    await expect(page.locator("section.section h2 span").first()).toHaveText(
      "Produce",
    );

    await page.getByRole("button", { name: "Aisles" }).click();
    await expect(page.locator(".sheet-title")).toContainText("Manage aisles");
    await page.waitForTimeout(400); // let the bottom-sheet slide-up settle

    // drag Bakery's handle up above Produce (react-draggable, real mouse)
    const handle = page
      .locator(".manage-row", { hasText: "Bakery" })
      .locator(".drag-handle");
    await handle.hover();
    const h = await handle.boundingBox();
    if (!h) throw new Error("drag handle not laid out");
    const cx = h.x + h.width / 2;
    const cy = h.y + h.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy - 30, { steps: 6 });
    await page.mouse.move(cx, cy - 90, { steps: 12 });

    // a drop indicator shows where it would land while dragging
    await expect(page.locator(".drop-line")).toHaveCount(1);

    await page.mouse.up();

    // indicator clears after dropping, and the manage list reordered
    await expect(page.locator(".drop-line")).toHaveCount(0);
    await expect(page.locator(".manage-row").first()).toHaveAttribute(
      "data-cat",
      "Bakery",
    );

    await page.locator(".sheet button.done").click();
    await expect(page.locator("section.section h2 span").first()).toHaveText(
      "Bakery",
    );
  });

  test("drag a kanban card to another column recategorizes it (feature F)", async ({
    page,
  }) => {
    await addItem(page, "Milk"); // Dairy & Eggs
    await addItem(page, "Apples"); // Produce
    await page.getByRole("button", { name: "Columns" }).click();

    // the whole card is the drag handle now (not a separate grip)
    const card = page.locator('.column[data-aisle="Dairy & Eggs"] .kcard', {
      hasText: "Milk",
    });
    const produceCol = page.locator('.column[data-aisle="Produce"]');
    await card.hover();
    const g = await card.boundingBox();
    const pc = await produceCol.boundingBox();
    if (!g || !pc) throw new Error("not laid out");

    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(pc.x + pc.width / 2, pc.y + 60, { steps: 16 });
    await expect(produceCol).toHaveClass(/drop-target/);
    await page.mouse.up();

    await expect(
      produceCol.locator(".kcard .name", { hasText: "Milk" }),
    ).toHaveCount(1);
  });
});

test("default completed mode is 'Hide after restart' (feature D)", async ({
  page,
}) => {
  await openSettings(page);
  await expect(
    page
      .locator(".settings-row", { hasText: "Hide after restart" })
      .locator(".radio-tick"),
  ).toHaveCount(1);
});

test("custom group: create, move an item into it, then delete (feature C)", async ({
  page,
}) => {
  await addItem(page, "Garden Gnome"); // → Other

  // create a custom group
  await page.getByRole("button", { name: "Aisles" }).click();
  await page.getByPlaceholder("New group name").fill("Garage");
  await page.locator(".add-group button").click();
  await expect(
    page.locator(".manage-row", { hasText: "Garage" }),
  ).toBeVisible();
  await page.locator(".sheet button.done").click();

  // item menu → Move to aisle… → Garage
  await openItemMenu(page, "Garden Gnome");
  await page.getByRole("button", { name: /Move to aisle/ }).click();
  await page.locator(".sheet button.action", { hasText: "Garage" }).click();

  // it now lives under the custom group
  const garage = page
    .locator("section.section")
    .filter({ has: page.locator("h2 span", { hasText: "Garage" }) });
  await expect(garage.locator(".row .name")).toHaveText(["Garden Gnome"]);

  // delete the group → item falls back to Other
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Aisles" }).click();
  await page
    .locator(".manage-row", { hasText: "Garage" })
    .locator(".del-aisle")
    .click();
  await page.locator(".sheet button.done").click();

  const other = page
    .locator("section.section")
    .filter({ has: page.locator("h2 span", { hasText: "Other" }) });
  await expect(other.locator(".row .name")).toHaveText(["Garden Gnome"]);
});

test("export then import round-trips the full state (feature D)", async ({
  page,
}) => {
  // Stub the webxdc file APIs: sendToChat captures the generated file's text,
  // importFiles hands it back as a File. No real chat/file-picker in tests.
  await page.evaluate(() => {
    const w = window as unknown as {
      __lastFile: string;
      webxdc: {
        sendToChat: (m: { file: { plainText: string } }) => Promise<void>;
        importFiles: () => Promise<File[]>;
      };
    };
    w.__lastFile = "";
    w.webxdc.sendToChat = async (m) => {
      w.__lastFile = m.file.plainText;
    };
    w.webxdc.importFiles = async () => [
      new File([w.__lastFile], "grocery-list.json", {
        type: "application/json",
      }),
    ];
  });

  await addItem(page, "Milk");
  await addItem(page, "Bread");

  // export → captures the JSON via the stubbed sendToChat
  await openSettings(page);
  await page.locator(".settings-row", { hasText: "Export" }).click();
  await page
    .locator(".sheet button.action", { hasText: "Send to chat" })
    .click();
  expect(await page.evaluate(() => (window as any).__lastFile)).toContain(
    "Milk",
  );

  // wipe the list
  await openItemMenu(page, "Milk");
  await page.getByRole("button", { name: /Delete/ }).click();
  await openItemMenu(page, "Bread");
  await page.getByRole("button", { name: /Delete/ }).click();
  await expect(page.locator(".row")).toHaveCount(0);

  // import → stubbed importFiles returns the captured file
  await openSettings(page);
  await page.locator(".settings-row", { hasText: "Import" }).click();
  await page
    .locator(".sheet button.action", { hasText: "Choose file" })
    .click();

  await expect(row(page, "Milk")).toBeVisible();
  await expect(row(page, "Bread")).toBeVisible();
});

test("add field autocompletes from checked items (feature E)", async ({
  page,
}) => {
  await addItem(page, "Oat Milk");
  await row(page, "Oat Milk").click(); // check it → becomes a suggestion

  const input = page.getByPlaceholder("Add an item…");
  await input.click();
  await input.fill("oa");
  const suggestion = page.locator(".suggestions button", {
    hasText: "Oat Milk",
  });
  await expect(suggestion).toBeVisible();
  await suggestion.click();

  // tapping the suggestion re-adds the item and clears the input
  await expect(row(page, "Oat Milk")).toBeVisible();
  await expect(input).toHaveValue("");
});

test("two people see each other's changes live", async ({ page, context }) => {
  // the mock host delivers updates between tabs of the same browser
  const other = await context.newPage();
  await other.goto("/#name=device1&addr=device1@local.host");
  await expect(other.locator(".empty")).toBeVisible();

  await addItem(page, "Milk");
  await expect(row(other, "Milk")).toBeVisible();
  await row(other, "Milk").click();
  await expect(row(page, "Milk")).toHaveClass(/checked/);

  await openItemMenu(page, "Milk");
  await page.getByRole("button", { name: /Delete/ }).click();
  await expect(other.locator(".empty")).toBeVisible();
  await expect(other.locator(".undobar")).toHaveCount(0); // not their delete
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row(other, "Milk")).toHaveClass(/checked/);
});

test("scrolling the list by touch does not tick or delete items", async ({
  page,
}) => {
  for (const n of MANY) await addItem(page, n);
  const main = page.locator("main.content");
  await main.evaluate((el) => el.scrollTo(0, 0));
  const b = (await page.locator(".row").nth(6).boundingBox())!;
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await touchDrag(page, { x, y }, { x: x - 20, y: y - 200 });
  await expect
    .poll(() => main.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(50);
  await expect(page.locator(".row")).toHaveCount(MANY.length);
  await expect(page.locator(".row.checked")).toHaveCount(0);
});

test("scrolling the board highlights the aisle in view", async ({ page }) => {
  for (const n of ["Apples", "Bread", "Milk", "Soap"]) await addItem(page, n);
  await page.getByRole("button", { name: "Columns" }).click();
  await expect(page.locator(".chip.active")).toContainText("Produce");
  await page.locator(".board").evaluate((el) => {
    const second = el.querySelectorAll<HTMLElement>(".column")[1];
    el.scrollTo(second.offsetLeft, 0);
  });
  await expect(page.locator(".chip.active")).toContainText("Bakery");
});

test("known bug: suggestions cover Undo when the add field is tapped", async ({
  page,
}) => {
  test.fail(); // remove this line once the bug is fixed
  await addItem(page, "Milk");
  await row(page, "Milk").click(); // checked items become suggestions
  await addItem(page, "Eggs");
  await swipeAway(page, "Eggs");
  const undo = page.getByRole("button", { name: "Undo" });
  await expect(undo).toBeVisible();
  await page.getByPlaceholder("Add an item…").click();
  // a short timeout: the click waits for as long as something covers the button
  await undo.click({ timeout: 2000 });
  await expect(row(page, "Eggs")).toBeVisible();
});
