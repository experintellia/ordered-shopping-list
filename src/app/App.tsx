import { useEffect, useRef, useState } from "react";
import {
  LangPref,
  getLangPref,
  resolveLang,
  setLangPref as persistLangPref,
} from "../i18n";
import {
  DeletedItem,
  addItem,
  checkedItemNames,
  deleteItem,
  restoreItem,
} from "../store";
import { useStore } from "../react-store";
import { BoardView, ListView } from "./views";
import {
  ExportSheet,
  ImportSheet,
  ItemSheet,
  ManageSheet,
  SettingsSheet,
} from "./sheets";
import { CompletedMode, visibleGroups } from "../visibility";
import { LangContext, Overlay, useUI } from "./ui";

type View = "list" | "columns";
type OverlayState =
  | { kind: "item"; id: string }
  | { kind: "manage" }
  | { kind: "settings" }
  | { kind: "export" }
  | { kind: "import" }
  | null;

// localStorage-backed UI preferences (per device, not synced)
function usePref<T extends string>(key: string, def: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => (localStorage.getItem(key) as T) || def);
  return [
    v,
    (next: T) => {
      localStorage.setItem(key, next);
      setV(next);
    },
  ];
}

// Drawn instead of the "⚙" character, whose size depends on the device's fonts.
function GearIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M10.4 5.0L10.5 2.1L13.5 2.1L13.6 5.0L15.8 5.9L17.9 4.0L20.0 6.1L18.1 8.2L19.0 10.4L21.9 10.5L21.9 13.5L19.0 13.6L18.1 15.8L20.0 17.9L17.9 20.0L15.8 18.1L13.6 19.0L13.5 21.9L10.5 21.9L10.4 19.0L8.2 18.1L6.1 20.0L4.0 17.9L5.9 15.8L5.0 13.6L2.1 13.5L2.1 10.5L5.0 10.4L5.9 8.2L4.0 6.1L6.1 4.0L8.2 5.9Z" />
    </svg>
  );
}

function Header(props: {
  view: View;
  setView: (v: View) => void;
  onSettings: () => void;
  onManage: () => void;
}) {
  const { t } = useUI();
  return (
    <header className="bar">
      <div className="titlerow">
        <h1>{t("app_title")}</h1>
        <div className="headerbtns">
          <button
            className="iconbtn gear"
            aria-label={t("header_settings")}
            onClick={props.onSettings}
          >
            <GearIcon />
          </button>
          <button className="iconbtn" onClick={props.onManage}>
            {t("header_aisles")}
          </button>
        </div>
      </div>
      <div className="segmented">
        <button
          className={props.view === "list" ? "active" : ""}
          onClick={() => props.setView("list")}
        >
          {t("view_list")}
        </button>
        <button
          className={props.view === "columns" ? "active" : ""}
          onClick={() => props.setView("columns")}
        >
          {t("view_columns")}
        </button>
      </div>
    </header>
  );
}

function AddBar() {
  const { t } = useUI();
  useStore();
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // which suggestion the current pointer went down on — a pointerup only picks
  // if the press started on the same button and never left it, so a drag that
  // merely ends on the list can't add anything
  const armed = useRef<string | null>(null);
  // Custom in-page suggestion list instead of <datalist>: the native popup is
  // broken in Android WebView and covers the on-screen keyboard.
  const query = value.trim().toLowerCase();
  const suggestions = checkedItemNames()
    .filter((n) => n.toLowerCase().includes(query) && n.toLowerCase() !== query)
    .slice(0, 6);
  return (
    <form
      className="addbar"
      onSubmit={(e) => {
        e.preventDefault();
        addItem(value);
        setValue("");
        inputRef.current?.focus();
      }}
    >
      {focused && suggestions.length > 0 && (
        <div className="suggestions" role="listbox">
          {suggestions.map((n) => {
            const pick = () => {
              addItem(n);
              setValue("");
              // the WebView blurs the input on tap despite the preventDefault;
              // refocus so consecutive picks keep the list and keyboard open
              inputRef.current?.focus();
            };
            return (
              <button
                key={n}
                type="button"
                role="option"
                aria-selected={false}
                // keep the input focused; blur would close the list
                onPointerDown={(e) => {
                  e.preventDefault();
                  armed.current = n;
                }}
                onPointerLeave={() => (armed.current = null)}
                onPointerCancel={() => (armed.current = null)}
                // add on pointerup: in the Delta Chat WebView blur fires
                // before click and unmounts the button, so click never lands.
                // A scroll gesture pointercancels first, so this stays safe.
                onPointerUp={() => {
                  if (armed.current === n) pick();
                  armed.current = null;
                }}
                // keyboard activation only (detail 0); pointer taps are
                // handled above and a real click here would double-add
                onClick={(e) => e.detail === 0 && pick()}
              >
                {n}
              </button>
            );
          })}
        </div>
      )}
      <input
        ref={inputRef}
        type="text"
        autoComplete="off"
        autoCapitalize="words"
        enterKeyHint="done"
        placeholder={t("add_placeholder")}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      <button type="submit">{t("add_button")}</button>
    </form>
  );
}

const UNDO_MS = 8000;

// Deleting is one swipe and applies to everyone, so offer a way back.
function UndoBar(props: { deleted: DeletedItem; onClose: () => void }) {
  const { t } = useUI();
  const { deleted, onClose } = props;
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const timer = setTimeout(() => close.current(), UNDO_MS);
    return () => clearTimeout(timer);
  }, [deleted]);
  return (
    <div className="undobar" role="status">
      <span className="name">
        {t("undo_deleted").replace("{name}", () => deleted.item.name)}
      </span>
      <button
        onClick={() => {
          restoreItem(deleted);
          onClose();
        }}
      >
        {t("undo_button")}
      </button>
    </div>
  );
}

export function App() {
  useStore();
  const [view, setView] = usePref<View>("grocery.view", "list");
  const [completedMode, setCompletedMode] = usePref<CompletedMode>(
    "grocery.completed",
    "session", // hide completed after restart, but keep this session's visible
  );
  const [showWhoPref, setShowWhoPref] = usePref<"1" | "0">(
    "grocery.showWho",
    "0",
  );
  const showWho = showWhoPref === "1";
  const setShowWho = (v: boolean) => setShowWhoPref(v ? "1" : "0");
  const [notifyPref, setNotifyPref] = usePref<"1" | "0">("grocery.notify", "1");
  const notify = notifyPref === "1";
  const setNotify = (v: boolean) => setNotifyPref(v ? "1" : "0");
  const [langPref, setLangPrefState] = useState<LangPref>(getLangPref());
  const [overlay, setOverlay] = useState<OverlayState>(null);
  const [deleted, setDeleted] = useState<DeletedItem | null>(null);
  const onDelete = (id: string) => {
    // a swipe leaves the add field focused, and its suggestions would cover the
    // undo bar
    (document.activeElement as HTMLElement | null)?.blur();
    setDeleted(deleteItem(id));
  };

  const lang = resolveLang(langPref);
  const changeLang = (p: LangPref) => {
    persistLangPref(p);
    setLangPrefState(p);
  };
  const close = () => setOverlay(null);
  const groups = visibleGroups(completedMode);

  return (
    <LangContext.Provider value={lang}>
      <Header
        view={view}
        setView={setView}
        onSettings={() => setOverlay({ kind: "settings" })}
        onManage={() => setOverlay({ kind: "manage" })}
      />
      <main className={"content" + (deleted ? " with-undo" : "")}>
        {view === "list" ? (
          <ListView
            groups={groups}
            showWho={showWho}
            onDelete={onDelete}
            onOpenMenu={(id) => setOverlay({ kind: "item", id })}
          />
        ) : (
          <BoardView
            groups={groups}
            showWho={showWho}
            onOpenMenu={(id) => setOverlay({ kind: "item", id })}
          />
        )}
      </main>
      <div className="undo-anchor">
        {deleted ? (
          <UndoBar deleted={deleted} onClose={() => setDeleted(null)} />
        ) : null}
      </div>
      <AddBar />
      {overlay ? (
        <Overlay onClose={close}>
          {overlay.kind === "item" ? (
            <ItemSheet id={overlay.id} onDelete={onDelete} onClose={close} />
          ) : overlay.kind === "manage" ? (
            <ManageSheet onClose={close} />
          ) : overlay.kind === "settings" ? (
            <SettingsSheet
              completedMode={completedMode}
              setCompletedMode={setCompletedMode}
              showWho={showWho}
              setShowWho={setShowWho}
              notify={notify}
              setNotify={setNotify}
              langPref={langPref}
              setLangPref={changeLang}
              onClose={close}
              openExport={() => setOverlay({ kind: "export" })}
              openImport={() => setOverlay({ kind: "import" })}
            />
          ) : overlay.kind === "export" ? (
            <ExportSheet onClose={close} />
          ) : (
            <ImportSheet onClose={close} />
          )}
        </Overlay>
      ) : null}
    </LangContext.Provider>
  );
}
