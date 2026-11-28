"use strict";
const electron = require("electron");
const IpcChannels = {
  listInterfaces: "network:list-interfaces",
  deviceBindingSupported: "network:device-binding-supported",
  openNetworkSettings: "network:open-settings",
  probeUrl: "download:probe",
  getInitialState: "app:get-initial-state",
  updateSettings: "app:update-settings",
  chooseDestinationFolder: "dialog:choose-destination-folder",
  chooseTorrentFile: "dialog:choose-torrent-file",
  readClipboardText: "clipboard:read-text",
  revealDownload: "shell:reveal-download",
  openDownload: "shell:open-download",
  startDownload: "download:start",
  listDownloads: "download:list",
  listHistory: "history:list",
  clearHistory: "history:clear",
  networkUsage: "network:usage",
  resetNetworkUsage: "network:reset-usage",
  freeSpace: "disk:free-space",
  historyChanged: "history:changed",
  torrentFiles: "download:torrent-files",
  chooseTorrentFiles: "download:choose-torrent-files",
  pauseDownload: "download:pause",
  resumeDownload: "download:resume",
  relinkDownload: "download:relink",
  setDownloadNetwork: "download:set-network",
  cancelDownload: "download:cancel",
  removeDownload: "download:remove",
  downloadUpdated: "download:updated",
  networksChanged: "network:changed",
  linkReceived: "app:link-received",
  pendingLinks: "app:pending-links",
  resumeFromLink: "app:resume-from-link",
  dismissLink: "app:dismiss-link",
  updateState: "update:state",
  updateStateChanged: "update:state-changed",
  showUpdateMenu: "update:show-menu"
};
function invoke(channel, ...args) {
  return electron.ipcRenderer.invoke(IpcChannels[channel], ...args);
}
const plexoApi = {
  platform: process.platform,
  // Sync on purpose — see InitialState. One small read, once, before the renderer's first paint.
  initialState: electron.ipcRenderer.sendSync(IpcChannels.getInitialState),
  listInterfaces: () => invoke("listInterfaces"),
  deviceBindingSupported: () => invoke("deviceBindingSupported"),
  openNetworkSettings: () => invoke("openNetworkSettings"),
  updateSettings: (patch) => invoke("updateSettings", patch),
  probeUrl: (url) => invoke("probeUrl", url),
  chooseDestinationFolder: (defaultPath) => invoke("chooseDestinationFolder", defaultPath),
  chooseTorrentFile: () => invoke("chooseTorrentFile"),
  /** Where a file dropped on the window is on disk ('' for one that isn't a file). */
  pathForFile: (file) => electron.webUtils.getPathForFile(file),
  readClipboardText: () => invoke("readClipboardText"),
  revealDownload: (id) => invoke("revealDownload", id),
  openDownload: (id) => invoke("openDownload", id),
  startDownload: (request, linkId) => invoke("startDownload", request, linkId),
  listDownloads: () => invoke("listDownloads"),
  listHistory: () => invoke("listHistory"),
  clearHistory: () => invoke("clearHistory"),
  networkUsage: () => invoke("networkUsage"),
  resetNetworkUsage: (id) => invoke("resetNetworkUsage", id),
  freeSpace: (dir) => invoke("freeSpace", dir),
  torrentFiles: (downloadId) => invoke("torrentFiles", downloadId),
  chooseTorrentFiles: (downloadId, selected) => invoke("chooseTorrentFiles", downloadId, selected),
  pauseDownload: (downloadId) => invoke("pauseDownload", downloadId),
  resumeDownload: (downloadId) => invoke("resumeDownload", downloadId),
  relinkDownload: (downloadId, url) => invoke("relinkDownload", downloadId, url),
  setDownloadNetwork: (downloadId, networkId, enabled) => invoke("setDownloadNetwork", downloadId, networkId, enabled),
  cancelDownload: (downloadId) => invoke("cancelDownload", downloadId),
  removeDownload: (downloadId, options) => invoke("removeDownload", downloadId, options),
  updateState: () => invoke("updateState"),
  showUpdateMenu: () => invoke("showUpdateMenu"),
  pendingLinks: () => invoke("pendingLinks"),
  resumeFromLink: (linkId, downloadId) => invoke("resumeFromLink", linkId, downloadId),
  dismissLink: (id) => invoke("dismissLink", id),
  /** pendingLinks() has the new link. */
  onLinkReceived: (callback) => {
    const listener = () => callback();
    electron.ipcRenderer.on(IpcChannels.linkReceived, listener);
    return () => electron.ipcRenderer.removeListener(IpcChannels.linkReceived, listener);
  },
  onDownloadUpdated: (callback) => {
    const listener = (_event, update) => callback(update);
    electron.ipcRenderer.on(IpcChannels.downloadUpdated, listener);
    return () => electron.ipcRenderer.removeListener(IpcChannels.downloadUpdated, listener);
  },
  /** A download was added to the finished ones or forgotten: listHistory() has them. */
  onHistoryChanged: (callback) => {
    const listener = () => callback();
    electron.ipcRenderer.on(IpcChannels.historyChanged, listener);
    return () => electron.ipcRenderer.removeListener(IpcChannels.historyChanged, listener);
  },
  onUpdateState: (callback) => {
    const listener = (_event, state) => callback(state);
    electron.ipcRenderer.on(IpcChannels.updateStateChanged, listener);
    return () => electron.ipcRenderer.removeListener(IpcChannels.updateStateChanged, listener);
  },
  onNetworksChanged: (callback) => {
    const listener = (_event, networks) => callback(networks);
    electron.ipcRenderer.on(IpcChannels.networksChanged, listener);
    return () => electron.ipcRenderer.removeListener(IpcChannels.networksChanged, listener);
  }
};
if (process.contextIsolated) {
  try {
    electron.contextBridge.exposeInMainWorld("plexo", plexoApi);
  } catch (error) {
    console.error(error);
  }
} else {
  window.plexo = plexoApi;
}
