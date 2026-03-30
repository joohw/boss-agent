import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("bossElectronUI", {
  setAsideCollapsed: (collapsed) =>
    ipcRenderer.invoke("ui:set-aside-collapsed", Boolean(collapsed)),
});
