// y-webxdc ships as a plain .mjs with no type declarations.
declare module "y-webxdc" {
  import type { Doc } from "yjs";

  export interface EditInfo {
    document: string;
    summary: string;
    startinfo?: string;
  }

  export interface WebxdcProviderOptions {
    webxdc: Pick<typeof window.webxdc, "sendUpdate" | "setUpdateListener">;
    ydoc: Doc;
    getEditInfo: () => EditInfo;
    autosaveInterval: number;
    resendAllUpdates?: boolean;
  }

  export default class WebxdcProvider {
    constructor(options: WebxdcProviderOptions);
    syncToChatPeers(): void;
  }
}

// Side-effect CSS imports handled by Vite.
declare module "*.css";
