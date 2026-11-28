"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
const utils = require("@electron-toolkit/utils");
const electron = require("electron");
const path = require("path");
const promises = require("node:fs/promises");
const node_path = require("node:path");
const node_crypto = require("node:crypto");
const promises$1 = require("node:timers/promises");
const node_net = require("node:net");
const node_fs = require("node:fs");
const node_url = require("node:url");
const promises$2 = require("node:dns/promises");
const node_http = require("node:http");
const node_https = require("node:https");
const node_os = require("node:os");
const node_child_process = require("node:child_process");
const node_util = require("node:util");
const electronUpdater = require("electron-updater");
const icon = path.join(__dirname, "../../resources/icon-dark.png");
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
const DOWNLOADS_AT_ONCE = { default: 2, min: 1, max: 4 };
const SPEED_HISTORY_SECONDS = 60;
const DEFAULT_SLOW_MODE_SPEED = 2 * 1024 ** 2;
async function ownedTorrentFiles(root, files) {
  const targets = [];
  const folders = /* @__PURE__ */ new Set([root]);
  const inspect = async (path2) => promises.lstat(path2).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  for (const file of files) {
    const target = node_path.join(root, file);
    const within = node_path.relative(root, target);
    if (!within || node_path.isAbsolute(file) || node_path.isAbsolute(within) || within === ".." || within.startsWith(`..${node_path.sep}`)) {
      throw new Error("Vynqora can’t safely remove this torrent’s files.");
    }
    let parent = node_path.dirname(target);
    while (true) {
      const info2 = await inspect(parent);
      if (info2?.isSymbolicLink())
        throw new Error("A torrent folder is now a link. Manage its files in your file browser.");
      folders.add(parent);
      if (parent === root) break;
      parent = node_path.dirname(parent);
    }
    const info = await inspect(target);
    if (info) {
      if (info.isDirectory())
        throw new Error("A torrent file is now a folder. Manage it in your file browser.");
      targets.push(target);
    }
  }
  return { targets, folders: [...folders].sort((a, b) => b.length - a.length) };
}
async function trashDownload(download2, ownedFiles) {
  if (download2.kind !== "torrent" || !download2.folder) {
    await electron.shell.trashItem(download2.destinationPath);
    return;
  }
  const files = ownedFiles ?? ("downloadedFiles" in download2 ? download2.downloadedFiles : void 0);
  if (!files?.length) {
    throw new Error(
      "Vynqora can’t identify the files in this older torrent. Remove it from the list or manage its files in your file browser."
    );
  }
  const { targets, folders } = await ownedTorrentFiles(download2.destinationPath, files);
  for (const target of targets) await electron.shell.trashItem(target);
  for (const folder of folders) await promises.rmdir(folder).catch(() => {
  });
}
const IPC_INVOKE_PREFIX = /^Error invoking remote method '[^']*':\s*/;
const NESTED_ERROR_PREFIX = /^Error:\s*/;
const LINK_REFUSED = /status (401|403|404|410) for range request/;
const ERROR_HINTS = [
  {
    pattern: /ENOSPC|EDQUOT/,
    message: "There isn’t enough space to save this download. Free up space or choose another folder."
  },
  {
    pattern: /EACCES|EPERM/,
    message: "Vynqora doesn’t have permission to access this file or folder. Check its permissions or choose another folder."
  },
  {
    pattern: /ENOENT/,
    message: "The file or folder is missing. Check the download location and try again."
  },
  { pattern: /EROFS/, message: "This drive is read-only. Choose another download folder." },
  {
    pattern: /EIO/,
    message: "Vynqora couldn’t read or write the download. Check the drive and try again."
  },
  {
    pattern: /Invalid torrent metadata|Invalid torrent|Invalid info hash|Invalid infoHash|Invalid magnet/i,
    message: "Vynqora couldn’t read this torrent. Try another magnet link or .torrent file."
  },
  {
    pattern: LINK_REFUSED,
    message: "This link no longer works. Paste a new link to continue."
  },
  {
    pattern: /Download is incomplete/,
    message: "Vynqora couldn’t download every part of the file. Try downloading again."
  },
  {
    pattern: /Download file size does not match/,
    message: "The downloaded file has an unexpected size. Vynqora couldn’t save the completed file. Try downloading again."
  },
  {
    pattern: /ENOTFOUND|EAI_AGAIN/,
    message: "Vynqora couldn’t find the server. Check the link and your connection."
  },
  {
    pattern: /ECONNREFUSED/,
    message: "The server refused the connection. Try again later."
  },
  {
    pattern: /ECONNRESET|socket hang up/,
    message: "The connection was interrupted. Try again in a moment."
  },
  {
    pattern: /ETIMEDOUT|ESOCKETTIMEDOUT/,
    message: "The connection timed out. Check your network and try again."
  },
  {
    pattern: /CERT|SSL|TLS/i,
    message: "The server’s security certificate couldn’t be verified. Check the link or try again later."
  },
  {
    pattern: /Invalid URL|ERR_INVALID_URL/,
    message: "That doesn’t look like a valid link."
  },
  {
    pattern: /Server responded with status 401/,
    message: "This link requires authentication. Try a direct download link."
  },
  {
    pattern: /Server responded with status 403/,
    message: "The server denied access to this file. Check the link or try a new one."
  },
  {
    pattern: /Server responded with status 404/,
    message: "The file couldn’t be found. Check the link and try again."
  },
  {
    pattern: /Server responded with status 4\d\d/,
    message: "The server rejected the download. Check the link and try again."
  },
  {
    pattern: /Server responded with status 5\d\d/,
    message: "The server is having trouble. Try again later."
  }
];
function describeError(error) {
  const raw = error instanceof Error ? error.message : String(error);
  const stripped = raw.replace(IPC_INVOKE_PREFIX, "").replace(NESTED_ERROR_PREFIX, "");
  for (const { pattern, message: message2 } of ERROR_HINTS) {
    if (pattern.test(stripped)) return message2;
  }
  return stripped;
}
const DEFAULT_DOWNLOAD_SCHEDULE = {
  enabled: false,
  startMinute: 0,
  endMinute: 7 * 60,
  days: [0, 1, 2, 3, 4, 5, 6]
};
function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function validSchedule(value) {
  if (typeof value !== "object" || value === null) return false;
  const schedule = value;
  if (typeof schedule.enabled !== "boolean" || ![schedule.startMinute, schedule.endMinute].every(
    (minute) => Number.isInteger(minute) && minute >= 0 && minute < 1440
  ) || schedule.startMinute === schedule.endMinute || !Array.isArray(schedule.days) || schedule.days.length === 0 || !schedule.days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6))
    return false;
  if (schedule.endDate !== void 0) {
    if (typeof schedule.endDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(schedule.endDate))
      return false;
    const date = /* @__PURE__ */ new Date(`${schedule.endDate}T12:00:00`);
    if (!Number.isFinite(date.getTime()) || localDate(date) !== schedule.endDate) return false;
  }
  return true;
}
function scheduleWindow(schedule, now = Date.now()) {
  if (!schedule?.enabled) return { allowed: true };
  if (!validSchedule(schedule)) return { allowed: false };
  const today = new Date(now);
  let nextStart;
  for (let offset = -1; offset <= 7; offset++) {
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
    if (!schedule.days.includes(start.getDay())) continue;
    if (schedule.endDate && localDate(start) > schedule.endDate) continue;
    start.setHours(Math.floor(schedule.startMinute / 60), schedule.startMinute % 60, 0, 0);
    const end2 = new Date(start);
    if (schedule.endMinute < schedule.startMinute) end2.setDate(end2.getDate() + 1);
    end2.setHours(Math.floor(schedule.endMinute / 60), schedule.endMinute % 60, 0, 0);
    if (now >= start.getTime() && now < end2.getTime()) {
      return { allowed: true, endsAt: end2.getTime() };
    }
    if (start.getTime() > now && nextStart === void 0) nextStart = start.getTime();
  }
  return { allowed: false, nextStart, expired: nextStart === void 0 };
}
function dataPeriodKey(period, time) {
  const date = new Date(time);
  if (period === "week") date.setDate(date.getDate() - (date.getDay() + 6) % 7);
  const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  return period === "month" ? month : `${month}-${String(date.getDate()).padStart(2, "0")}`;
}
const writeChains = /* @__PURE__ */ new Map();
async function readJson$1(path2) {
  await writeChains.get(path2)?.catch(() => {
  });
  return readJsonNow(path2);
}
async function readJsonNow(path2) {
  try {
    return JSON.parse(await promises.readFile(path2, "utf-8"));
  } catch (error) {
    if (error instanceof SyntaxError || error.code === "ENOENT") {
      return void 0;
    }
    throw error;
  }
}
async function renameWithRetry(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await promises.rename(from, to);
    } catch (error) {
      const code = error.code;
      if (attempt >= 4 || !["EPERM", "EACCES", "EBUSY"].includes(code ?? "")) throw error;
      await promises$1.setTimeout(50 * (attempt + 1));
    }
  }
}
function updateJson(path2, update) {
  const next = (writeChains.get(path2) ?? Promise.resolve()).catch(() => {
  }).then(async () => {
    const value = update(await readJsonNow(path2));
    const temporaryPath = `${path2}.${process.pid}.tmp`;
    await promises.writeFile(temporaryPath, JSON.stringify(value, null, 2), "utf-8");
    await renameWithRetry(temporaryPath, path2);
  });
  writeChains.set(path2, next);
  return next;
}
class Bucket {
  constructor(rate) {
    this.rate = rate;
  }
  rate;
  tokens = 0;
  at = Date.now();
  /** Takes `bytes`, and says how many ms to wait before taking more. */
  take(bytes, now) {
    this.tokens = Math.min(this.rate, this.tokens + (now - this.at) / 1e3 * this.rate);
    this.at = now;
    this.tokens -= bytes;
    return this.tokens >= 0 ? 0 : -this.tokens / this.rate * 1e3;
  }
}
const PERIODS = ["day", "week", "month"];
function freshUsage(time) {
  return {
    day: { key: dataPeriodKey("day", time), bytes: {} },
    week: { key: dataPeriodKey("week", time), bytes: {} },
    month: { key: dataPeriodKey("month", time), bytes: {} }
  };
}
const USAGE_SAVE_MS = 1e4;
class Limits {
  /** `onLimitReached` is told when a network uses up its data for its selected period. */
  constructor(onLimitReached) {
    this.onLimitReached = onLimitReached;
    this.loaded = readJson$1(this.usagePath()).then((saved) => {
      if (!saved || typeof saved !== "object") return;
      const record = saved;
      const entries = record.version === 2 ? record.periods : {
        month: { key: record.month, bytes: record.bytes }
      };
      if (!entries || typeof entries !== "object") return;
      for (const period of PERIODS) {
        const entry = entries[period];
        if (!entry || typeof entry !== "object") continue;
        const { key, bytes } = entry;
        if (key !== this.usage[period].key || !bytes || typeof bytes !== "object" || Array.isArray(bytes))
          continue;
        for (const [id, used] of Object.entries(bytes)) {
          if (Number.isSafeInteger(used) && used >= 0) this.usage[period].bytes[id] = used;
        }
      }
    }).catch(() => {
    });
  }
  onLimitReached;
  total = null;
  perNetwork = /* @__PURE__ */ new Map();
  /** Each network's data limit and selected calendar period. */
  dataLimits = /* @__PURE__ */ new Map();
  periods = /* @__PURE__ */ new Map();
  usage = freshUsage(Date.now());
  saveTimer = null;
  loaded;
  usagePath() {
    return node_path.join(electron.app.getPath("userData"), "network-usage.json");
  }
  /** Takes up the limits in `settings`. Slow mode, when on, stands in for the total limit. */
  configure(settings) {
    const total = settings.slowMode ? settings.slowModeSpeed ?? DEFAULT_SLOW_MODE_SPEED : settings.speedLimit;
    this.total = adjust(this.total, total);
    const preferences = settings.networkPreferences ?? {};
    for (const id of /* @__PURE__ */ new Set([...this.perNetwork.keys(), ...Object.keys(preferences)])) {
      const bucket = adjust(this.perNetwork.get(id) ?? null, preferences[id]?.speedLimit);
      if (bucket) this.perNetwork.set(id, bucket);
      else this.perNetwork.delete(id);
    }
    this.dataLimits.clear();
    this.periods.clear();
    for (const [id, preference] of Object.entries(preferences)) {
      this.periods.set(id, preference.dataLimitPeriod ?? "month");
      if (preference.dataLimit !== void 0) this.dataLimits.set(id, preference.dataLimit);
    }
  }
  /** Counts `bytes` just received on `networkId`, and says how many ms to stop reading for. */
  take(networkId, bytes) {
    const now = Date.now();
    this.rollPeriods(now);
    const period = this.periods.get(networkId) ?? "month";
    const before = this.usage[period].bytes[networkId] ?? 0;
    for (const entry of Object.values(this.usage)) {
      entry.bytes[networkId] = (entry.bytes[networkId] ?? 0) + bytes;
    }
    this.saveTimer ??= setTimeout(() => void this.save(), USAGE_SAVE_MS);
    const limit = this.dataLimits.get(networkId);
    if (limit !== void 0 && before < limit && before + bytes >= limit) {
      setImmediate(this.onLimitReached);
    }
    return Math.max(
      this.total?.take(bytes, now) ?? 0,
      this.perNetwork.get(networkId)?.take(bytes, now) ?? 0
    );
  }
  /** Whether the network has used up its data for the selected period. */
  limitReached(networkId) {
    this.rollPeriods(Date.now());
    const limit = this.dataLimits.get(networkId);
    return limit !== void 0 && (this.usage[this.periods.get(networkId) ?? "month"].bytes[networkId] ?? 0) >= limit;
  }
  /** Each network's usage for its selected calendar period. */
  usedByPeriod() {
    this.rollPeriods(Date.now());
    const ids = new Set(Object.values(this.usage).flatMap((entry) => Object.keys(entry.bytes)));
    return Object.fromEntries(
      [...ids].map((id) => [id, this.usage[this.periods.get(id) ?? "month"].bytes[id] ?? 0])
    );
  }
  /** Reset only the selected network's current period; other periods retain their usage. */
  async resetUsage(networkId) {
    await this.loaded;
    this.rollPeriods(Date.now());
    const period = this.periods.get(networkId) ?? "month";
    const previous = this.usage[period].bytes[networkId] ?? 0;
    this.usage[period].bytes[networkId] = 0;
    try {
      const snapshot = { version: 2, periods: structuredClone(this.usage) };
      await updateJson(this.usagePath(), () => snapshot);
    } catch (error) {
      this.usage[period].bytes[networkId] += previous;
      throw error;
    }
  }
  /** Writes every period’s usage now (on quit; otherwise it's saved every USAGE_SAVE_MS). */
  async save() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.rollPeriods(Date.now(), false);
    const usage = { version: 2, periods: structuredClone(this.usage) };
    await updateJson(this.usagePath(), () => usage).catch(() => {
    });
  }
  rollPeriods(now, scheduleSave = true) {
    let changed = false;
    for (const period of PERIODS) {
      const key = dataPeriodKey(period, now);
      if (key !== this.usage[period].key) {
        this.usage[period] = { key, bytes: {} };
        changed = true;
      }
    }
    if (changed && scheduleSave)
      this.saveTimer ??= setTimeout(() => void this.save(), USAGE_SAVE_MS);
  }
}
function adjust(current2, rate) {
  if (rate === void 0 || !(rate > 0)) return null;
  if (!current2) return new Bucket(rate);
  current2.rate = rate;
  return current2;
}
function settingsPath() {
  return node_path.join(electron.app.getPath("userData"), "app-settings.json");
}
function isRecord$1(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function byteCount(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : void 0;
}
function sanitizeNetworkPreferences(parsed) {
  if (!isRecord$1(parsed)) return {};
  const result = {};
  for (const [id, value] of Object.entries(parsed)) {
    if (!isRecord$1(value)) continue;
    const preference = {};
    if (typeof value.customName === "string") preference.customName = value.customName;
    if (typeof value.colorId === "string") preference.colorId = value.colorId;
    if (value.off === true) preference.off = true;
    preference.speedLimit = byteCount(value.speedLimit);
    preference.dataLimit = byteCount(value.dataLimit);
    if (value.dataLimitPeriod === "day" || value.dataLimitPeriod === "week" || value.dataLimitPeriod === "month") {
      preference.dataLimitPeriod = value.dataLimitPeriod;
    }
    for (const key of Object.keys(preference)) {
      if (preference[key] === void 0) delete preference[key];
    }
    if (Object.keys(preference).length > 0) result[id] = preference;
  }
  return result;
}
function sanitizeSettings(parsed) {
  if (!isRecord$1(parsed)) return {};
  const { themeSource, destinationDir, downloadsAtOnce } = parsed;
  const settings = {};
  if (parsed.downloadSchedule !== void 0) {
    settings.downloadSchedule = validSchedule(parsed.downloadSchedule) ? parsed.downloadSchedule : { ...DEFAULT_DOWNLOAD_SCHEDULE, enabled: true, days: [] };
  }
  if (themeSource === "light" || themeSource === "dark") settings.themeSource = themeSource;
  if (parsed.autoUpdate === false) settings.autoUpdate = false;
  if (typeof destinationDir === "string" && node_path.isAbsolute(destinationDir)) {
    settings.destinationDir = destinationDir;
  }
  if (Number.isInteger(downloadsAtOnce) && downloadsAtOnce >= DOWNLOADS_AT_ONCE.min) {
    settings.downloadsAtOnce = Math.min(downloadsAtOnce, DOWNLOADS_AT_ONCE.max);
  }
  if (parsed.networkPreferences !== void 0) {
    settings.networkPreferences = sanitizeNetworkPreferences(parsed.networkPreferences);
  }
  const speedLimit = byteCount(parsed.speedLimit);
  if (speedLimit !== void 0) settings.speedLimit = speedLimit;
  const slowModeSpeed = byteCount(parsed.slowModeSpeed);
  if (slowModeSpeed !== void 0) settings.slowModeSpeed = slowModeSpeed;
  if (parsed.slowMode === true) settings.slowMode = true;
  if (parsed.speedUnit === "bytes" || parsed.speedUnit === "bits") {
    settings.speedUnit = parsed.speedUnit;
  }
  if (parsed.browserExtensionUsed === true) settings.browserExtensionUsed = true;
  return settings;
}
async function loadSettings() {
  try {
    return sanitizeSettings(await readJson$1(settingsPath()));
  } catch {
    return {};
  }
}
function saveSettings(patch) {
  if (isRecord$1(patch) && patch.downloadSchedule !== void 0 && !validSchedule(patch.downloadSchedule)) {
    return Promise.reject(new Error("Choose different start and stop times and at least one day."));
  }
  return updateJson(
    settingsPath(),
    (current2) => sanitizeSettings({ ...sanitizeSettings(current2), ...isRecord$1(patch) ? patch : {} })
  );
}
async function loadThemeSource() {
  const { themeSource } = await loadSettings();
  return themeSource ?? (electron.nativeTheme.shouldUseDarkColors ? "dark" : "light");
}
async function migrateLegacyNetworkPreferences() {
  const legacyPath = node_path.join(electron.app.getPath("userData"), "network-preferences.json");
  const legacy = await readJson$1(legacyPath);
  if (legacy !== void 0) {
    await updateJson(settingsPath(), (current2) => {
      const settings = sanitizeSettings(current2);
      return settings.networkPreferences ? settings : { ...settings, networkPreferences: sanitizeNetworkPreferences(legacy) };
    });
  }
  await promises.rm(legacyPath, { force: true });
}
const MAX_ENTRIES = 500;
function historyPath() {
  return node_path.join(electron.app.getPath("userData"), "history.json");
}
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
function isEntry(value) {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" && (value.kind === "http" || value.kind === "torrent") && typeof value.url === "string" && typeof value.fileName === "string" && typeof value.destinationPath === "string" && typeof value.totalBytes === "number" && typeof value.bytesDownloaded === "number" && typeof value.startedAt === "number" && typeof value.completedAt === "number" && typeof value.unitsWritten === "number" && Array.isArray(value.networks) && value.networks.every(isRecord);
}
function entriesOf(parsed) {
  return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
}
async function listHistory() {
  const entries = entriesOf(await readJson$1(historyPath()).catch(() => void 0));
  return Promise.all(
    entries.map(async (entry) => ({
      ...entry,
      missing: !await promises.stat(entry.destinationPath).then(
        () => true,
        () => false
      )
    }))
  );
}
async function findInHistory(id) {
  const entry = entriesOf(await readJson$1(historyPath()).catch(() => void 0)).find(
    (other) => other.id === id
  );
  if (!entry) return void 0;
  const missing = !await promises.stat(entry.destinationPath).then(
    () => true,
    () => false
  );
  return { ...entry, missing };
}
function addToHistory(entry) {
  const { missing: omitted, ...kept } = entry;
  return updateJson(
    historyPath(),
    (current2) => [kept, ...entriesOf(current2).filter((other) => other.id !== entry.id)].slice(0, MAX_ENTRIES)
  );
}
function removeFromHistory(ids) {
  return updateJson(
    historyPath(),
    (current2) => ids ? entriesOf(current2).filter((entry) => !ids.includes(entry.id)) : []
  );
}
const env = electron.app.isPackaged ? {} : process.env;
function positiveNumber(name, fallback) {
  const value = Number(env[name]);
  return value > 0 ? value : fallback;
}
const testKnobs = {
  userDataDir: env["PLEXO_USER_DATA"],
  /** Keeps the window off-screen so a test run doesn't pop windows up over the desktop. */
  hideWindow: env["PLEXO_E2E_HIDE_WINDOW"] === "1",
  blockBytes: positiveNumber("PLEXO_E2E_BLOCK_BYTES", 8 * 1024 * 1024),
  retryBaseDelayMs: positiveNumber("PLEXO_E2E_RETRY_BASE_MS", 1e3),
  stallTimeoutMs: positiveNumber("PLEXO_E2E_STALL_MS", 2e4),
  connectTimeoutMs: positiveNumber("PLEXO_E2E_CONNECT_MS", 1e4),
  /** How long a server that keeps answering busy (429, 503, …) is waited out; see
   * downloadManager.ts. */
  serverBusyForMs: positiveNumber("PLEXO_E2E_SERVER_BUSY_MS", 5 * 6e4),
  slowWarmupMs: positiveNumber("PLEXO_E2E_SLOW_WARMUP_MS", 5e3),
  slowForMs: positiveNumber("PLEXO_E2E_SLOW_FOR_MS", 1e4),
  silentAfterMs: positiveNumber("PLEXO_E2E_SILENT_MS", 5e3),
  hedgeAfterMs: positiveNumber("PLEXO_E2E_HEDGE_MS", 2e3),
  /** How long a magnet link may take to find peers that send its metadata. */
  magnetTimeoutMs: positiveNumber("PLEXO_E2E_MAGNET_MS", 3 * 6e4),
  /** Tests turn the DHT off, so a run never reaches out to the internet's DHT nodes. */
  torrentDht: env["PLEXO_E2E_DHT"] !== "0"
};
function testStreamsPerNetwork() {
  if (electron.app.isPackaged) return null;
  const value = Number(process.env["PLEXO_E2E_STREAMS"]);
  return value > 0 ? value : null;
}
function testInterfaces() {
  if (electron.app.isPackaged) return null;
  const raw = process.env["PLEXO_E2E_INTERFACES"];
  if (raw === void 0) return null;
  return raw.split(",").filter(Boolean).map((entry) => {
    const [id, address, subnet, kind] = entry.split("=");
    const inferredKind = kind === "usb" ? "usb" : kind === "wifi" || id.toLowerCase().includes("wi-fi") || id.toLowerCase().includes("wifi") ? "wifi" : "ethernet";
    return {
      id,
      device: id,
      displayName: id,
      addresses: [{ address, family: node_net.isIP(address) === 6 ? 6 : 4, subnet: subnet || void 0 }],
      kind: inferredKind
    };
  });
}
const WRITE_BUFFER_BYTES = 512 * 1024;
class DownloadFile {
  constructor(path2) {
    this.path = path2;
  }
  path;
  /** Every writer has its own descriptor and explicit offset. Never use append mode here.
   * While a write is on its way to disk the next ones queue, up to WRITE_BUFFER_BYTES, and go
   * down together in one writev: a disk that falls behind gets fewer, larger writes. */
  writer(position) {
    return node_fs.createWriteStream(this.path, {
      flags: "r+",
      start: position,
      highWaterMark: WRITE_BUFFER_BYTES
    });
  }
  async read(position, length) {
    const handle2 = await promises.open(this.path, "r");
    try {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle2.read(buffer, 0, length, position);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle2.close();
    }
  }
  /** Flushes the staging file before a recovery checkpoint or final publication. */
  async sync() {
    const handle2 = await promises.open(this.path, "r+");
    try {
      await handle2.sync();
    } finally {
      await handle2.close();
    }
  }
  async size() {
    return (await promises.stat(this.path)).size;
  }
  async publish(destinationPath, expectedBytes, beforeAttempt) {
    if (expectedBytes > 0 && await this.size() !== expectedBytes) {
      throw new Error("Download file size does not match the expected size");
    }
    await this.sync();
    const extension = node_path.extname(destinationPath);
    const stem = node_path.basename(destinationPath, extension);
    const directory = node_path.dirname(destinationPath);
    for (let index = 0; index < 1e4; index += 1) {
      const suffix = index === 0 ? "" : ` (${index})`;
      if (Buffer.byteLength(`${suffix}${extension}`) >= 255) {
        throw new Error("The file extension is too long");
      }
      const candidateCharacters = Array.from(stem);
      while (Buffer.byteLength(`${candidateCharacters.join("")}${suffix}${extension}`) > 255) {
        candidateCharacters.pop();
      }
      const candidateStem = candidateCharacters.join("");
      const candidate = node_path.join(directory, `${candidateStem}${suffix}${extension}`);
      if (candidate !== destinationPath) {
        const partialExists = await promises.lstat(`${candidate}.plexo`).then(
          () => true,
          (error) => {
            if (error.code === "ENOENT") return false;
            throw error;
          }
        );
        if (partialExists) continue;
      }
      await beforeAttempt(candidate);
      const destinationExists = await promises.lstat(candidate).then(
        () => true,
        (error) => {
          if (error.code === "ENOENT") return false;
          throw error;
        }
      );
      if (destinationExists) continue;
      try {
        await promises.rename(this.path, candidate);
        return candidate;
      } catch (error) {
        if (error.code === "EEXIST") continue;
        throw error;
      }
    }
    throw new Error("Could not find an unused file name for this download");
  }
  async discard() {
    await promises.rm(this.path, { force: true });
  }
  /** Clears what's left once the download is published (or was found to be). A file published by
   * rename leaves nothing, bar the partial of a publish interrupted after it. */
  async discardLeftover() {
    await this.discard();
  }
}
function credit(block, networkId, bytes) {
  block.bytesByInterface[networkId] = (block.bytesByInterface[networkId] ?? 0) + bytes;
}
function trim(block, keepBytes, blamed) {
  let attributed = 0;
  for (const bytes of Object.values(block.bytesByInterface)) attributed += bytes;
  let excess = attributed - keepBytes;
  if (excess <= 0) return;
  const order = Object.keys(block.bytesByInterface).sort(
    (a, b) => a === blamed ? -1 : b === blamed ? 1 : 0
  );
  for (const networkId of order) {
    if (excess <= 0) break;
    const taken = Math.min(block.bytesByInterface[networkId], excess);
    const remaining = block.bytesByInterface[networkId] - taken;
    excess -= taken;
    if (remaining > 0) block.bytesByInterface[networkId] = remaining;
    else delete block.bytesByInterface[networkId];
  }
}
function advanceBlock(block, networkId, position) {
  const length = block.rangeEnd === null ? Infinity : block.rangeEnd - block.rangeStart + 1;
  const next = Math.min(position, length);
  const gained = next - block.bytesDownloaded;
  if (gained <= 0) return 0;
  block.bytesDownloaded = next;
  credit(block, networkId, gained);
  return gained;
}
function retractBlock(block, position, blamed) {
  const removed = block.bytesDownloaded - position;
  if (removed <= 0) return 0;
  trim(block, position, blamed);
  block.bytesDownloaded = position;
  return removed;
}
const RECOVER_MS = 6e4;
const DISK_PATIENCE_MS = 500;
const DISK_RECOVER_MS = 1e4;
const DISK_STALLED_MS = 500;
class DiskWatch {
  reading = "unknown";
  since = 0;
  landedAt = 0;
  /** A write reached the disk. */
  landed(now) {
    this.landedAt = now;
  }
  /** One look at the download: its streams that are fetching a block, and how many of those hold
   * bytes the disk hasn't taken. One between blocks, or waiting to retry, says nothing either way. */
  sample(now, writing, held) {
    const reading = writing === 0 ? "unknown" : held * 2 <= writing ? "keeping-up" : now - this.landedAt < DISK_STALLED_MS ? "behind" : "unknown";
    if (reading === this.reading) return;
    this.reading = reading;
    this.since = now;
  }
  /** How long it has read `reading` without a break; 0 if it doesn't now. */
  lasted(reading, now) {
    return this.reading === reading ? now - this.since : 0;
  }
  reset() {
    this.reading = "unknown";
    this.since = 0;
  }
}
class ConcurrencyController {
  constructor(maxPerNetwork, grows = true, share = () => Infinity) {
    this.maxPerNetwork = maxPerNetwork;
    this.grows = grows;
    this.share = share;
  }
  maxPerNetwork;
  grows;
  share;
  /** Networks a server has refused on: the most streams each may run for now, and when that was
   * last changed. */
  ceilings = /* @__PURE__ */ new Map();
  /** The most streams any network may run while the disk can't keep up (null: no cap), and from
   * when what the disk does counts toward moving it: when it last moved, or last ran below it. */
  disk = { cap: null, from: 0 };
  tick(snapshot) {
    const actions = [];
    const { now } = snapshot;
    let spare = snapshot.spareWork;
    if (this.grows) this.judgeDisk(snapshot);
    const diskHolds = this.grows && !!snapshot.disk && snapshot.disk.reading !== "keeping-up";
    for (const network of snapshot.networks) {
      const { id, streams } = network;
      const refusedNow = network.refused > 0 && network.served > 0;
      const entry = this.ceilings.get(id);
      if (refusedNow) {
        const limit = Math.max(1, Math.min(streams - network.refused, entry?.limit ?? Infinity));
        this.ceilings.set(id, { limit, since: now });
      } else if (entry && network.refused === 0 && now - entry.since >= RECOVER_MS) {
        entry.limit++;
        entry.since = now;
        if (entry.limit >= this.maxPerNetwork) this.ceilings.delete(id);
      }
      const ceiling = this.limit(id);
      if (streams > ceiling) {
        actions.push({ kind: "retire", networkId: id, count: streams - ceiling });
        continue;
      }
      if (network.refused > 0 || diskHolds || streams === 0 || network.answered < streams) continue;
      const count = Math.min(this.grows ? streams : Infinity, ceiling - streams, spare);
      if (count < 1) continue;
      spare -= count;
      actions.push({ kind: "add", networkId: id, count });
    }
    return actions;
  }
  /** The most streams a network may run now: the lowest of a server's ceiling, the disk's cap and
   * this download's share, and never more than the limit. Also what a network joining the download
   * starts with at most. */
  limit(networkId) {
    return Math.min(
      this.maxPerNetwork,
      this.share(networkId),
      this.ceilings.get(networkId)?.limit ?? Infinity,
      this.disk.cap ?? Infinity
    );
  }
  /** Moves the disk's cap (see the rules above). */
  judgeDisk({ now, disk, networks }) {
    if (!disk) return;
    const streams = Math.max(0, ...networks.map((network) => network.streams));
    const { cap, from } = this.disk;
    const lasted = now - Math.max(disk.since, from);
    if (disk.reading === "behind" && lasted >= DISK_PATIENCE_MS && streams > 1) {
      this.disk.cap = Math.ceil(streams / 2);
    } else if (disk.reading === "keeping-up" && cap !== null && streams < cap) ;
    else if (disk.reading === "keeping-up" && cap !== null && lasted >= DISK_RECOVER_MS) {
      this.disk.cap = cap * 2 >= this.maxPerNetwork ? null : cap * 2;
    } else return;
    this.disk.from = now;
  }
}
const AF_INET = 2;
const AF_INET6 = 10;
const SOCK_STREAM = 1;
const SOCK_CLOEXEC = 524288;
const SOL_SOCKET = 1;
const SO_BINDTODEVICE = 25;
let libc = null;
let support = null;
function openOnDevice(lib, device, family) {
  const fd = lib.socket(family === 6 ? AF_INET6 : AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
  if (fd < 0) throw new Error(`socket() failed (errno ${lib.errno()})`);
  if (lib.setsockopt(fd, SOL_SOCKET, SO_BINDTODEVICE, device, Buffer.byteLength(device) + 1) !== 0) {
    const errno = lib.errno();
    lib.close(fd);
    throw new Error(`Couldn't bind a socket to ${device} (errno ${errno})`);
  }
  return fd;
}
function deviceBindingSupported() {
  support ??= (async () => {
    if (process.platform !== "linux") return true;
    try {
      const { default: koffi } = await import("koffi");
      const lib = koffi.load("libc.so.6");
      const candidate = {
        socket: lib.func("int socket(int, int, int)"),
        setsockopt: lib.func("int setsockopt(int, int, int, const char *, uint32_t)"),
        close: lib.func("int close(int)"),
        errno: () => koffi.errno()
      };
      candidate.close(openOnDevice(candidate, "lo", 4));
      libc = candidate;
      return true;
    } catch (error) {
      console.warn("Per-network binding unavailable, using the default route:", error);
      return false;
    }
  })();
  return support;
}
function connectRoute(route, port) {
  const { device, localAddress, remoteAddress, family } = route;
  const loopback = remoteAddress === "::1" || remoteAddress.startsWith("127.");
  if (!libc || loopback) {
    return node_net.connect({ host: remoteAddress, port, localAddress, family });
  }
  let fd;
  try {
    fd = openOnDevice(libc, device, family);
  } catch (error) {
    const socket = new node_net.Socket();
    process.nextTick(() => socket.destroy(error));
    return socket;
  }
  return new node_net.Socket({ fd, manualStart: true }).connect({
    host: remoteAddress,
    port,
    localAddress,
    family
  });
}
function targetHost(target) {
  return target.hostname.replace(/^\[|\]$/g, "");
}
async function resolveTarget(host2, resolveHost = async (name) => await promises$2.lookup(name, { all: true, order: "verbatim" })) {
  const literalFamily = node_net.isIP(host2);
  if (literalFamily) return [{ address: host2, family: literalFamily }];
  return resolveHost(host2);
}
function routesFor(iface, remoteAddresses) {
  return remoteAddresses.flatMap(
    (remote) => iface.addresses.filter((local) => local.family === remote.family).map((local) => ({
      device: iface.device,
      localAddress: local.address,
      remoteAddress: remote.address,
      family: remote.family
    }))
  );
}
function compatibleInterfaces(interfaces, remoteAddresses) {
  return interfaces.filter((iface) => routesFor(iface, remoteAddresses).length > 0);
}
class NoCompatibleRouteError extends Error {
  constructor(host2) {
    super(`No selected network has an address compatible with ${host2}`);
  }
}
class ConnectionError extends Error {
  constructor(cause) {
    super(cause.message, { cause });
  }
}
function asConnectionError(error) {
  if (error instanceof ConnectionError || error instanceof NoCompatibleRouteError) return error;
  if (error instanceof Error && error.name === "AbortError") return error;
  return new ConnectionError(error instanceof Error ? error : new Error(String(error)));
}
function resolveTargetWithin(host2, timeoutMs, signal, resolveHost) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (complete) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      complete();
    };
    const onAbort = () => finish(() => reject(abortError()));
    const timer = setTimeout(
      () => finish(() => reject(new Error("Could not resolve the download host in time"))),
      timeoutMs
    );
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    void resolveTarget(host2, resolveHost).then(
      (addresses) => finish(() => resolve(addresses)),
      (error) => finish(() => reject(error))
    );
  });
}
const abortError = () => new DOMException("Aborted", "AbortError");
const ATTEMPT_DELAY_MS = 250;
const lastGoodRoute = /* @__PURE__ */ new Map();
const routeKey = (route) => `${route.localAddress} ${route.remoteAddress}`;
function attemptOrder(routes, preferred) {
  const first = routes.find((route) => routeKey(route) === preferred);
  const rest = routes.filter((route) => route !== first);
  const families = [...new Set(rest.map((route) => route.family))];
  const byFamily = families.map((family) => rest.filter((route) => route.family === family));
  const ordered = first ? [first] : [];
  for (let i = 0; byFamily.some((list) => i < list.length); i++) {
    for (const list of byFamily) if (i < list.length) ordered.push(list[i]);
  }
  return ordered;
}
async function connectOnInterface(iface, host2, port, secure, timeoutMs, signal, resolveHost) {
  const deadline = Date.now() + timeoutMs;
  const found = routesFor(iface, await resolveTargetWithin(host2, timeoutMs, signal, resolveHost));
  if (found.length === 0) throw new NoCompatibleRouteError(host2);
  const memory = `${iface.id} ${host2}:${port}`;
  const routes = attemptOrder(found, lastGoodRoute.get(memory));
  return new Promise((resolve, reject) => {
    const racing = /* @__PURE__ */ new Set();
    let next = 0;
    let done = false;
    let lastError = new Error("Connection failed");
    let stagger;
    const finish = (error, winner) => {
      if (done) return;
      done = true;
      clearTimeout(stagger);
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      for (const { tcp, socket } of racing) {
        socket.destroy();
        tcp.destroy();
      }
      racing.clear();
      if (winner) resolve(winner);
      else reject(error);
    };
    const onAbort = () => finish(abortError());
    const timer = setTimeout(
      () => finish(new Error("Connection stalled: could not connect")),
      Math.max(1, deadline - Date.now())
    );
    const launch = () => {
      clearTimeout(stagger);
      if (done || next >= routes.length) return;
      const route = routes[next++];
      const tcp = connectRoute(route, port);
      const socket = secure ? secure(tcp) : tcp;
      const entry = { tcp, socket };
      racing.add(entry);
      const connected = secure ? "secureConnect" : "connect";
      const detach = () => {
        socket.off(connected, onConnected);
        socket.off("error", onError);
        tcp.off("error", onError);
        racing.delete(entry);
      };
      const onConnected = () => {
        detach();
        lastGoodRoute.set(memory, routeKey(route));
        finish(null, socket);
      };
      const onError = (error) => {
        detach();
        socket.destroy();
        tcp.destroy();
        lastError = error;
        if (lastGoodRoute.get(memory) === routeKey(route)) lastGoodRoute.delete(memory);
        if (next < routes.length) launch();
        else if (racing.size === 0) finish(lastError);
      };
      socket.once(connected, onConnected);
      socket.once("error", onError);
      tcp.once("error", onError);
      if (next < routes.length) stagger = setTimeout(launch, ATTEMPT_DELAY_MS);
    };
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    launch();
  });
}
class RoutedHttpAgent extends node_http.Agent {
  constructor(open) {
    super({ keepAlive: true });
    this.open = open;
  }
  open;
  createConnection(options, callback) {
    this.open(options, null).then(
      (socket) => callback?.(null, socket),
      (error) => callback?.(error, void 0)
    );
    return void 0;
  }
}
class RoutedHttpsAgent extends node_https.Agent {
  constructor(open) {
    super({ keepAlive: true });
    this.open = open;
  }
  open;
  createConnection(options, callback) {
    this.open(
      options,
      (socket) => super.createConnection({ ...options, socket })
    ).then(
      (socket) => callback?.(null, socket),
      (error) => callback?.(error, void 0)
    );
    return void 0;
  }
}
class StreamConnection {
  lifetime = new AbortController();
  http;
  https;
  timeoutMs;
  constructor(network, {
    timeoutMs,
    connectTimeoutMs = timeoutMs,
    resolveHost
  }) {
    this.timeoutMs = timeoutMs;
    const open = async (options, secure) => {
      const iface = network();
      if (!iface) throw new Error("The network is not connected");
      return connectOnInterface(
        iface,
        options.host ?? "",
        Number(options.port),
        secure,
        Math.min(connectTimeoutMs, timeoutMs),
        // Given up on when its request is, not only when the stream closes: a request abandoned
        // mid-connect (a stuck connection being replaced) shouldn't leave a handshake running.
        options.connectSignal ? AbortSignal.any([this.lifetime.signal, options.connectSignal]) : this.lifetime.signal,
        resolveHost
      );
    };
    this.http = new RoutedHttpAgent(open);
    this.https = new RoutedHttpsAgent(open);
  }
  request(target, headers, signal) {
    return this.send(target, headers, signal, true);
  }
  /** Drops its sockets, in use or kept for reuse, so the next request opens a new one: they may
   * be bound to an address the network no longer has, or have died while the computer slept.
   * Unlike close, it stays usable. */
  reconnect() {
    this.http.destroy();
    this.https.destroy();
  }
  /** Closes its sockets, and gives up on any still connecting. */
  close() {
    this.lifetime.abort();
    this.http.destroy();
    this.https.destroy();
  }
  send(target, headers, signal, retryStale) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(abortError());
      const secure = target.protocol === "https:";
      const sentAt = Date.now();
      let answered = false;
      let timedOut = false;
      const options = {
        method: "GET",
        hostname: targetHost(target),
        port: target.port || void 0,
        path: `${target.pathname}${target.search}`,
        headers,
        agent: secure ? this.https : this.http,
        connectSignal: signal
      };
      const req = (secure ? node_https.request : node_http.request)(options, (res) => {
        answered = true;
        settle();
        resolve({ req, res, sentAt });
      });
      const onAbort = () => void req.destroy(abortError());
      const timer = setTimeout(() => {
        timedOut = true;
        req.destroy(new Error("Connection stalled: no response from server"));
      }, this.timeoutMs);
      const settle = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      };
      req.on("error", (error) => {
        if (answered) return;
        settle();
        if (retryStale && req.reusedSocket && !timedOut && !signal?.aborted) {
          resolve(this.send(target, headers, signal, false));
        } else {
          reject(asConnectionError(error));
        }
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      req.end();
    });
  }
}
const USER_AGENT = "Vynqora/1.0";
function requestHeaders(url, browser) {
  const headers = { "User-Agent": browser?.userAgent ?? USER_AGENT };
  if (browser?.referer) headers["Referer"] = browser.referer;
  const cookie = browser ? cookieHeader(url, browser.cookies) : "";
  if (cookie) headers["Cookie"] = cookie;
  return headers;
}
function cookieHeader(url, cookies) {
  const host2 = url.hostname.toLowerCase();
  const path2 = url.pathname || "/";
  return cookies.filter((cookie) => {
    const domain = cookie.domain.replace(/^\./, "").toLowerCase();
    const domainMatches = cookie.hostOnly ? host2 === domain : host2 === domain || host2.endsWith(`.${domain}`);
    const pathMatches = path2 === cookie.path || path2.startsWith(cookie.path) && (cookie.path.endsWith("/") || path2[cookie.path.length] === "/");
    return domainMatches && pathMatches && (!cookie.secure || url.protocol === "https:");
  }).sort((a, b) => b.path.length - a.path.length).map((cookie) => cookie.name ? `${cookie.name}=${cookie.value}` : cookie.value).join("; ");
}
const MAX_COOKIES = 500;
const MAX_TEXT = 8192;
const UNSAFE = /[\x00-\x1f\x7f]/;
const UNSAFE_IN_COOKIE = /[\x00-\x1f\x7f;]/;
const isText = (value, unsafe = UNSAFE) => typeof value === "string" && value.length <= MAX_TEXT && !unsafe.test(value);
function browserContextFrom(value) {
  if (typeof value !== "object" || value === null) return null;
  const { cookies, referer, userAgent, name } = value;
  if (!Array.isArray(cookies) || cookies.length > MAX_COOKIES) return null;
  if (referer !== void 0 && !(isText(referer) && /^https?:\/\//i.test(referer))) return null;
  if (userAgent !== void 0 && !isText(userAgent)) return null;
  if (name !== void 0 && !(isText(name) && name.length <= 40)) return null;
  const checked2 = [];
  for (const cookie of cookies) {
    if (typeof cookie !== "object" || cookie === null) return null;
    const { name: name2, value: value2, domain, hostOnly, path: path2, secure } = cookie;
    if (!isText(name2, UNSAFE_IN_COOKIE) || !isText(value2, UNSAFE_IN_COOKIE)) return null;
    if (!isText(domain) || !isText(path2) || !path2.startsWith("/")) return null;
    if (typeof hostOnly !== "boolean" || typeof secure !== "boolean") return null;
    checked2.push({ name: name2, value: value2, domain, hostOnly, path: path2, secure });
  }
  return {
    cookies: checked2,
    ...referer !== void 0 && { referer },
    ...userAgent !== void 0 && { userAgent },
    ...name !== void 0 && { name }
  };
}
function normalizeEtag(etag) {
  return etag.trim().replace(/^W\//i, "").replace(/^"(.*)"$/, "$1").replace(/[-;](gzip|br|deflate|zstd)$/i, "");
}
function compareVersion(accepted, seen) {
  const expectedSize = accepted[0]?.totalBytes ?? 0;
  if (expectedSize > 0 && seen.totalBytes > 0 && seen.totalBytes !== expectedSize) {
    return { kind: "size", detail: `it is now ${seen.totalBytes} bytes instead of ${expectedSize}` };
  }
  const etags = accepted.flatMap((version) => version.etag ? [normalizeEtag(version.etag)] : []);
  if (seen.etag && etags.length > 0) {
    return etags.includes(normalizeEtag(seen.etag)) ? { kind: "same" } : { kind: "validators", detail: `its ETag is now ${seen.etag}` };
  }
  const dates = accepted.flatMap((version) => version.lastModified ? [version.lastModified] : []);
  if (seen.lastModified && dates.length > 0 && !dates.includes(seen.lastModified)) {
    return { kind: "validators", detail: `it was modified at ${seen.lastModified}` };
  }
  return { kind: "same" };
}
class RemoteChangedError extends Error {
  constructor(check2, seen) {
    super(
      `The file on the server changed during the download (${check2.detail}). Start the download over.`
    );
    this.check = check2;
    this.seen = seen;
  }
  check;
  seen;
}
class HttpStatusError extends Error {
  constructor(status, retryAfterMs2) {
    super(`Unexpected status ${status} for range request`);
    this.status = status;
    this.retryAfterMs = retryAfterMs2;
  }
  status;
  retryAfterMs;
  /** A server that is busy, briefly broken or limiting requests: worth waiting out, not a sign
   * that asking again will never work. The statuses curl's --retry treats as transient. */
  get transient() {
    return [408, 429, 500, 502, 503, 504].includes(this.status);
  }
}
function retryAfterMs(value, now = Date.now()) {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1e3;
  const at = Date.parse(trimmed);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}
const STALL_TIMEOUT_MS = testKnobs.stallTimeoutMs;
const MAX_REDIRECTS$1 = 5;
function parseContentRange(value) {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  const match = /^\s*bytes\s+(\d+)-(\d+)\/(\d+|\*)\s*$/i.exec(raw);
  if (!match) return null;
  const start = Number(match[1]);
  const end2 = Number(match[2]);
  if (!Number.isFinite(start) || !Number.isFinite(end2) || end2 < start) return null;
  return { start, end: end2, total: match[3] === "*" ? null : Number(match[3]) };
}
function header(res, name) {
  const value = res.headers[name];
  return Array.isArray(value) ? value[0] : value;
}
function versionOf(res, served) {
  const length = header(res, "content-length");
  return {
    etag: header(res, "etag") ?? null,
    lastModified: header(res, "last-modified") ?? null,
    totalBytes: served?.total ?? (res.statusCode === 200 && length ? Number(length) : 0)
  };
}
function downloadChunk(options) {
  const {
    url,
    browser,
    rangeStart,
    rangeEnd,
    connection,
    createDestination,
    onNetworkProgress,
    onProgress,
    signal,
    acceptedVersions,
    onResponse,
    throttle,
    onWriteWait
  } = options;
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const expectedBytes = rangeEnd === null ? null : rangeEnd - rangeStart + 1;
    let bytesDownloaded = 0;
    let settled = false;
    let currentReq = null;
    let currentFileStream = null;
    let stallWatchdog = null;
    const clearWatchdog = () => {
      if (stallWatchdog) {
        clearTimeout(stallWatchdog);
        stallWatchdog = null;
      }
    };
    const resetWatchdog = () => {
      clearWatchdog();
      stallWatchdog = setTimeout(() => {
        fail(asConnectionError(new Error("Connection stalled: no response from server")));
      }, STALL_TIMEOUT_MS);
    };
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearWatchdog();
      signal.removeEventListener("abort", onAbort);
      fn();
    };
    const fail = (error) => finish(() => {
      currentReq?.destroy();
      const stream = currentFileStream;
      if (stream && !stream.closed) {
        stream.once("close", () => reject(error));
        if (stream.errored) stream.destroy();
        else stream.end();
      } else {
        reject(error);
      }
    });
    const onAbort = () => fail(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort);
    const range = rangeStart > 0 || rangeEnd !== null ? { Range: rangeEnd === null ? `bytes=${rangeStart}-` : `bytes=${rangeStart}-${rangeEnd}` } : {};
    const attempt = (targetUrl, redirectsLeft) => {
      void connection.request(targetUrl, { ...requestHeaders(targetUrl, browser), ...range }, signal).then(({ req, res, sentAt }) => {
        if (settled) {
          req.destroy();
          return;
        }
        currentReq = req;
        const dropped = (error) => fail(asConnectionError(error));
        req.on("error", dropped);
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          if (!res.headers.location || redirectsLeft <= 0) {
            fail(new Error("Too many redirects for range request"));
            return;
          }
          attempt(new node_url.URL(res.headers.location, targetUrl), redirectsLeft - 1);
          return;
        }
        const isValidFullBody = status === 200 && rangeStart === 0;
        if (status !== 206 && !isValidFullBody) {
          fail(new HttpStatusError(status, retryAfterMs(header(res, "retry-after"))));
          res.resume();
          return;
        }
        const served = parseContentRange(res.headers["content-range"]);
        const seen = versionOf(res, served);
        const check2 = compareVersion(acceptedVersions, seen);
        if (check2.kind !== "same") {
          fail(new RemoteChangedError(check2, seen));
          res.resume();
          return;
        }
        if (status === 206) {
          if (!served) {
            fail(new Error("Server sent a 206 without a usable Content-Range header"));
            res.resume();
            return;
          }
          if (served.start !== rangeStart) {
            fail(
              new Error(
                `Server returned the wrong range: asked for byte ${rangeStart}, got ${served.start}`
              )
            );
            res.resume();
            return;
          }
          if (rangeEnd !== null && served.end > rangeEnd) {
            fail(
              new Error(
                `Server returned more than the requested range: through byte ${served.end}, asked through ${rangeEnd}`
              )
            );
            res.resume();
            return;
          }
        }
        onResponse?.({ ttfbMs: Date.now() - sentAt, reusedSocket: req.reusedSocket });
        const fileStream = createDestination();
        currentFileStream = fileStream;
        res.on("error", dropped);
        fileStream.on("error", fail);
        resetWatchdog();
        let holds = 0;
        let bodyEnded = false;
        const hold = () => {
          if (holds++ === 0) {
            clearWatchdog();
            res.pause();
          }
        };
        const release = () => {
          if (--holds > 0 || settled || bodyEnded) return;
          resetWatchdog();
          res.resume();
        };
        res.on("data", (chunk) => {
          if (settled) return;
          resetWatchdog();
          const remaining = expectedBytes === null ? chunk.length : expectedBytes - bytesDownloaded;
          const usable = chunk.length <= remaining ? chunk : chunk.subarray(0, Math.max(remaining, 0));
          if (usable.length > 0) {
            bytesDownloaded += usable.length;
            const progress = bytesDownloaded;
            onNetworkProgress(progress);
            if (
              // Every write's callback comes before the writer closes, and this only
              // settles once it has, stopped or not.
              !fileStream.write(usable, (error) => {
                if (error) fail(error);
                else onProgress(progress);
              })
            ) {
              onWriteWait?.(true);
              hold();
              fileStream.once("drain", () => {
                onWriteWait?.(bodyEnded);
                release();
              });
            }
            const wait = throttle?.(usable.length) ?? 0;
            if (wait > 0) {
              hold();
              setTimeout(release, wait);
            }
          }
          if (usable.length < chunk.length) {
            fail(new Error("Server sent more data than the requested range"));
          }
        });
        res.on("end", () => {
          if (settled) return;
          clearWatchdog();
          if (expectedBytes !== null && bytesDownloaded !== expectedBytes) {
            fail(
              new Error(
                `Server returned ${bytesDownloaded} bytes for a ${expectedBytes}-byte range`
              )
            );
            return;
          }
          bodyEnded = true;
          onWriteWait?.(true);
          fileStream.once("finish", () => onWriteWait?.(false));
          fileStream.once("close", () => finish(resolve));
          fileStream.end();
        });
      }).catch(fail);
    };
    attempt(new node_url.URL(url), MAX_REDIRECTS$1);
  });
}
function fetchRange(url, start, end2, connection, browser) {
  return new Promise((resolve, reject) => {
    const attempt = (target, redirectsLeft) => {
      void connection.request(target, { ...requestHeaders(target, browser), Range: `bytes=${start}-${end2}` }).then(({ req, res }) => {
        req.on("error", reject);
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location && redirectsLeft > 0) {
          res.resume();
          attempt(new node_url.URL(res.headers.location, target), redirectsLeft - 1);
          return;
        }
        const served = parseContentRange(res.headers["content-range"]);
        if (status !== 206 || served?.start !== start) {
          res.resume();
          reject(new Error(`Unexpected response to a sample request (status ${status})`));
          return;
        }
        const chunks = [];
        res.setTimeout(STALL_TIMEOUT_MS, () => req.destroy(new Error("Sample request stalled")));
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("error", reject);
        res.on(
          "end",
          () => resolve({ body: Buffer.concat(chunks), version: versionOf(res, served) })
        );
      }).catch(reject);
    };
    attempt(new node_url.URL(url), MAX_REDIRECTS$1);
  });
}
const MIB = 1024 * 1024;
const DEFAULT_MAX_BLOCK_BYTES = 8 * MIB;
const MIN_BLOCK_BYTES = MIB;
const START_STREAMS_PER_NETWORK = 8;
const MAX_STREAMS_PER_NETWORK = 32;
const BLOCKS_PER_STREAM = 2;
function interleave(items, groupOf) {
  const lanes = /* @__PURE__ */ new Map();
  for (const item of items) {
    const lane = lanes.get(groupOf(item));
    if (lane) lane.push(item);
    else lanes.set(groupOf(item), [item]);
  }
  const out = [];
  for (let round = 0; out.length < items.length; round++) {
    for (const lane of lanes.values()) {
      if (round < lane.length) out.push(lane[round]);
    }
  }
  return out;
}
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
function planDownload(request) {
  const { totalBytes, splittable: splittable2 } = request;
  const networkCount = Math.max(1, Math.floor(request.networkCount));
  if (!splittable2 || totalBytes <= 0) {
    return { blockSizeBytes: Math.max(totalBytes, 0), blockCount: 1 };
  }
  const maxBlockBytes = request.maxBlockBytes ?? DEFAULT_MAX_BLOCK_BYTES;
  const targetBlocks = networkCount * MAX_STREAMS_PER_NETWORK * BLOCKS_PER_STREAM;
  const blockSizeBytes = clamp(
    Math.ceil(totalBytes / targetBlocks),
    Math.min(MIN_BLOCK_BYTES, maxBlockBytes),
    maxBlockBytes
  );
  return { blockSizeBytes, blockCount: Math.ceil(totalBytes / blockSizeBytes) };
}
function startingStreams(waiting, networkCount, requested = START_STREAMS_PER_NETWORK) {
  const perNetwork = Math.ceil(waiting / Math.max(1, networkCount));
  return Math.max(1, Math.min(clamp(Math.floor(requested), 1, MAX_STREAMS_PER_NETWORK), perNetwork));
}
function planBlocks(totalBytes, blockSizeBytes) {
  const fresh = (index, rangeStart, rangeEnd) => ({
    kind: "http",
    index,
    rangeStart,
    rangeEnd,
    status: "pending",
    bytesDownloaded: 0,
    bytesByInterface: {}
  });
  if (totalBytes <= 0) return [fresh(0, 0, null)];
  return Array.from({ length: Math.ceil(totalBytes / blockSizeBytes) }, (_, index) => {
    const rangeStart = index * blockSizeBytes;
    return fresh(index, rangeStart, Math.min(rangeStart + blockSizeBytes, totalBytes) - 1);
  });
}
function planPieces(totalBytes, pieceLength) {
  if (totalBytes <= 0 || pieceLength <= 0) return [];
  return Array.from({ length: Math.ceil(totalBytes / pieceLength) }, (_, index) => {
    const rangeStart = index * pieceLength;
    return {
      kind: "torrent",
      index,
      rangeStart,
      rangeEnd: Math.min(rangeStart + pieceLength, totalBytes) - 1,
      status: "pending",
      bytesDownloaded: 0,
      bytesByInterface: {},
      provisionalBytes: 0
    };
  });
}
function nextWaitingBlock(state2, networkId) {
  const otherNetworkFree = state2.streams.some(
    (stream) => stream.interfaceId !== networkId && stream.status === "pending"
  );
  return state2.blocks.find(
    (block) => block.status === "pending" && !(otherNetworkFree && state2.avoid.get(block.index) === networkId)
  );
}
function nextHedgeTarget(state2, who, now, policy) {
  if (state2.diskBehind || state2.blocks.some((block) => block.status === "pending")) return void 0;
  const speedOf = (streamId) => state2.streams.find((stream) => stream.id === streamId)?.speedBytesPerSec ?? 0;
  let target;
  let latest = 0;
  for (const [index, attempts] of state2.attempts) {
    const block = state2.blocks[index];
    if (block?.index !== index || block.rangeEnd === null || block.status !== "downloading")
      continue;
    if (attempts.length === 0 || !attempts.some((attempt) => attempt.kind === "primary")) continue;
    if (attempts.some((attempt) => attempt.streamId === who.id)) continue;
    if ((state2.hedgesUsed.get(index) ?? 0) >= policy.maxHedgesPerBlock) continue;
    if (state2.avoid.get(index) === who.networkId) continue;
    if (attempts.some((attempt) => now - attempt.startedAt < policy.hedgeAfterMs)) continue;
    if (attempts.some((attempt) => attempt.writeWaiting)) continue;
    const remaining = block.rangeEnd - block.rangeStart + 1 - block.bytesDownloaded;
    if (remaining <= 0) continue;
    const eta = Math.min(
      ...attempts.map((attempt) => {
        const speed = speedOf(attempt.streamId);
        return speed ? remaining / speed * 1e3 : Infinity;
      })
    );
    const worthIt = who.speedBytesPerSec ? eta >= 2 * (policy.startupMs + remaining / who.speedBytesPerSec * 1e3) : eta >= policy.hedgeAfterMs;
    if (!worthIt) continue;
    const holders = new Set(attempts.map((attempt) => attempt.networkId));
    const otherNetworkFree = state2.streams.some(
      (stream) => !holders.has(stream.interfaceId) && stream.status === "pending" && state2.avoid.get(index) !== stream.interfaceId
    );
    if (holders.has(who.networkId) && otherNetworkFree) continue;
    if (eta > latest) {
      target = block;
      latest = eta;
    }
  }
  return target;
}
function pickWork(state2, who, now, policy) {
  const waiting = nextWaitingBlock(state2, who.networkId);
  if (waiting) return { kind: "primary", block: waiting };
  const slow = nextHedgeTarget(state2, who, now, policy);
  return slow && { kind: "hedge", block: slow };
}
const SPEED_WINDOW_MS = 3e3;
class Meter {
  total = 0;
  readings = [];
  add(bytes) {
    this.total += bytes;
  }
  /** The rate over the last SPEED_WINDOW_MS, as of `now`. Bytes before the first reading are
   * the meter's starting point, not part of any rate. */
  read(now) {
    const { readings } = this;
    readings.push({ bytes: this.total, time: now });
    while (readings.length > 2 && readings[1].time <= now - SPEED_WINDOW_MS) readings.shift();
    const oldest = readings[0];
    return (this.total - oldest.bytes) / Math.max((now - oldest.time) / 1e3, 1);
  }
}
class Meters {
  connections = /* @__PURE__ */ new Map();
  networks = /* @__PURE__ */ new Map();
  /** Counts `bytes` through connection `connectionId`, on network `networkId`. */
  add(connectionId, networkId, bytes) {
    meterOf(this.connections, connectionId).add(bytes);
    meterOf(this.networks, networkId).add(bytes);
  }
  clear() {
    this.connections.clear();
    this.networks.clear();
  }
}
function meterOf(meters, key) {
  let meter = meters.get(key);
  if (!meter) meters.set(key, meter = new Meter());
  return meter;
}
function updateSpeeds(runtime, now) {
  const { state: state2 } = runtime;
  let changed = false;
  const set2 = (target, key, value) => {
    if (target[key] !== value) changed = true;
    target[key] = value;
  };
  const connections = state2.kind === "http" ? state2.streams : state2.peers;
  for (const connection of connections) {
    const speed = runtime.meters.connections.get(connection.id)?.read(now) ?? 0;
    const moving = connection.status === "downloading" || connection.status === "receiving";
    set2(connection, "speedBytesPerSec", moving ? speed : 0);
  }
  let total = 0;
  for (const network of state2.networks) {
    const speed = runtime.meters.networks.get(network.id)?.read(now) ?? 0;
    set2(network, "speedBytesPerSec", speed);
    total += speed;
  }
  set2(state2, "speedBytesPerSec", total);
  if ("uploadMeters" in runtime) {
    const { uploadMeters, state: state22 } = runtime;
    for (const peer of state22.peers) {
      set2(peer, "uploadSpeedBytesPerSec", uploadMeters.connections.get(peer.id)?.read(now) ?? 0);
    }
    let uploaded = 0;
    for (const network of state22.networks) {
      const speed = uploadMeters.networks.get(network.id)?.read(now) ?? 0;
      set2(network, "uploadSpeedBytesPerSec", speed);
      uploaded += speed;
    }
    set2(state22, "uploadSpeedBytesPerSec", uploaded);
  }
  return changed;
}
const TIME_LEFT_DOWN = 0.3;
const TIME_LEFT_UP = 0.1;
function smoothTimeLeft(previous, elapsedSeconds, estimate) {
  const expected = previous === void 0 ? 0 : previous - elapsedSeconds;
  if (expected <= 0 || estimate <= expected / 2) return estimate;
  const share = estimate < expected ? TIME_LEFT_DOWN : TIME_LEFT_UP;
  return expected + (estimate - expected) * (1 - (1 - share) ** elapsedSeconds);
}
function updateTimeLeft(state2, elapsedSeconds) {
  const wanted = state2.totalBytes - (state2.kind === "torrent" ? state2.skippedBytes : 0);
  const before = state2.timeLeftSeconds;
  state2.timeLeftSeconds = state2.totalBytes > 0 && state2.speedBytesPerSec > 0 ? smoothTimeLeft(
    before,
    elapsedSeconds,
    Math.max(0, wanted - state2.bytesDownloaded) / state2.speedBytesPerSec
  ) : void 0;
  return state2.timeLeftSeconds !== before;
}
function clearSpeeds(state2) {
  state2.speedBytesPerSec = 0;
  state2.timeLeftSeconds = void 0;
  const connections = state2.kind === "http" ? state2.streams : state2.peers;
  for (const connection of connections) connection.speedBytesPerSec = 0;
  for (const network of state2.networks) network.speedBytesPerSec = 0;
  if (state2.kind === "http") state2.diskLimited = void 0;
  if (state2.kind === "torrent") {
    state2.uploadSpeedBytesPerSec = 0;
    for (const network of state2.networks) network.uploadSpeedBytesPerSec = 0;
    for (const peer of state2.peers) peer.uploadSpeedBytesPerSec = 0;
  }
}
function delay(ms, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
function recomputeAggregates(state2, units) {
  let total = 0;
  const byNetwork = /* @__PURE__ */ new Map();
  for (const block of units) {
    total += block.bytesDownloaded;
    for (const [id, bytes] of Object.entries(block.bytesByInterface)) {
      byNetwork.set(id, (byNetwork.get(id) ?? 0) + bytes);
    }
  }
  state2.bytesDownloaded = total;
  for (const network of state2.networks) {
    network.bytesDownloaded = byNetwork.get(network.id) ?? 0;
  }
}
const debug = process.env["PLEXO_DEBUG"] ? (...args) => console.debug("[vynqora]", ...args) : () => {
};
const MAX_CHUNK_RETRIES = 5;
const RETRY_BASE_DELAY_MS = testKnobs.retryBaseDelayMs;
const RETRY_MAX_DELAY_MS = 15e3;
const UNREACHABLE_RETRY_MS = 5e3;
const SERVER_BUSY_FOR_MS = testKnobs.serverBusyForMs;
const RETRY_AFTER_MAX_MS = 12e4;
function retryDelayMs(attempt) {
  const exact = Math.min(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1), RETRY_MAX_DELAY_MS);
  return exact * (0.8 + 0.4 * Math.random());
}
const SLOW_RATIO = 0.1;
const SLOW_WARMUP_MS = testKnobs.slowWarmupMs;
const SLOW_FOR_MS = testKnobs.slowForMs;
const SILENT_AFTER_MS = testKnobs.silentAfterMs;
const MAX_REFRESHES_PER_BLOCK = 2;
const SCHEDULER_POLICY = {
  hedgeAfterMs: testKnobs.hedgeAfterMs,
  maxHedgesPerBlock: 2,
  startupMs: 1e3
};
function splittable(request) {
  return request.supportsRanges && request.totalBytes > 0;
}
function concurrencyFor(request, host2) {
  if (!splittable(request) || testStreamsPerNetwork() !== null) return null;
  const picked = pickedStreams(request);
  return picked === void 0 ? new ConcurrencyController(
    MAX_STREAMS_PER_NETWORK,
    true,
    (networkId) => Math.floor(MAX_STREAMS_PER_NETWORK / Math.max(1, host2.downloadsOn(networkId)))
  ) : new ConcurrencyController(picked, false);
}
function pickedStreams(request) {
  const picked = request.streamsPerNetwork;
  return Number.isInteger(picked) && picked >= 1 && picked <= MAX_STREAMS_PER_NETWORK ? picked : void 0;
}
const IDLE_POLL_MS = 250;
const REFRESH_HANDOFF_MS = IDLE_POLL_MS + 50;
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
function newStream(id, networkId) {
  return {
    id,
    interfaceId: networkId,
    rangeStart: 0,
    rangeEnd: null,
    bytesDownloaded: 0,
    speedBytesPerSec: 0,
    status: "pending"
  };
}
function requestedVersion(request) {
  return { etag: request.etag, lastModified: request.lastModified, totalBytes: request.totalBytes };
}
const SAMPLE_BYTES = 16 * 1024;
const MAX_SAMPLES = 8;
const SAMPLE_TRIES = 4;
async function compareSamples(target, url, browser, connection, label) {
  const withData = target.blocks.filter((block) => block.bytesDownloaded > 0);
  const step = Math.max(1, withData.length / MAX_SAMPLES);
  const picks = Array.from(
    { length: Math.min(MAX_SAMPLES, withData.length) },
    (_, i) => withData[Math.floor(i * step)]
  );
  let compared = 0;
  for (const block of picks) {
    let local;
    try {
      local = await target.file.read(
        block.rangeStart,
        Math.min(SAMPLE_BYTES, block.bytesDownloaded)
      );
    } catch {
      continue;
    }
    if (local.length === 0) continue;
    for (let tries = 0; tries < SAMPLE_TRIES; tries++) {
      try {
        const remote = await fetchRange(
          url,
          block.rangeStart,
          block.rangeStart + local.length - 1,
          connection,
          browser
        );
        if (label && compareVersion([label], remote.version).kind !== "same") continue;
        if (!remote.body.equals(local)) return "different";
        compared += 1;
        break;
      } catch {
        return "unknown";
      }
    }
  }
  return compared > 0 ? "same" : "unknown";
}
class HttpTransfer {
  constructor(runtime, host2) {
    this.runtime = runtime;
    this.host = host2;
    this.acceptedVersions = [requestedVersion(runtime.requestPayload)];
    this.concurrency = concurrencyFor(runtime.requestPayload, host2);
  }
  runtime;
  host;
  chunkRuntimes = /* @__PURE__ */ new Map();
  /** The running streams' workers, by stream id. Empty unless the download is running. */
  workers = /* @__PURE__ */ new Map();
  /** Each network's status as reconcile last left it; how it tells a network that has just come
   * into use. Cleared at the start of each run. */
  reconciled = /* @__PURE__ */ new Map();
  /** The version this download started on, plus any since confirmed to serve identical bytes
   * (see confirmSameBytes). Not persisted: after a restart, a confirmation is simply redone. */
  acceptedVersions;
  /** Slow-connection refreshes per block index, capped at MAX_REFRESHES_PER_BLOCK. */
  refreshesByBlock = /* @__PURE__ */ new Map();
  /** For a block whose last attempt delivered nothing, the network that made it. That network
   * leaves the block to another one while another is free to take it (see scheduler.ts). Not
   * persisted: it only steers the next hand-out. */
  avoidNetworkByBlock = /* @__PURE__ */ new Map();
  /** Attempts in flight, by block index. */
  attempts = /* @__PURE__ */ new Map();
  /** Hedges started per block index, capped at SCHEDULER_POLICY.maxHedgesPerBlock. */
  hedgesByBlock = /* @__PURE__ */ new Map();
  /** By network id: everything its streams have received, and when it last showed it was alive —
   * received something, or came into use. */
  traffic = /* @__PURE__ */ new Map();
  /** By network id: until when the server asked (Retry-After) not to be sent new requests over
   * it. */
  holdUntil = /* @__PURE__ */ new Map();
  /** Decides how many streams each network runs; kept for the whole download, so a pause and
   * resume doesn't forget what it has found out. */
  concurrency;
  /** Whether the disk is what holds the download back, for Auto, the user and hedges. */
  disk = new DiskWatch();
  /**
   * Each network's streams in line with what it can do now:
   * - A network that has just come into use (on) starts a set of them (see startingStreams);
   *   from there concurrency.ts sizes it.
   * - One that can't reach the server (unreachable) keeps a single stream trying, to find out
   *   when it can again.
   * - One that is off, offline or failed runs none. Retiring a stream costs nothing: what it
   *   wrote stays, and whoever takes its block next resumes from there.
   * A download that can't be split runs one stream, on the first network able to carry it.
   */
  reconcile() {
    const { state: state2 } = this.runtime;
    const canSplit = splittable(this.runtime.requestPayload);
    const usable = state2.networks.filter(
      (network) => network.status === "on" || network.status === "unreachable"
    );
    const running = canSplit ? usable : usable.slice(0, 1);
    const joining = running.filter(
      (network) => network.status === "on" && (this.reconciled.get(network.id) !== "on" || this.liveStreams(network.id).length === 0)
    );
    const starting = canSplit ? startingStreams(
      this.runtime.blocks.filter((block) => block.status === "pending").length,
      joining.length,
      testStreamsPerNetwork() ?? pickedStreams(this.runtime.requestPayload)
    ) : 1;
    const now = Date.now();
    const toStart = [];
    for (const network of state2.networks) {
      const live = this.liveStreams(network.id);
      const target = !running.includes(network) ? 0 : network.status === "unreachable" ? 1 : joining.includes(network) ? Math.max(
        live.length,
        Math.min(starting, this.concurrency?.limit(network.id) ?? starting)
      ) : live.length;
      if (joining.includes(network)) this.trafficOf(network.id).aliveAt = now;
      if (live.length > target) this.retireStreams(network.id, live.length - target);
      for (const chunk of live.slice(0, target)) {
        if (!this.workers.has(chunk.id)) toStart.push(chunk);
      }
      if (target > live.length) {
        toStart.push(...this.addStreams(network.id, target - live.length));
      }
      this.reconciled.set(network.id, network.status);
    }
    this.startStreams(interleave(toStart, (chunk) => chunk.interfaceId));
  }
  tick(now) {
    this.refreshStuckConnections(now);
    this.host.reconcile();
    const snapshot = this.concurrencySnapshot(now);
    this.adjustStreams(this.concurrency?.tick(snapshot));
    for (const self of this.chunkRuntimes.values()) {
      self.refused = false;
      self.served = false;
    }
  }
  /** Looks at whether the disk is what holds the download back, and tells the user: as soon as
   * Auto would act on it, and until the disk has kept up for as long as Auto waits to add streams
   * back. Whatever the stream count, Auto or picked. */
  noteDisk(now, writing, held) {
    this.disk.sample(now, writing, held);
    const limited = writing > 0 && (this.disk.lasted("behind", now) >= DISK_PATIENCE_MS || !!this.runtime.state.diskLimited && this.disk.lasted("keeping-up", now) < DISK_RECOVER_MS);
    if (limited === !!this.runtime.state.diskLimited) return;
    this.runtime.state.diskLimited = limited || void 0;
    this.host.scheduleUpdate();
  }
  running() {
    return this.workers.values();
  }
  abort() {
    for (const self of this.chunkRuntimes.values()) self.controller.abort();
  }
  reset() {
    this.avoidNetworkByBlock.clear();
    this.reconciled.clear();
    this.disk.reset();
  }
  systemResumed(now) {
    for (const traffic of this.traffic.values()) traffic.aliveAt = now;
    for (const self of this.chunkRuntimes.values()) {
      self.warmSince = now;
      self.slowSince = null;
    }
    this.wake(
      () => true,
      () => true
    );
  }
  /**
   * Gets streams going again now, rather than when their backoff runs out: what held them back
   * has changed. The ones `reconnect` picks also drop their sockets, and what they were fetching
   * is taken up again on a new one: a refresh, so nothing is lost and no retry is counted.
   */
  wake(pick, reconnect) {
    for (const chunk of this.runtime.state.streams) {
      const self = this.chunkRuntimes.get(chunk.id);
      if (!self || self.retiring || !pick(chunk.interfaceId)) continue;
      self.failures = 0;
      if (reconnect(chunk.interfaceId)) {
        if (self.attempt) this.abortAttempt(self.attempt, "refresh");
        self.connection.reconnect();
      }
      self.nudge.abort();
    }
  }
  /** Waits out a backoff; cut short when the stream stops, or is woken (see wake). */
  async backOff(self, ms) {
    await delay(ms, AbortSignal.any([self.wait, self.nudge.signal]));
    if (self.nudge.signal.aborted) self.nudge = new AbortController();
  }
  network(id) {
    const network = this.runtime.state.networks.find((entry) => entry.id === id);
    if (!network) throw new Error(`Unknown network ${id}`);
    return network;
  }
  /** A network's streams that aren't on their way out. */
  liveStreams(networkId) {
    return this.runtime.state.streams.filter(
      (chunk) => chunk.interfaceId === networkId && !this.chunkRuntimes.get(chunk.id)?.retiring
    );
  }
  trafficOf(networkId) {
    let traffic = this.traffic.get(networkId);
    if (!traffic) this.traffic.set(networkId, traffic = { received: 0, aliveAt: 0 });
    return traffic;
  }
  startStreams(chunks) {
    for (const chunk of chunks) {
      this.workers.set(
        chunk.id,
        this.runWorker(chunk).finally(() => {
          this.workers.delete(chunk.id);
          if (this.chunkRuntimes.get(chunk.id)?.retiring) this.removeStream(chunk);
        })
      );
    }
    if (chunks.length > 0) this.host.scheduleUpdate();
  }
  adjustStreams(actions) {
    for (const action of actions ?? []) {
      if (action.kind === "add") {
        this.startStreams(this.addStreams(action.networkId, action.count));
      } else {
        this.retireStreams(action.networkId, action.count);
      }
    }
  }
  /**
   * Reconnects a connection that isn't carrying its weight. Reconnecting is cheap — the block
   * resumes from the staging file — and a fresh connection usually lands somewhere healthy.
   *
   * - Silent: nothing received for SILENT_AFTER_MS while the file is demonstrably being served
   *   to others. Judged by the clock alone, so it also catches a network that has yet to
   *   deliver a byte and therefore has no speed to be compared with.
   * - Crawling: under SLOW_RATIO of its network's reference speed for SLOW_FOR_MS. The reference
   *   is the median of what connections on the same network are doing now and did on their last
   *   finished block — its own included, which covers the tail (everyone else is done) and a
   *   network with a single connection. Networks are never compared with each other: cellular
   *   is expected to be slower than Wi-Fi.
   *
   * Reconnecting only swaps one connection for another, and stops after a couple of tries; what
   * can finish a block whose connections all crawl is a hedge (see scheduler.ts).
   */
  refreshStuckConnections(now) {
    if (!this.runtime.requestPayload.supportsRanges) return;
    let unreachable = false;
    for (const chunk of this.runtime.state.streams) {
      const self = this.chunkRuntimes.get(chunk.id);
      const attempt = self?.attempt;
      if (!self || !attempt || attempt.abortReason) continue;
      if (attempt.writeWaiting) {
        self.slowSince = null;
        continue;
      }
      const silent = this.isSilent(attempt, now);
      if (silent && this.markUnreachable(this.network(attempt.networkId), now)) {
        unreachable = true;
      }
      if (silent) self.refused = true;
      const index = attempt.block.index;
      const refreshes = this.refreshesByBlock.get(index) ?? 0;
      const isPrimary = attempt.kind === "primary";
      if (isPrimary && refreshes >= MAX_REFRESHES_PER_BLOCK) continue;
      if (silent || isPrimary && this.isCrawling(chunk, self, now)) {
        if (isPrimary) this.refreshesByBlock.set(index, refreshes + 1);
        this.abortAttempt(attempt, "refresh");
      }
    }
    if (unreachable) this.host.reconcile();
  }
  /** Marks a network in use that has received nothing for SILENT_AFTER_MS as unable to reach the
   * server. Whether it did. */
  markUnreachable(network, now) {
    if (network.status !== "on") return false;
    if (now - this.trafficOf(network.id).aliveAt < SILENT_AFTER_MS) return false;
    network.status = "unreachable";
    return true;
  }
  isSilent(attempt, now) {
    if (attempt.networkReceived > 0 || now - attempt.startedAt < SILENT_AFTER_MS) return false;
    return this.runtime.blocks.some(
      (block) => block.index !== attempt.block.index && block.bytesDownloaded > 0
    );
  }
  isCrawling(chunk, self, now) {
    const warm = (connection) => now - connection.warmSince >= SLOW_WARMUP_MS;
    if (!warm(self)) return false;
    const reference = [];
    for (const other of this.runtime.state.streams) {
      if (other.interfaceId !== chunk.interfaceId) continue;
      const peer = this.chunkRuntimes.get(other.id);
      if (!peer) continue;
      if (peer.lastBlockSpeed > 0) reference.push(peer.lastBlockSpeed);
      if (other !== chunk && peer.attempt && warm(peer)) reference.push(other.speedBytesPerSec);
    }
    if (reference.length === 0 || chunk.speedBytesPerSec >= median(reference) * SLOW_RATIO) {
      self.slowSince = null;
      return false;
    }
    self.slowSince ??= now;
    return now - self.slowSince >= SLOW_FOR_MS;
  }
  abortAttempt(attempt, reason) {
    if (attempt.abortReason) return;
    attempt.abortReason = reason;
    attempt.abort.abort();
  }
  // --- attempts ---------------------------------------------------------------------------------
  //
  // A stream's life is a loop: ask the scheduler for work, run it as an attempt, then apply what
  // became of it. Everything that changes the download's state happens in the synchronous stretches
  // between awaits, so a stream never sees another's half-finished change.
  /** Where an attempt has got to in its block. */
  attemptPosition(attempt) {
    return (attempt.startOffset ?? 0) + attempt.received;
  }
  /** How far the block's other attempts have got: what is safe to keep counted when one lets go. */
  otherAttemptsPosition(attempt) {
    let furthest = 0;
    for (const other of this.attempts.get(attempt.block.index) ?? []) {
      if (other !== attempt) furthest = Math.max(furthest, this.attemptPosition(other));
    }
    return furthest;
  }
  /** The stream holds no block: it says so, rather than keeping the last one's numbers on show. */
  goIdle(chunk) {
    chunk.status = "pending";
    chunk.currentBlockIndex = void 0;
    chunk.hedge = void 0;
    chunk.speedBytesPerSec = 0;
  }
  beginAttempt(chunk, self, work) {
    const { block } = work;
    const attempt = {
      kind: work.kind,
      block,
      streamId: chunk.id,
      networkId: chunk.interfaceId,
      startOffset: null,
      received: 0,
      networkReceived: 0,
      lastNetworkAt: 0,
      writeWaiting: false,
      startedAt: Date.now(),
      // Whoever held this block before now is the one whose tail bytes a truncation would
      // discard — captured before the lease overwrites the field.
      previousWriter: block.interfaceId,
      abort: new AbortController(),
      abortReason: null,
      response: null
    };
    if (work.kind === "primary") {
      block.status = "downloading";
      block.interfaceId = chunk.interfaceId;
      this.avoidNetworkByBlock.delete(block.index);
    } else {
      this.hedgesByBlock.set(block.index, (this.hedgesByBlock.get(block.index) ?? 0) + 1);
    }
    const inFlight = this.attempts.get(block.index);
    if (inFlight) inFlight.push(attempt);
    else this.attempts.set(block.index, [attempt]);
    self.attempt = attempt;
    chunk.status = "downloading";
    chunk.hedge = work.kind === "hedge" ? true : void 0;
    chunk.rangeStart = block.rangeStart;
    chunk.rangeEnd = block.rangeEnd;
    chunk.currentBlockIndex = block.index;
    return attempt;
  }
  /** Takes the attempt off the books. Safe to repeat. */
  endAttempt(self, attempt) {
    const inFlight = this.attempts.get(attempt.block.index);
    if (inFlight) {
      const position = inFlight.indexOf(attempt);
      if (position >= 0) inFlight.splice(position, 1);
      if (inFlight.length === 0) this.attempts.delete(attempt.block.index);
    }
    if (self.attempt === attempt) self.attempt = null;
  }
  /** Sends the request and reports how it ended. Never throws. */
  async executeAttempt(chunk, self, attempt) {
    const { block } = attempt;
    try {
      if (attempt.kind === "primary") {
        attempt.startOffset = this.runtime.requestPayload.supportsRanges ? block.bytesDownloaded : 0;
        const keep = Math.max(attempt.startOffset, this.otherAttemptsPosition(attempt));
        if (retractBlock(block, keep, attempt.previousWriter) > 0) {
          recomputeAggregates(this.runtime.state, this.runtime.blocks);
        }
      } else {
        attempt.startOffset = block.bytesDownloaded;
      }
      const length = block.rangeEnd === null ? null : block.rangeEnd - block.rangeStart + 1;
      if (length !== null && attempt.startOffset >= length) {
        return attempt.kind === "primary" ? { type: "completed" } : { type: "aborted", reason: "lost" };
      }
      attempt.startedAt = Date.now();
      await downloadChunk({
        url: this.runtime.requestPayload.url,
        browser: this.runtime.requestPayload.browser,
        rangeStart: block.rangeStart + attempt.startOffset,
        rangeEnd: block.rangeEnd,
        connection: self.connection,
        createDestination: () => this.runtime.file.writer(block.rangeStart + (attempt.startOffset ?? 0)),
        signal: AbortSignal.any([self.controller.signal, attempt.abort.signal]),
        acceptedVersions: this.acceptedVersions,
        onResponse: (info) => attempt.response = info,
        throttle: (bytes) => this.host.limits.take(attempt.networkId, bytes),
        onWriteWait: (waiting) => attempt.writeWaiting = waiting,
        onNetworkProgress: (bytesThisRun) => {
          const delta = bytesThisRun - attempt.networkReceived;
          if (delta > 0) {
            attempt.networkReceived = bytesThisRun;
            attempt.lastNetworkAt = Date.now();
            this.onNetworkProgress(chunk, self, delta);
          }
        },
        onProgress: (bytesThisRun) => {
          const delta = bytesThisRun - attempt.received;
          if (delta > 0) {
            attempt.received = bytesThisRun;
            this.disk.landed(Date.now());
            this.onAttemptProgress(chunk, attempt);
          }
        }
      });
      return { type: "completed" };
    } catch (error) {
      const status = this.runtime.state.status;
      if (self.controller.signal.aborted || status !== "downloading") return { type: "stopped" };
      if (attempt.abortReason) return { type: "aborted", reason: attempt.abortReason };
      return { type: "failed", error };
    }
  }
  onNetworkProgress(chunk, self, deltaBytes) {
    const now = Date.now();
    self.receivedBytes += deltaBytes;
    self.served = true;
    const traffic = this.trafficOf(chunk.interfaceId);
    traffic.received += deltaBytes;
    traffic.aliveAt = now;
    const network = this.network(chunk.interfaceId);
    if (network.status === "unreachable") {
      network.status = "on";
      self.failures = 0;
    }
    this.runtime.meters.add(chunk.id, chunk.interfaceId, deltaBytes);
    this.host.scheduleUpdate();
  }
  onAttemptProgress(chunk, attempt) {
    const gained = advanceBlock(attempt.block, attempt.networkId, this.attemptPosition(attempt));
    chunk.bytesDownloaded += gained;
    this.network(attempt.networkId).bytesDownloaded += gained;
    this.runtime.state.bytesDownloaded += gained;
    this.host.scheduleUpdate();
  }
  /** Applies what became of an attempt to the download. 'stop' ends the stream. */
  async finishAttempt(chunk, self, attempt, outcome) {
    debug("attempt", {
      block: attempt.block.index,
      stream: chunk.id,
      network: attempt.networkId,
      kind: attempt.kind,
      outcome: outcome.type === "aborted" ? `aborted:${outcome.reason}` : outcome.type,
      networkBytes: attempt.networkReceived,
      writtenBytes: attempt.received,
      ms: Date.now() - attempt.startedAt,
      ...attempt.response
    });
    switch (outcome.type) {
      case "completed":
        return this.finishCompleted(chunk, self, attempt);
      case "stopped":
        return this.finishStopped(chunk, self, attempt);
      case "aborted":
        return this.finishAborted(chunk, self, attempt, outcome.reason);
      case "failed":
        return this.finishFailed(chunk, self, attempt, outcome.error);
    }
  }
  finishCompleted(chunk, self, attempt) {
    const { block } = attempt;
    if (block.status === "completed") {
      this.letGo(chunk, self, attempt, false);
      return "continue";
    }
    this.endAttempt(self, attempt);
    block.status = "completed";
    block.interfaceId = attempt.networkId;
    if (block.rangeEnd !== null) {
      const blockBytes = block.rangeEnd - block.rangeStart + 1;
      chunk.bytesDownloaded += advanceBlock(block, attempt.networkId, blockBytes);
      self.lastBlockSpeed = attempt.networkReceived / Math.max(1, (attempt.lastNetworkAt || Date.now()) - attempt.startedAt) * 1e3;
    }
    self.failures = 0;
    self.strikes = 0;
    for (const rival of this.attempts.get(block.index) ?? []) this.abortAttempt(rival, "lost");
    recomputeAggregates(this.runtime.state, this.runtime.blocks);
    this.host.scheduleUpdate();
    return "continue";
  }
  /** The stream was stopped while its request was in flight. */
  finishStopped(chunk, self, attempt) {
    this.letGo(chunk, self, attempt, false);
    chunk.status = this.runtime.state.status === "paused" ? "paused" : "cancelled";
    return "stop";
  }
  async finishAborted(chunk, self, attempt, reason) {
    this.letGo(chunk, self, attempt, reason === "refresh" && attempt.networkReceived === 0);
    if (reason === "refresh" && attempt.kind === "primary") {
      this.host.scheduleUpdate();
      await delay(REFRESH_HANDOFF_MS, self.wait);
      self.warmSince = Date.now();
      self.slowSince = null;
    }
    return "continue";
  }
  async finishFailed(chunk, self, attempt, error) {
    const message2 = error instanceof Error ? error.message : String(error);
    const network = this.network(attempt.networkId);
    const deliveredNothing = attempt.networkReceived === 0;
    if (error instanceof RemoteChangedError) {
      const verdict = error.check.kind === "size" ? "different" : await this.confirmSameBytes(self.connection, error.seen);
      if (this.runtime.state.status !== "downloading") {
        return this.finishStopped(chunk, self, attempt);
      }
      if (verdict === "same") {
        if (compareVersion(this.acceptedVersions, error.seen).kind !== "same") {
          this.acceptedVersions.push(error.seen);
        }
        this.letGo(chunk, self, attempt, false);
        return "continue";
      }
      if (verdict === "different") {
        this.host.failDownload(message2, true);
        return this.finishStopped(chunk, self, attempt);
      }
    }
    if (error instanceof NoCompatibleRouteError) {
      this.letGo(chunk, self, attempt, deliveredNothing);
      this.host.failNetwork(network, message2);
      return "stop";
    }
    if (error instanceof ConnectionError && this.markUnreachable(network, Date.now())) {
      this.host.reconcile();
    }
    if (attempt.kind === "hedge") {
      this.letGo(chunk, self, attempt, deliveredNothing);
      return "continue";
    }
    if (network.status === "on") network.retries += 1;
    if (attempt.networkReceived > 0) self.failures = 0;
    if (attempt.received > 0) {
      self.strikes = 0;
      self.busySince = null;
    }
    self.failures += 1;
    this.letGo(chunk, self, attempt, deliveredNothing);
    const now = Date.now();
    if (error instanceof HttpStatusError && [403, 429, 503].includes(error.status)) {
      self.refused = true;
    }
    const busy = error instanceof HttpStatusError && error.transient;
    if (busy) self.busySince ??= now;
    const waitingOut = busy && now - (self.busySince ?? now) < SERVER_BUSY_FOR_MS;
    if (!(error instanceof ConnectionError) && ++self.strikes > MAX_CHUNK_RETRIES && !waitingOut) {
      self.retiring = true;
      if (this.liveStreams(network.id).length === 0) {
        this.host.failNetwork(network, message2);
      }
      return "stop";
    }
    let wait = retryDelayMs(self.failures);
    if (network.status === "unreachable") wait = Math.min(wait, UNREACHABLE_RETRY_MS);
    if (error instanceof HttpStatusError && error.transient && error.retryAfterMs !== null) {
      const asked2 = Math.min(error.retryAfterMs, RETRY_AFTER_MAX_MS);
      wait = Math.max(wait, asked2);
      this.holdUntil.set(network.id, Math.max(this.holdUntil.get(network.id) ?? 0, now + asked2));
    }
    chunk.status = "retrying";
    this.host.scheduleUpdate();
    await this.backOff(self, wait);
    const statusAfterDelay = this.runtime.state.status;
    if (self.controller.signal.aborted || statusAfterDelay !== "downloading") {
      chunk.status = statusAfterDelay === "paused" ? "paused" : "cancelled";
      chunk.speedBytesPerSec = 0;
      return "stop";
    }
    this.goIdle(chunk);
    self.warmSince = Date.now();
    self.slowSince = null;
    return "continue";
  }
  /**
   * The stream stops working on the attempt's block without having finished it. A primary hands
   * the block back to the queue; a hedge just drops out. Either way what it wrote stays counted.
   * When the attempt delivered nothing, its network is remembered (see scheduler.ts).
   */
  letGo(chunk, self, attempt, deliveredNothing) {
    this.endAttempt(self, attempt);
    const { block } = attempt;
    if (attempt.kind === "primary" && block.status === "downloading") block.status = "pending";
    if (deliveredNothing) this.avoidNetworkByBlock.set(block.index, attempt.networkId);
    this.goIdle(chunk);
  }
  /** One look at the download's streams: what concurrency.ts sizes them by, and what the disk is
   * judged by (see noteDisk). */
  concurrencySnapshot(now) {
    const inUse = this.runtime.state.networks.filter((network) => network.status === "on");
    let writing = 0;
    let held = 0;
    const networks = inUse.map(({ id }) => {
      let streams = 0;
      let answered = 0;
      let refused = 0;
      let served = 0;
      for (const chunk of this.liveStreams(id)) {
        const self = this.chunkRuntimes.get(chunk.id);
        streams++;
        if (self && self.receivedBytes > 0) answered++;
        if (self?.refused) refused++;
        if (self?.served) served++;
        if (self?.attempt) writing++;
        if (self?.attempt?.writeWaiting) held++;
      }
      return { id, streams, answered, refused, served };
    });
    this.noteDisk(now, writing, held);
    const waiting = this.runtime.blocks.filter((block) => block.status === "pending").length;
    const { reading, since } = this.disk;
    return { now, networks, spareWork: waiting, disk: { reading, since } };
  }
  /** New streams on `networkId`, put on the download's list for the caller to start. */
  addStreams(networkId, count) {
    let id = Math.max(-1, ...this.runtime.state.streams.map((chunk) => chunk.id));
    const added = Array.from({ length: count }, () => newStream(++id, networkId));
    this.runtime.state.streams.push(...added);
    this.runtime.state.peakStreams = Math.max(
      this.runtime.state.peakStreams ?? 0,
      this.runtime.state.streams.length
    );
    debug("streams", { network: networkId, added: count });
    this.host.scheduleUpdate();
    return added;
  }
  /** Stops `count` streams on `networkId` for good. Stopping partway through a block
   * costs nothing: what it wrote stays, and whoever takes the block next resumes from there. */
  retireStreams(networkId, count) {
    if (count < 1) return;
    const rank = (chunk) => {
      const self = this.chunkRuntimes.get(chunk.id);
      return self?.refused ? 2 : (self?.failures ?? 0) > 0 ? 1 : 0;
    };
    const order = this.liveStreams(networkId).sort((a, b) => rank(b) - rank(a) || b.id - a.id);
    for (const chunk of order.slice(0, count)) {
      const self = this.chunkRuntimes.get(chunk.id);
      if (self && this.workers.has(chunk.id)) {
        self.retiring = true;
        self.controller.abort();
      } else {
        this.removeStream(chunk);
      }
    }
    debug("streams", { network: networkId, retired: count });
  }
  /** Takes a retired stream off the list. */
  removeStream(chunk) {
    this.chunkRuntimes.delete(chunk.id);
    this.runtime.meters.connections.delete(chunk.id);
    const index = this.runtime.state.streams.indexOf(chunk);
    if (index < 0) return;
    this.runtime.state.streams.splice(index, 1);
    this.host.scheduleUpdate();
  }
  async runWorker(chunk) {
    const controller = new AbortController();
    const self = {
      controller,
      wait: AbortSignal.any([controller.signal, this.runtime.stop.signal]),
      nudge: new AbortController(),
      connection: new StreamConnection(() => this.host.networks.find(chunk.interfaceId), {
        timeoutMs: testKnobs.stallTimeoutMs,
        connectTimeoutMs: testKnobs.connectTimeoutMs
      }),
      attempt: null,
      warmSince: Date.now(),
      slowSince: null,
      lastBlockSpeed: 0,
      receivedBytes: 0,
      failures: 0,
      strikes: 0,
      busySince: null,
      refused: false,
      served: false,
      retiring: false
    };
    this.chunkRuntimes.set(chunk.id, self);
    try {
      while (this.runtime.state.status === "downloading") {
        if (controller.signal.aborted || self.retiring) break;
        const holdFor = (this.holdUntil.get(chunk.interfaceId) ?? 0) - Date.now();
        if (holdFor > 0) {
          this.goIdle(chunk);
          chunk.status = "retrying";
          this.host.scheduleUpdate();
          await this.backOff(self, holdFor + Math.random() * Math.min(1e3, holdFor / 10));
          continue;
        }
        const work = pickWork(
          {
            blocks: this.runtime.blocks,
            streams: this.runtime.state.streams,
            attempts: this.attempts,
            avoid: this.avoidNetworkByBlock,
            hedgesUsed: this.hedgesByBlock,
            diskBehind: this.disk.reading === "behind"
          },
          {
            id: chunk.id,
            networkId: chunk.interfaceId,
            speedBytesPerSec: self.lastBlockSpeed || void 0
          },
          Date.now(),
          SCHEDULER_POLICY
        );
        if (!work) {
          this.goIdle(chunk);
          if (this.runtime.blocks.some((b) => b.status === "pending" || b.status === "downloading")) {
            this.host.scheduleUpdate();
            await delay(IDLE_POLL_MS, self.wait);
            continue;
          }
          chunk.status = "completed";
          this.host.scheduleUpdate();
          break;
        }
        const attempt = this.beginAttempt(chunk, self, work);
        this.host.scheduleUpdate();
        const outcome = await this.executeAttempt(chunk, self, attempt);
        let next;
        try {
          next = await this.finishAttempt(chunk, self, attempt, outcome);
        } finally {
          this.endAttempt(self, attempt);
        }
        if (next === "stop") break;
      }
    } finally {
      self.connection.close();
    }
    this.host.scheduleUpdate();
  }
  /**
   * Settles whether a server labelling the file differently (new ETag or Last-Modified, same
   * size) is serving the same bytes — load-balanced servers often disagree on labels for
   * identical files — or a new version. Re-fetches a spread of bytes this download already has
   * on disk, from a server presenting the new label, and compares them.
   *
   * 'unknown' when there's nothing on disk to compare yet or the samples couldn't be fetched;
   * the caller then treats the response as an ordinary failed request and retries.
   */
  async confirmSameBytes(connection, seen) {
    if (compareVersion(this.acceptedVersions, seen).kind === "same") return "same";
    const { url, browser } = this.runtime.requestPayload;
    return compareSamples(this.runtime, url, browser, connection, seen);
  }
}
const GENERIC_WRITE = 1073741824;
const SHARE_ALL = 7;
const OPEN_EXISTING = 3;
const FSCTL_SET_SPARSE = 590020;
const INVALID_HANDLE = BigInt.asUintN(64, -1n);
let kernel32 = null;
function load() {
  kernel32 ??= (async () => {
    try {
      const { default: koffi } = await import("koffi");
      const lib = koffi.load("kernel32.dll");
      return {
        createFile: lib.func(
          "void * __stdcall CreateFileW(const char16_t *name, uint32_t access, uint32_t share, void *security, uint32_t disposition, uint32_t flags, void *template)"
        ),
        deviceIoControl: lib.func(
          "int __stdcall DeviceIoControl(void *handle, uint32_t code, void *input, uint32_t inputSize, void *output, uint32_t outputSize, _Out_ uint32_t *returned, void *overlapped)"
        ),
        closeHandle: lib.func("int __stdcall CloseHandle(void *handle)"),
        address: (handle2) => koffi.address(handle2)
      };
    } catch (error) {
      console.warn("Sparse staging files unavailable:", error);
      return null;
    }
  })();
  return kernel32;
}
const call = (fn, ...args) => new Promise(
  (resolve, reject) => fn.async(...args, (error, result) => error ? reject(error) : resolve(result))
);
async function markSparse(path2) {
  if (process.platform !== "win32") return false;
  const lib = await load();
  if (!lib) return false;
  try {
    const handle2 = await call(
      lib.createFile,
      path2,
      GENERIC_WRITE,
      SHARE_ALL,
      null,
      OPEN_EXISTING,
      0,
      null
    );
    if (lib.address(handle2) === INVALID_HANDLE) return false;
    try {
      const returned = [0];
      const ok = await call(
        lib.deviceIoControl,
        handle2,
        FSCTL_SET_SPARSE,
        null,
        0,
        null,
        0,
        returned,
        null
      );
      return ok !== 0;
    } finally {
      await call(lib.closeHandle, handle2).catch(() => {
      });
    }
  } catch {
    return false;
  }
}
function getDefaultDownloadsDir() {
  return electron.app.getPath("downloads");
}
function getHomeDir() {
  return electron.app.getPath("home");
}
const MAX_NAME_ATTEMPTS = 1e4;
async function pathExists(path2) {
  try {
    await promises.lstat(path2);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}
function sanitizeFileName(fileName) {
  let safe = fileName.replace(/[\\/]/g, "_").replace(new RegExp("\\p{Cc}", "gu"), "_");
  if (process.platform === "win32") {
    safe = safe.replace(/[<>:"|?*]/g, "_").replace(/[ .]+$/, "");
    if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(safe)) safe = `_${safe}`;
  }
  return !safe || /^\.+$/.test(safe) ? "download" : safe;
}
async function ensureDirectory(directory) {
  try {
    await promises.mkdir(directory, { recursive: true });
  } catch (error) {
    if (error.code === "EPERM") {
      const stats = await promises.stat(directory).catch(() => null);
      if (stats?.isDirectory()) return;
    }
    throw error;
  }
}
async function claimName(directory, name, { suffix, extension }, claim) {
  await ensureDirectory(directory);
  name = sanitizeFileName(name);
  const ext = extension ? node_path.extname(name) : "";
  const maxBaseBytes = 255 - Buffer.byteLength(` (9999)${suffix}`) - Buffer.byteLength(ext);
  if (maxBaseBytes <= 0) throw new Error("The file extension is too long");
  const baseCharacters = Array.from(ext ? node_path.basename(name, ext) : name);
  while (Buffer.byteLength(baseCharacters.join("")) > maxBaseBytes) baseCharacters.pop();
  const base = baseCharacters.join("");
  for (let counter = 0; counter < MAX_NAME_ATTEMPTS; counter += 1) {
    const candidate = counter === 0 ? node_path.join(directory, `${base}${ext}`) : node_path.join(directory, `${base} (${counter})${ext}`);
    if (await pathExists(candidate)) continue;
    try {
      if (await claim(candidate)) return candidate;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  throw new Error(`Could not find an unused file name for "${name}" in ${directory}`);
}
async function reserveDestinationPath(directory, fileName) {
  return claimName(
    directory,
    fileName,
    { suffix: ".plexo", extension: true },
    async (candidate) => {
      const handle2 = await promises.open(`${candidate}.plexo`, "wx+");
      await handle2.close();
      if (!await pathExists(candidate)) {
        await markSparse(`${candidate}.plexo`);
        return true;
      }
      await promises.rm(`${candidate}.plexo`);
      return false;
    }
  );
}
async function claimDestinationPath(directory, name, folder) {
  return claimName(directory, name, { suffix: "", extension: !folder }, async (candidate) => {
    if (folder) await promises.mkdir(candidate);
    else await (await promises.open(candidate, "wx")).close();
    return true;
  });
}
function saveBlocks(blocks) {
  const progress = {};
  for (const block of blocks) {
    for (const [networkId, bytes] of Object.entries(block.bytesByInterface)) {
      (progress[networkId] ??= new Array(blocks.length).fill(0))[block.index] = bytes;
    }
  }
  return { progress, complete: blocks.every((block) => block.status === "completed") };
}
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
function restoreBlocks(state2, saved) {
  const { totalBytes, blockSizeBytes, totalBlocks } = state2;
  if (!isCount(totalBytes) || !isCount(blockSizeBytes) || !isCount(totalBlocks)) return void 0;
  if ((totalBytes > 0 ? Math.ceil(totalBytes / blockSizeBytes) : 1) !== totalBlocks)
    return void 0;
  const fresh = () => planBlocks(totalBytes, blockSizeBytes);
  const blocks = fresh();
  const columns = typeof saved.progress === "object" && saved.progress !== null ? Object.entries(saved.progress) : [];
  for (const [networkId, column] of columns) {
    if (!Array.isArray(column) || column.length !== blocks.length || !column.every(isCount)) {
      return fresh();
    }
    column.forEach((bytes, index) => {
      if (bytes === 0) return;
      blocks[index].bytesByInterface[networkId] = bytes;
      blocks[index].bytesDownloaded += bytes;
    });
  }
  for (const block of blocks) {
    const length = block.rangeEnd === null ? null : block.rangeEnd - block.rangeStart + 1;
    if (length !== null && block.bytesDownloaded > length) return fresh();
    if (saved.complete === true || block.bytesDownloaded === length) block.status = "completed";
  }
  return blocks;
}
function restorePieces(state2, saved) {
  const { totalBytes, pieceLength, totalPieces } = state2;
  if (!isCount(totalBytes) || !isCount(pieceLength) || !isCount(totalPieces) || pieceLength === 0) {
    return void 0;
  }
  if (Math.ceil(totalBytes / pieceLength) !== totalPieces) return void 0;
  const fresh = () => planPieces(totalBytes, pieceLength);
  const pieces = fresh();
  const columns = typeof saved.progress === "object" && saved.progress !== null ? Object.entries(saved.progress) : [];
  for (const [networkId, column] of columns) {
    if (!Array.isArray(column) || column.length !== pieces.length || !column.every(isCount)) {
      return fresh();
    }
    column.forEach((bytes, index) => {
      if (bytes === 0) return;
      pieces[index].bytesByInterface[networkId] = bytes;
      pieces[index].bytesDownloaded += bytes;
    });
  }
  for (const piece of pieces) {
    const length = piece.rangeEnd - piece.rangeStart + 1;
    if (piece.bytesDownloaded > length) return fresh();
    if (saved.complete === true || piece.bytesDownloaded === length) piece.status = "completed";
  }
  return pieces;
}
function chosenFiles(requested, count) {
  if (requested === void 0) return null;
  const chosen = new Set(requested);
  if ([...chosen].some((index) => !Number.isInteger(index) || index < 0 || index >= count)) {
    throw new Error("A file chosen for this torrent isn’t in it");
  }
  if (chosen.size === 0) throw new Error("Choose at least one file to download");
  return chosen.size === count ? null : chosen;
}
function fileSpans(files, pieceLength) {
  let offset = 0;
  return files.map((file) => {
    const span = file.length > 0 ? [Math.floor(offset / pieceLength), Math.floor((offset + file.length - 1) / pieceLength)] : null;
    offset += file.length;
    return span;
  });
}
function wantedPieces(files, pieceLength, chosen) {
  const total = files.reduce((sum, file) => sum + file.length, 0);
  const wanted = new Array(Math.ceil(total / pieceLength)).fill(false);
  fileSpans(files, pieceLength).forEach((span, index) => {
    if (!span || !chosen.has(index)) return;
    for (let piece = span[0]; piece <= span[1]; piece++) wanted[piece] = true;
  });
  return wanted;
}
function finishedFiles(files, pieceLength, completed) {
  const finished = /* @__PURE__ */ new Set();
  fileSpans(files, pieceLength).forEach((span, index) => {
    if (!span || completed.slice(span[0], span[1] + 1).every(Boolean)) finished.add(index);
  });
  return finished;
}
function decodeRfc2047Word(value) {
  const match = /^=\?([^?]+)\?([bBqQ])\?([^?]*)\?=$/.exec(value.trim());
  if (!match) return value;
  const charset = match[1];
  const encoding = match[2].toUpperCase();
  const text = match[3];
  let bytes;
  if (encoding === "B") {
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) return value;
    bytes = Buffer.from(text, "base64");
    if (bytes.length === 0 && text.replace(/=+$/, "").length > 0) return value;
    const reencoded = bytes.toString("base64").replace(/=+$/, "");
    const stripped = text.replace(/=+$/, "");
    if (reencoded !== stripped) return value;
  } else {
    if (/=(?![0-9A-Fa-f]{2})/.test(text)) return value;
    const expanded = text.replace(/_/g, " ").replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    bytes = Buffer.from([...expanded].map((c) => c.charCodeAt(0) & 255));
  }
  try {
    return new TextDecoder(charset, { fatal: true }).decode(bytes);
  } catch {
    return value;
  }
}
function isEncodedWord(part) {
  return /^=\?[^?]+\?[bBqQ]\?[^?]*\?=$/.test(part);
}
function decodeRfc2047Filename(name) {
  const trimmed = name.trim();
  if (!/=\?[^?]+\?[bBqQ]\?[^?]*\?=/.test(trimmed)) return name;
  const parts = trimmed.split(/(\s+)/);
  const out = [];
  let sawEncoded = false;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (/^\s+$/.test(part)) {
      const prev = parts[i - 1];
      const next = parts[i + 1];
      if (prev && next && isEncodedWord(prev) && isEncodedWord(next)) continue;
      out.push(part);
      continue;
    }
    if (isEncodedWord(part)) {
      const decoded = decodeRfc2047Word(part);
      if (decoded === part) return name;
      sawEncoded = true;
      out.push(decoded);
      continue;
    }
    out.push(part);
  }
  return sawEncoded ? out.join("") : name;
}
function parseContentDispositionFilename(disposition) {
  const extMatch = /\bfilename\*=([a-zA-Z0-9_-]+)'[^']*'([^;\s]+)/i.exec(disposition);
  if (extMatch?.[2]) {
    if (/^iso-8859-1$/i.test(extMatch[1])) {
      return extMatch[2].replace(
        /%([0-9a-f]{2})/gi,
        (_, hex) => String.fromCharCode(parseInt(hex, 16))
      );
    }
    try {
      return decodeURIComponent(extMatch[2]);
    } catch {
      return extMatch[2];
    }
  }
  const quotedMatch = /\bfilename="((?:[^"\\]|\\.)*)"/i.exec(disposition);
  if (quotedMatch?.[1]) {
    const unescaped = quotedMatch[1].replace(/\\(.)/g, "$1");
    let decoded;
    try {
      decoded = decodeURIComponent(unescaped);
    } catch {
      decoded = unescaped;
    }
    return decodeRfc2047Filename(decoded);
  }
  const tokenMatch = /\bfilename=([^;\s]+)/i.exec(disposition);
  if (tokenMatch?.[1]) {
    let decoded;
    try {
      decoded = decodeURIComponent(tokenMatch[1]);
    } catch {
      decoded = tokenMatch[1];
    }
    return decodeRfc2047Filename(decoded);
  }
  return null;
}
let loaded = null;
function loadWebTorrent() {
  loaded ??= import("webtorrent").then((module2) => module2.default);
  return loaded;
}
let peerIdParser = null;
function loadClientNamer() {
  peerIdParser ??= import("bittorrent-peerid").then(({ default: peerid }) => (peerId) => {
    try {
      const { client, version } = peerid(peerId);
      return client === "unknown" ? null : [client, version].filter(Boolean).join(" ");
    } catch {
      return null;
    }
  });
  return peerIdParser;
}
async function storeNamed(name, onWritten) {
  const { default: FsChunkStore } = await import("fs-chunk-store");
  return class extends FsChunkStore {
    constructor(chunkLength, options) {
      super(chunkLength, {
        ...options,
        files: options.files.map((file) => ({
          path: node_path.join(name, ...file.path.split(/[\\/]/).slice(1)),
          length: file.length,
          offset: file.offset
        }))
      });
    }
    put(index, buf, cb) {
      super.put(index, buf, (error) => {
        if (!error) for (const target of this.chunkMap[index] ?? []) onWritten(target.file.path);
        cb?.(error);
      });
    }
  };
}
async function createClient(options = {}) {
  const Client = await loadWebTorrent();
  return new Client({
    utp: false,
    webSeeds: false,
    tracker: { wrtc: false },
    natUpnp: false,
    natPmp: false,
    lsd: false,
    dht: testKnobs.torrentDht,
    ...options
  });
}
const STRIPPED_FROM_NAMES = /[<>:"/\\|?*\u0000-\u001F]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
const WINDOWS_INVALID = /[<>:"|?*\u0000-\u001F]|[. ]$/;
const MAX_NAME_BYTES = 255;
class UnsafeTorrentError extends Error {
}
function safeTorrentPaths(files, platform = process.platform) {
  if (files.length === 0) throw new UnsafeTorrentError("This torrent has no files");
  const path2 = platform === "win32" ? node_path.win32 : node_path.posix;
  const base = path2.resolve(path2.sep, "staging");
  const checked2 = files.map((file) => {
    const name = path2.basename(file.path).replace(STRIPPED_FROM_NAMES, "");
    const target = path2.join(path2.resolve(path2.join(base, path2.dirname(file.path))), name);
    const relative = path2.relative(base, target);
    const climbsOut = relative === ".." || relative.startsWith(`..${path2.sep}`);
    if (!name || !relative || climbsOut || path2.isAbsolute(relative)) {
      throw new UnsafeTorrentError(`This torrent has a file Vynqora can't save safely: ${file.path}`);
    }
    for (const segment of relative.split(path2.sep)) {
      if (Buffer.byteLength(segment) > MAX_NAME_BYTES) {
        throw new UnsafeTorrentError(`A name in this torrent is too long to save: ${segment}`);
      }
      if (platform === "win32" && (WINDOWS_RESERVED.test(segment) || WINDOWS_INVALID.test(segment))) {
        throw new UnsafeTorrentError(`Windows can't save a file named ${segment}`);
      }
    }
    return { path: relative, length: file.length };
  });
  const taken = new Set(checked2.map((file) => file.path.toLowerCase()));
  if (taken.size !== checked2.length) {
    throw new UnsafeTorrentError("Two files in this torrent would be saved as the same file");
  }
  for (const file of checked2) {
    const segments = file.path.toLowerCase().split(path2.sep);
    for (let end2 = 1; end2 < segments.length; end2++) {
      if (taken.has(segments.slice(0, end2).join(path2.sep))) {
        throw new UnsafeTorrentError("A file in this torrent has the same name as a folder in it");
      }
    }
  }
  return checked2;
}
const MAX_TORRENT_FILE_BYTES = 10 * 1024 * 1024;
const TOO_LARGE = "Vynqora supports .torrent files up to 10 MB.";
const V2_ONLY = "This torrent uses BitTorrent v2 only, which Vynqora doesn’t support yet";
const NO_PEERS = "No peers responded to this magnet link. Try again later or open a .torrent file.";
const recent = /* @__PURE__ */ new Map();
const RECENT_LIMIT = 8;
function probedTorrentFile(infoHash) {
  return recent.get(infoHash);
}
function remember(infoHash, torrentFile) {
  recent.delete(infoHash);
  recent.set(infoHash, torrentFile);
  if (recent.size > RECENT_LIMIT) recent.delete(recent.keys().next().value);
}
async function describeTorrent(torrentFile, link) {
  const { default: parseTorrent } = await import("parse-torrent");
  const parsed = await parseTorrent(torrentFile).catch((error) => {
    if (error instanceof Error && error.message.endsWith("info.pieces")) throw new Error(V2_ONLY);
    throw new Error("This isn’t a torrent Vynqora can read");
  });
  const files = safeTorrentPaths(parsed.files ?? []);
  remember(parsed.infoHash, torrentFile);
  return {
    kind: "torrent",
    requestedUrl: link,
    finalUrl: link,
    supportsRanges: true,
    totalBytes: parsed.length ?? 0,
    suggestedFileName: parsed.name ?? parsed.infoHash,
    contentType: "application/x-bittorrent",
    etag: null,
    lastModified: null,
    torrent: { infoHash: parsed.infoHash, pieceLength: parsed.pieceLength ?? 0, files }
  };
}
async function readTorrentFile(path2) {
  const handle2 = await promises.open(path2, "r");
  try {
    if ((await handle2.stat()).size > MAX_TORRENT_FILE_BYTES) throw new Error(TOO_LARGE);
    return await handle2.readFile();
  } finally {
    await handle2.close();
  }
}
async function downloadTorrentFile(url, timeoutMs, headers) {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok || !response.body) {
    throw new Error(`Server responded with status ${response.status}`);
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > MAX_TORRENT_FILE_BYTES) throw new Error(TOO_LARGE);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
let probeClient = null;
let current = null;
async function fetchMagnetMetadata(magnet) {
  const { default: parseTorrent } = await import("parse-torrent");
  const { infoHash } = await parseTorrent(magnet).catch(() => {
    throw new Error("This magnet link isn’t valid");
  });
  if (current?.infoHash === infoHash) return current.metadata;
  current?.cancel();
  probeClient ??= createClient();
  const client = await probeClient;
  const lookup = { infoHash };
  current = lookup;
  lookup.metadata = new Promise((resolve, reject) => {
    const torrent = client.add(magnet, { path: node_path.join(node_os.tmpdir(), "plexo-magnet"), deselect: true });
    let done = false;
    const finish = (error, torrentFile) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (current === lookup) current = null;
      torrent.destroy({ destroyStore: true });
      if (error) reject(error);
      else resolve(torrentFile);
    };
    const timer = setTimeout(() => finish(new Error(NO_PEERS)), testKnobs.magnetTimeoutMs);
    torrent.once("metadata", () => finish(null, torrent.torrentFile));
    torrent.once("error", (error) => finish(error));
    lookup.cancel = () => finish(new Error("Replaced by a newer link"));
  });
  return lookup.metadata;
}
const MAX_REDIRECTS = 5;
const PROBE_TIMEOUT_MS = testKnobs.stallTimeoutMs;
const NO_RESPONSE = "The server did not respond — check the link and try again";
function headerValue(headers, name) {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}
function requestFirstBytes(url, deadline, browser) {
  return new Promise((resolve, reject) => {
    const requester = url.protocol === "https:" ? node_https.request : node_http.request;
    const req = requester(
      {
        method: "GET",
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port || void 0,
        path: `${url.pathname}${url.search}`,
        headers: { ...requestHeaders(url, browser), Range: "bytes=0-1023" }
      },
      (res) => {
        clearTimeout(timer);
        res.destroy();
        resolve({ statusCode: res.statusCode ?? 0, headers: res.headers });
      }
    );
    const timer = setTimeout(
      () => req.destroy(new Error(NO_RESPONSE)),
      Math.max(0, deadline - Date.now())
    );
    req.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    req.end();
  });
}
function fileNameFromHeaders(headers, url) {
  const disposition = headerValue(headers, "content-disposition");
  if (disposition) {
    const parsed = parseContentDispositionFilename(disposition);
    if (parsed) return parsed;
  }
  let pathname = url.pathname;
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
  }
  const base = pathname.split("/").filter(Boolean).pop();
  return base && base.length > 0 ? base : "download";
}
async function requestFollowingRedirects(rawUrl, browser) {
  let current2 = new node_url.URL(rawUrl);
  let response = null;
  const deadline = Date.now() + PROBE_TIMEOUT_MS;
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    response = await requestFirstBytes(current2, deadline, browser);
    if (response.statusCode >= 300 && response.statusCode < 400) {
      const location = headerValue(response.headers, "location");
      if (!location) break;
      current2 = new node_url.URL(location, current2);
      continue;
    }
    break;
  }
  return { current: current2, response };
}
function isTorrentLink(headers, url) {
  const contentType = headerValue(headers, "content-type") ?? "";
  return /^application\/x-bittorrent\b/i.test(contentType) || /\.torrent$/i.test(url.pathname);
}
async function probeUrl(rawUrl, browser) {
  if (/^magnet:/i.test(rawUrl)) return describeTorrent(await fetchMagnetMetadata(rawUrl), rawUrl);
  if (node_path.isAbsolute(rawUrl) && /\.torrent$/i.test(rawUrl)) {
    return describeTorrent(await readTorrentFile(rawUrl), rawUrl);
  }
  const { current: current2, response } = await requestFollowingRedirects(rawUrl, browser);
  if (response?.statusCode === 416 && /^\s*bytes\s+\*\/0\s*$/i.test(headerValue(response.headers, "content-range") ?? "")) {
    return {
      kind: "http",
      requestedUrl: rawUrl,
      finalUrl: current2.toString(),
      supportsRanges: false,
      totalBytes: 0,
      suggestedFileName: fileNameFromHeaders(response.headers, current2),
      contentType: headerValue(response.headers, "content-type") ?? null,
      etag: headerValue(response.headers, "etag") ?? null,
      lastModified: headerValue(response.headers, "last-modified") ?? null
    };
  }
  if (!response || response.statusCode === 0 || response.statusCode >= 400) {
    throw new Error(`Server responded with status ${response?.statusCode || "unknown"}`);
  }
  if (isTorrentLink(response.headers, current2)) {
    const finalUrl = current2.toString();
    const torrentFile = await downloadTorrentFile(
      finalUrl,
      PROBE_TIMEOUT_MS,
      requestHeaders(current2, browser)
    );
    return describeTorrent(torrentFile, finalUrl);
  }
  const contentRange = headerValue(response.headers, "content-range");
  const supportsRanges = response.statusCode === 206;
  let totalBytes = null;
  if (contentRange) {
    const match = /\/(\d+)$/.exec(contentRange);
    if (match) totalBytes = Number(match[1]);
  }
  if (totalBytes === null && response.statusCode === 200) {
    const contentLength = headerValue(response.headers, "content-length");
    if (contentLength) totalBytes = Number(contentLength);
  }
  return {
    kind: "http",
    requestedUrl: rawUrl,
    finalUrl: current2.toString(),
    supportsRanges,
    totalBytes,
    suggestedFileName: fileNameFromHeaders(response.headers, current2),
    contentType: headerValue(response.headers, "content-type") ?? null,
    etag: headerValue(response.headers, "etag") ?? null,
    lastModified: headerValue(response.headers, "last-modified") ?? null
  };
}
class TorrentDestination extends DownloadFile {
  /** `path` as claimed (see create). `unwanted`: the torrent's files not chosen for download, as
   * the torrent names them, its own folder first; changed when the choice is. */
  constructor(path2, totalBytes, unwanted = [], owned = []) {
    super(path2);
    this.totalBytes = totalBytes;
    this.unwanted = unwanted;
    this.owned = owned;
  }
  totalBytes;
  unwanted;
  owned;
  /** Claims `name` in `directory`, or the first free `name (N)`, for a torrent's folder or file. */
  static async create(directory, name, folder, totalBytes, unwanted = [], owned = []) {
    const path2 = await claimDestinationPath(directory, name, folder);
    return new TorrentDestination(path2, totalBytes, unwanted, owned);
  }
  /** Already in place: it drops the files not chosen, and stays where it is. */
  async publish(_destinationPath, _expectedBytes, beforeAttempt) {
    await this.removeUnwanted();
    await this.sync();
    await beforeAttempt(this.path);
    return this.path;
  }
  /** It is what was published: nothing is left over. */
  discardLeftover() {
    return Promise.resolve();
  }
  /** The files not chosen — the pieces at a chosen file's edges wrote part of them — and any
   * folder that leaves empty. Only what was chosen stays. */
  async removeUnwanted() {
    if (this.unwanted.length === 0) return;
    const inPlace = (path2) => node_path.join(this.path, ...path2.split(node_path.sep).slice(1));
    await Promise.all(this.unwanted.map((path2) => promises.rm(inPlace(path2), { force: true })));
    const folders = (await promises.readdir(this.path, { recursive: true, withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => node_path.join(entry.parentPath, entry.name)).sort((a, b) => b.length - a.length);
    for (const folder of folders) await promises.rmdir(folder).catch(() => {
    });
  }
  /** Its files are sparse: once it's there, every byte of the torrent has its place. Throws, like
   * DownloadFile's, when it's gone. */
  async size() {
    await promises.stat(this.path);
    return this.totalBytes;
  }
  /** The files written to since the last sync (the store adds them): only they need one. A
   * torrent of thousands of files has a few in progress at a time. */
  written = /* @__PURE__ */ new Set();
  async sync() {
    if (!(await promises.stat(this.path)).isDirectory()) return super.sync();
    const paths = [...this.written];
    this.written.clear();
    try {
      for (const path2 of paths) {
        const handle2 = await promises.open(path2, "r+").catch((error) => {
          if (error.code === "ENOENT") return null;
          throw error;
        });
        if (!handle2) continue;
        try {
          await handle2.sync();
        } finally {
          await handle2.close();
        }
      }
    } catch (error) {
      for (const path2 of paths) this.written.add(path2);
      throw error;
    }
  }
  /** Remove owned partial files and empty folders, preserving unrelated files. */
  async discard() {
    const info = await promises.stat(this.path).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info) return;
    if (!info.isDirectory()) {
      await promises.rm(this.path, { force: true });
      return;
    }
    if (!this.owned.length)
      throw new Error("Vynqora can’t identify this torrent’s files for removal.");
    const files = this.owned.map((path2) => path2.split(/[\\/]/).slice(1).join(node_path.sep));
    const { targets, folders } = await ownedTorrentFiles(this.path, files);
    for (const target of targets) await promises.rm(target, { force: true });
    for (const folder of folders) await promises.rmdir(folder).catch(() => {
    });
  }
}
function pickNetwork(networks) {
  let best = null;
  for (const network of networks) if (!best || network.peers < best.peers) best = network;
  return best?.id ?? null;
}
function creditPiece(received, length, fallback) {
  const entries = Object.entries(received).filter(([, bytes]) => bytes > 0);
  const total = entries.reduce((sum, [, bytes]) => sum + bytes, 0);
  if (total === 0) return { [fallback]: length };
  const shares = {};
  let given = 0;
  let largest = entries[0][0];
  for (const [id, bytes] of entries) {
    shares[id] = Math.floor(length * bytes / total);
    given += shares[id];
    if (bytes > received[largest]) largest = id;
  }
  shares[largest] += length - given;
  return shares;
}
function bitfieldOf(done) {
  const bits = new Uint8Array(Math.ceil(done.length / 8));
  done.forEach((isDone2, index) => {
    if (isDone2) bits[index >> 3] |= 128 >> (index & 7);
  });
  return bits;
}
const PEERS_PER_NETWORK = 30;
const UNREACHABLE_AFTER_ATTEMPTS = 5;
const UNREACHABLE_AFTER_MS = 6e4;
const message = (error) => error instanceof Error ? error.message : String(error);
const addressOf = (host2, port) => node_net.isIP(host2) === 6 ? `[${host2}]:${port}` : `${host2}:${port}`;
class TorrentTransfer {
  constructor(runtime, host2, torrentFile, destination) {
    this.runtime = runtime;
    this.host = host2;
    this.torrentFile = torrentFile;
    this.destination = destination;
  }
  runtime;
  host;
  torrentFile;
  destination;
  client = null;
  /** Destroys this run's client; safe to repeat. */
  closeClient = null;
  /** Settles once this run's client is gone. Null between runs. */
  ended = null;
  peers = /* @__PURE__ */ new Map();
  nextPeerId = 0;
  /** webtorrent's file store, writing under the download's name; loaded with the first run. */
  store = null;
  /** The run's torrent, once ready for its files to be chosen. */
  torrent = null;
  /** Names a peer's client from its peer id; loaded with the first run. */
  nameClient = null;
  /** The network each peer is on, by webtorrent's address for it: dialled through, or dialled in
   * on. */
  chosen = /* @__PURE__ */ new Map();
  /** Dials in flight, by network. */
  dialling = /* @__PURE__ */ new Map();
  /** By network: dials since a peer last answered, and when one last did. */
  reach = /* @__PURE__ */ new Map();
  /** Bytes of each piece not verified yet, by network. */
  unverified = /* @__PURE__ */ new Map();
  reconcile() {
    const usable = this.usable();
    if (!this.ended) this.ended = this.run();
    if (this.client) this.client.maxConns = PEERS_PER_NETWORK * usable.length;
    for (const [wire, peer] of this.peers) {
      if (!usable.some((network) => network.id === peer.state.interfaceId)) wire.destroy();
    }
  }
  tick(now) {
    const withPeers = new Set([...this.peers.values()].map((peer) => peer.state.interfaceId));
    for (const network of this.usable()) {
      const reach = this.reachOf(network.id, now);
      if (network.status === "on" && reach.dials >= UNREACHABLE_AFTER_ATTEMPTS && now - reach.answeredAt >= UNREACHABLE_AFTER_MS && !withPeers.has(network.id) && withPeers.size > 0) {
        network.status = "unreachable";
        this.host.scheduleUpdate();
      }
    }
    for (const peer of this.peers.values()) {
      const status = peer.state.speedBytesPerSec > 0 ? "receiving" : "connected";
      if (peer.state.status !== status) {
        peer.state.status = status;
        this.host.scheduleUpdate();
      }
    }
    this.host.reconcile();
  }
  running() {
    return this.ended ? [this.ended] : [];
  }
  abort() {
    this.closeClient?.();
  }
  reset() {
    this.chosen.clear();
    this.dialling.clear();
    this.reach.clear();
    this.unverified.clear();
    for (const piece of this.runtime.pieces) {
      piece.provisionalBytes = 0;
      if (piece.status === "downloading") piece.status = "pending";
    }
  }
  wake(_pick, reconnect) {
    for (const [wire, peer] of this.peers) if (reconnect(peer.state.interfaceId)) wire.destroy();
  }
  systemResumed(now) {
    for (const reach of this.reach.values()) reach.answeredAt = now;
  }
  /** One run: a client added to the torrent, until the run stops (pause, cancel, error, done).
   * Settles once the client is destroyed and its files closed. */
  async run() {
    const stop = this.runtime.stop.signal;
    try {
      this.nameClient ??= await loadClientNamer();
      this.store ??= await storeNamed(
        node_path.basename(this.destination),
        (path2) => this.runtime.file.written.add(path2)
      );
      const client = await createClient({
        connect: (options) => this.connect(options),
        maxConns: PEERS_PER_NETWORK * Math.max(1, this.usable().length)
      });
      await new Promise((resolve) => {
        let closing = false;
        const close = () => {
          if (closing) return;
          closing = true;
          this.client = null;
          this.closeClient = null;
          if (client.destroyed) resolve();
          else client.destroy(() => resolve());
        };
        if (stop.aborted) return close();
        this.client = client;
        this.closeClient = close;
        stop.addEventListener("abort", close, { once: true });
        client.on("error", (error) => {
          this.host.failDownload(message(error));
          close();
        });
        client._connPool?.tcpServer.on("connection", (socket) => this.onIncoming(socket));
        this.add(client);
      });
    } catch (error) {
      this.host.failDownload(message(error));
    } finally {
      for (const peer of this.peers.values()) this.removePeer(peer);
      this.peers.clear();
      this.torrent = null;
      this.ended = null;
    }
  }
  /** The choice of files changed (requestPayload.selectedFiles): the engine fetches for the new
   * one now. Not running, the next run starts with it. */
  filesChosen() {
    if (this.torrent) this.selectFiles(this.torrent);
  }
  /** Asks the engine for the chosen files' pieces only, all of them with no choice made. What it
   * fetched before stays: a deselected piece just isn't asked for. */
  selectFiles(torrent) {
    const chosen = this.runtime.requestPayload.selectedFiles;
    if (torrent.pieces.length > 0) torrent.deselect(0, torrent.pieces.length - 1);
    torrent.files.forEach((file, index) => {
      if (!chosen || chosen.includes(index)) file.select();
    });
  }
  /** A peer took `bytes` of a piece from this download, over `network`. */
  onUpload(network, peer, bytes) {
    const { state: state2 } = this.runtime;
    network.bytesUploaded += bytes;
    state2.bytesUploaded += bytes;
    peer.state.bytesUploaded += bytes;
    this.runtime.uploadMeters.add(peer.state.id, network.id, bytes);
    this.host.scheduleUpdate();
  }
  add(client) {
    const torrent = client.add(this.torrentFile, {
      path: node_path.dirname(this.destination),
      store: this.store,
      // Trusted as done, bar a hash check of a piece or two per file (more if one fails).
      bitfield: bitfieldOf(this.runtime.pieces.map((block) => block.status === "completed")),
      // Nothing until webtorrent is ready to be told which files (below), as on a change.
      deselect: true
    });
    torrent.on("wire", (wire, address) => this.onWire(wire, address));
    torrent.on("verified", (index) => this.onVerified(index));
    torrent.once("ready", () => {
      this.torrent = torrent;
      this.selectFiles(torrent);
      this.followEngine(torrent);
    });
    torrent.on("error", (error) => this.host.failDownload(message(error)));
  }
  /** The networks peers may use now. One that can't reach the swarm stays, for its one dial. */
  usable() {
    return this.runtime.state.networks.filter(
      (network) => network.status === "on" || network.status === "unreachable"
    );
  }
  reachOf(networkId, now = Date.now()) {
    let reach = this.reach.get(networkId);
    if (!reach) this.reach.set(networkId, reach = { dials: 0, answeredAt: now });
    return reach;
  }
  /** webtorrent's `connect` hook: every outgoing peer comes through here. */
  connect({ host: address, port }) {
    const family = node_net.isIP(address);
    const peersOn = (id) => (this.dialling.get(id) ?? 0) + [...this.peers.values()].filter((peer) => peer.state.interfaceId === id).length;
    const routes = /* @__PURE__ */ new Map();
    for (const network of this.usable()) {
      const iface = this.host.networks.find(network.id);
      const route = family ? iface && routesFor(iface, [{ address, family }])[0] : void 0;
      if (!route) continue;
      if (network.status === "unreachable" && peersOn(network.id) > 0) continue;
      routes.set(network.id, route);
    }
    const networkId = pickNetwork([...routes.keys()].map((id) => ({ id, peers: peersOn(id) })));
    if (!networkId) {
      const socket2 = new node_net.Socket();
      process.nextTick(() => socket2.destroy(new Error("No network in use can reach this peer")));
      return socket2;
    }
    this.chosen.set(addressOf(address, port), networkId);
    this.dialling.set(networkId, (this.dialling.get(networkId) ?? 0) + 1);
    this.reachOf(networkId).dials += 1;
    const socket = connectRoute(routes.get(networkId), port);
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      this.dialling.set(networkId, (this.dialling.get(networkId) ?? 1) - 1);
    };
    socket.once("connect", settle);
    socket.once("close", settle);
    this.limit(socket, networkId);
    return socket;
  }
  /** Puts what a peer sends through the speed and data limits (see Limits). push() is where
   * the socket's bytes come in, whoever is reading them: a 'data' listener here would set it
   * flowing before webtorrent is ready to read. */
  limit(socket, networkId) {
    const push = socket.push.bind(socket);
    socket.push = (chunk, encoding) => {
      const wait = chunk ? this.host.limits.take(networkId, chunk.length) : 0;
      if (wait > 0) {
        socket.pause();
        setTimeout(() => socket.resume(), wait);
      }
      return push(chunk, encoding);
    };
  }
  /** A peer dialling in: it's on the network whose address it reached. One that reached no
   * network in use isn't put on any, and onWire drops it. */
  onIncoming(socket) {
    const local = socket.localAddress?.replace(/^::ffff:/, "");
    const network = this.usable().find(
      (entry) => this.host.networks.find(entry.id)?.addresses.some((address) => address.address === local)
    );
    if (!network) return;
    this.chosen.set(`${socket.remoteAddress}:${socket.remotePort}`, network.id);
    this.limit(socket, network.id);
  }
  onWire(wire, address) {
    const networkId = this.chosen.get(address);
    const network = this.runtime.state.networks.find((entry) => entry.id === networkId);
    if (!network) {
      wire.destroy();
      return;
    }
    const reach = this.reachOf(network.id);
    reach.dials = 0;
    reach.answeredAt = Date.now();
    if (network.status === "unreachable") network.status = "on";
    const peerState = {
      id: this.nextPeerId++,
      interfaceId: network.id,
      status: "connected",
      bytesDownloaded: 0,
      speedBytesPerSec: 0,
      bytesUploaded: 0,
      uploadSpeedBytesPerSec: 0,
      client: wire.peerId ? this.nameClient?.(wire.peerId) ?? null : null
    };
    const peer = { state: peerState };
    this.peers.set(wire, peer);
    const { state: state2 } = this.runtime;
    state2.peers.push(peerState);
    state2.peakPeers = Math.max(state2.peakPeers, state2.peers.length);
    wire.on("piece", (index, _offset, buffer) => {
      peerState.bytesDownloaded += buffer.length;
      peerState.status = "receiving";
      const pending = this.unverified.get(index) ?? {};
      pending[network.id] = (pending[network.id] ?? 0) + buffer.length;
      this.unverified.set(index, pending);
      const piece = this.runtime.pieces[index];
      if (piece) {
        if (piece.status === "pending") {
          piece.status = "downloading";
          piece.interfaceId = network.id;
        }
        const provisional = Object.values(pending).reduce((sum, bytes) => sum + bytes, 0);
        const length = piece.rangeEnd === null ? 0 : piece.rangeEnd - piece.rangeStart + 1;
        piece.provisionalBytes = Math.min(length, provisional);
      }
      this.runtime.meters.add(peerState.id, network.id, buffer.length);
      this.host.scheduleUpdate();
    });
    wire.on("upload", (bytes) => this.onUpload(network, peer, bytes));
    wire.once("close", () => {
      if (this.peers.delete(wire)) this.removePeer(peer);
    });
    this.host.scheduleUpdate();
  }
  removePeer(peer) {
    const { peers } = this.runtime.state;
    const index = peers.indexOf(peer.state);
    if (index >= 0) peers.splice(index, 1);
    this.runtime.meters.connections.delete(peer.state.id);
    this.runtime.uploadMeters.connections.delete(peer.state.id);
    this.host.scheduleUpdate();
  }
  /** A piece verified and written: it counts now, credited to the networks that delivered it. */
  onVerified(index) {
    const piece = this.runtime.pieces[index];
    const received = this.unverified.get(index) ?? {};
    this.unverified.delete(index);
    if (!piece || piece.status === "completed" || piece.status === "skipped") return;
    if (piece.rangeEnd === null) return;
    const { state: state2 } = this.runtime;
    const length = piece.rangeEnd - piece.rangeStart + 1;
    const fallback = piece.interfaceId ?? this.usable()[0]?.id ?? state2.networks[0].id;
    const shares = creditPiece(received, length, fallback);
    state2.bytesDownloaded += length - piece.bytesDownloaded;
    for (const [id, bytes] of Object.entries(piece.bytesByInterface)) {
      const network = state2.networks.find((entry) => entry.id === id);
      if (network) network.bytesDownloaded -= bytes;
    }
    for (const [id, bytes] of Object.entries(shares)) {
      const network = state2.networks.find((entry) => entry.id === id);
      if (network) network.bytesDownloaded += bytes;
    }
    piece.bytesByInterface = shares;
    piece.bytesDownloaded = length;
    piece.provisionalBytes = 0;
    piece.interfaceId = Object.entries(shares).sort((a, b) => b[1] - a[1])[0][0];
    piece.status = "completed";
    this.host.scheduleUpdate();
  }
  /**
   * Once webtorrent has checked what is on disk: a piece it found wanting, though this download
   * had it as done, is fetched again — and isn't done here either, or the download would be
   * published without it.
   */
  followEngine(torrent) {
    let changed = false;
    for (const piece of this.runtime.pieces) {
      if (piece.status === "completed" && !torrent.bitfield.get(piece.index)) {
        piece.status = "pending";
        piece.bytesDownloaded = 0;
        piece.provisionalBytes = 0;
        piece.bytesByInterface = {};
        changed = true;
      }
    }
    if (changed) {
      recomputeAggregates(this.runtime.state, this.runtime.pieces);
      this.host.scheduleUpdate();
    }
  }
}
function sealBrowser(browser) {
  if (!electron.safeStorage.isEncryptionAvailable()) return void 0;
  if (process.platform === "linux" && electron.safeStorage.getSelectedStorageBackend() === "basic_text") {
    return void 0;
  }
  try {
    return electron.safeStorage.encryptString(JSON.stringify(browser)).toString("base64");
  } catch {
    return void 0;
  }
}
function unsealBrowser(sealed) {
  try {
    return browserContextFrom(JSON.parse(electron.safeStorage.decryptString(Buffer.from(sealed, "base64")))) ?? void 0;
  } catch {
    return void 0;
  }
}
function savedRequest(runtime) {
  if (runtime.kind !== "http" || !runtime.requestPayload.browser) {
    return { requestPayload: runtime.requestPayload };
  }
  const { browser, ...requestPayload } = runtime.requestPayload;
  return {
    requestPayload,
    browser: runtime.state.status === "completed" ? void 0 : sealBrowser(browser)
  };
}
const UI_UPDATE_MS = 200;
const TICK_MS = 500;
const CHECKPOINT_INTERVAL_MS = 15e3;
const PEAK_SECONDS = 5;
function sampleSpeeds(state2) {
  const history = state2.speedHistory ??= {};
  const length = Object.values(history)[0]?.length ?? 0;
  for (const network of state2.networks) {
    history[network.id] ??= new Array(length).fill(0);
  }
  for (const [id, series] of Object.entries(history)) {
    series.push(state2.networks.find((network) => network.id === id)?.speedBytesPerSec ?? 0);
    if (series.length > SPEED_HISTORY_SECONDS) series.shift();
  }
}
function samplePeak(runtime, now) {
  const { state: state2 } = runtime;
  const readings = runtime.peakReadings;
  readings.push({ time: now, bytes: state2.bytesDownloaded });
  while (readings.length > 1 && readings[1].time <= now - PEAK_SECONDS * 1e3) readings.shift();
  const first = readings[0];
  if (now - first.time < PEAK_SECONDS * 1e3) return;
  const held = (state2.bytesDownloaded - first.bytes) / ((now - first.time) / 1e3);
  const downloading = (now - state2.startedAt - (state2.totalPausedMs ?? 0)) / 1e3;
  const average = downloading >= PEAK_SECONDS ? state2.bytesDownloaded / downloading : 0;
  state2.peakSpeedBytesPerSec = Math.max(state2.peakSpeedBytesPerSec ?? 0, held, average);
}
function newHttpNetwork(iface, enabled) {
  return {
    transfer: "http",
    id: iface.id,
    label: iface.displayName,
    kind: iface.kind,
    enabled,
    status: enabled ? "on" : "off",
    bytesDownloaded: 0,
    speedBytesPerSec: 0,
    retries: 0
  };
}
function newTorrentNetwork(iface, enabled) {
  return {
    ...newHttpNetwork(iface, enabled),
    transfer: "torrent",
    bytesUploaded: 0,
    uploadSpeedBytesPerSec: 0
  };
}
const isDone = (unit) => unit.status === "completed" || unit.status === "skipped";
const unitsOf = (runtime) => runtime.kind === "http" ? runtime.blocks : runtime.pieces;
function choiceOf(chosen, total) {
  const selected = chosen ? [...chosen].sort((a, b) => a - b) : void 0;
  return { chosen: selected?.length ?? total, total, selected };
}
function choosePieces(pieces, torrent, chosen) {
  const wanted = chosen && wantedPieces(torrent.files, torrent.pieceLength, chosen);
  let skipped = 0;
  for (const piece of pieces) {
    if (piece.status === "completed" || piece.rangeEnd === null) continue;
    if (!wanted || wanted[piece.index]) {
      if (piece.status === "skipped") piece.status = "pending";
      continue;
    }
    piece.status = "skipped";
    piece.provisionalBytes = 0;
    skipped += piece.rangeEnd - piece.rangeStart + 1;
  }
  return skipped;
}
function unchosenPaths(torrent, chosen) {
  return chosen ? torrent.files.filter((_, index) => !chosen.has(index)).map((file) => file.path) : [];
}
const isNotFound = (error) => error?.code === "ENOENT";
function isCurrentManifest(value, id) {
  const manifest = value;
  return manifest?.version === 7 && manifest.state?.id === id;
}
async function partialLeftovers(persisted) {
  const manifest = persisted;
  const leftovers = [];
  const partial = manifest?.partialPath;
  if (typeof partial === "string" && node_path.isAbsolute(partial)) {
    if (partial.endsWith(".plexo")) leftovers.push(partial);
    else if (node_path.dirname(partial).endsWith(".plexo")) leftovers.push(node_path.dirname(partial));
  }
  const placeholder = manifest?.state?.destinationPath;
  if (manifest?.version === 2 && manifest.state?.status !== "completed" && typeof placeholder === "string" && node_path.isAbsolute(placeholder)) {
    const found = await promises.lstat(placeholder).catch(() => null);
    if (found?.isFile() && found.size === 0) leftovers.push(placeholder);
  }
  return leftovers;
}
function formatGigabytes(bytes) {
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}
async function ensureDiskSpace(destinationDir, requiredBytes) {
  if (requiredBytes <= 0) return;
  const stats = await promises.statfs(destinationDir);
  const availableBytes = stats.bavail * stats.bsize;
  if (availableBytes < requiredBytes) {
    throw new Error(
      `Not enough disk space: this download needs ${formatGigabytes(requiredBytes)} but only ${formatGigabytes(availableBytes)} is free`
    );
  }
}
class DownloadManager {
  constructor(getWindow2, networks) {
    this.getWindow = getWindow2;
    this.networks = networks;
    this.initialization = Promise.all([this.restorePersistedDownloads(), this.limits.loaded]).then(
      async () => {
        await this.configureSettings(await loadSettings());
      }
    );
  }
  getWindow;
  networks;
  runtimes = /* @__PURE__ */ new Map();
  /** Downloads whose new link is being checked: two at once could both pass and both resume. */
  relinking = /* @__PURE__ */ new Set();
  initialization;
  suspending = false;
  scheduleLoaded = false;
  downloadSchedule;
  scheduleTimer;
  /** Each network's addresses as last seen, by id: what tells a network that has changed. */
  seenAddresses = /* @__PURE__ */ new Map();
  /** The powerSaveBlocker keeping the computer awake while a download runs (see keepAwake). */
  awakeBlocker = null;
  /** How many downloads may run at once; the rest wait, queued (see pump). */
  downloadsAtOnce = DOWNLOADS_AT_ONCE.default;
  /** Speed and data limits, for every download together. */
  limits = new Limits(() => this.limitsChanged());
  /** Takes up what the user set: how many run at once, and the limits. One running past a
   * lowered count is left to finish; a raised one starts the next ones in the queue. */
  async applySettings(settings) {
    await this.initialization;
    await this.configureSettings(settings);
  }
  async configureSettings(settings) {
    this.downloadSchedule = settings.downloadSchedule;
    this.scheduleLoaded = true;
    const enrollmentChanged = [];
    const scheduled = this.downloadSchedule?.enabled || void 0;
    for (const runtime of this.runtimes.values()) {
      if ((runtime.state.status === "queued" || runtime.state.status === "downloading") && runtime.state.scheduled !== scheduled) {
        runtime.state.scheduled = scheduled;
        enrollmentChanged.push(runtime);
        this.pushUpdate(runtime);
      }
    }
    this.downloadsAtOnce = settings.downloadsAtOnce ?? DOWNLOADS_AT_ONCE.default;
    this.limits.configure(settings);
    await this.refreshSchedule();
    this.limitsChanged();
    await Promise.all(enrollmentChanged.map((runtime) => this.persistNow(runtime)));
    this.armScheduleTimer();
  }
  /** A network ran out of data, or a limit changed: each download's networks are looked at
   * again, so one at its limit stops being used, and one no longer at it is used again. */
  async resetNetworkUsage(id) {
    await this.limits.resetUsage(id);
    this.limitsChanged();
  }
  limitsChanged() {
    for (const runtime of this.runtimes.values()) {
      const { status } = runtime.state;
      if (status !== "downloading" && status !== "paused" && status !== "queued") continue;
      this.reconcile(runtime);
      this.scheduleUpdate(runtime);
    }
  }
  armScheduleTimer() {
    clearTimeout(this.scheduleTimer);
    if (this.suspending || !this.downloadSchedule?.enabled) return;
    const now = Date.now();
    const window = scheduleWindow(this.downloadSchedule, now);
    const boundary = window.allowed ? window.endsAt : window.nextStart;
    this.scheduleTimer = setTimeout(
      () => {
        void this.refreshSchedule().catch((error) => console.error("[vynqora] schedule", error)).finally(() => this.armScheduleTimer());
      },
      boundary ? Math.max(1, Math.min(1e3, boundary - now)) : 1e3
    );
    this.scheduleTimer.unref();
  }
  scheduleAllowsDownloads() {
    return this.scheduleLoaded && scheduleWindow(this.downloadSchedule).allowed;
  }
  /** Close transfers before the queue can start anything else. The queued intent is persisted,
   * so a scheduled download can continue next night after a relaunch. */
  async refreshSchedule() {
    if (this.suspending) return;
    if (!this.scheduleAllowsDownloads()) {
      await Promise.all(
        [...this.runtimes.values()].map(
          (runtime) => runtime.state.status === "downloading" || runtime.scheduleStopping ? this.pause(runtime.state.id, true) : void 0
        )
      );
    } else {
      this.pump();
    }
  }
  /** Running downloads on Auto with `networkId` on: how many share its streams (see
   * concurrency.ts). One that can't split runs a single stream, and a picked count is kept, so
   * neither takes a share. */
  httpDownloadsOn(networkId) {
    let count = 0;
    for (const runtime of this.runtimes.values()) {
      if (runtime.kind === "http" && runtime.state.status === "downloading" && splittable(runtime.requestPayload) && pickedStreams(runtime.requestPayload) === void 0 && runtime.state.networks.some(
        (network) => network.id === networkId && network.status === "on"
      ))
        count++;
    }
    return count;
  }
  runningCount() {
    let running = 0;
    for (const runtime of this.runtimes.values()) {
      if (runtime.state.status === "downloading") running++;
    }
    return running;
  }
  /** Starts queued downloads, first queued first, while fewer than downloadsAtOnce run. Called
   * whenever one might have room: a run ended, a queued one went, the count went up. */
  pump() {
    if (this.suspending || !this.scheduleAllowsDownloads()) return;
    const queued = [...this.runtimes.values()].filter((runtime) => runtime.state.status === "queued" && !runtime.scheduleStopping).sort((a, b) => (a.state.queuedAt ?? 0) - (b.state.queuedAt ?? 0));
    for (const runtime of queued) {
      if (this.runningCount() >= this.downloadsAtOnce) return;
      this.begin(runtime);
    }
  }
  /** Puts a download in the queue: at its end, or at its front when the user asked for it. */
  enqueue(runtime, front) {
    const places = [...this.runtimes.values()].filter((other) => other !== runtime && other.state.status === "queued").map((other) => other.state.queuedAt ?? 0);
    runtime.state.status = "queued";
    runtime.state.scheduled = this.downloadSchedule?.enabled || void 0;
    runtime.state.pausedAt ??= Date.now();
    runtime.state.queuedAt = front ? Math.min(Date.now(), ...places) - 1 : Math.max(Date.now(), ...places.map((place) => place + 1));
  }
  downloadsRoot() {
    return node_path.join(electron.app.getPath("userData"), "downloads");
  }
  downloadDir(id) {
    return node_path.join(this.downloadsRoot(), id);
  }
  manifestPath(id) {
    return node_path.join(this.downloadDir(id), "manifest.json");
  }
  /** Where a torrent download keeps its .torrent, beside its manifest. */
  torrentFilePath(id) {
    return node_path.join(this.downloadDir(id), "metadata.torrent");
  }
  runtimeFields() {
    return {
      publishing: false,
      pushScheduled: false,
      persistenceChain: Promise.resolve(),
      removed: false,
      sentUpdates: 0,
      sentUnits: [],
      speedSampledAt: 0,
      peakReadings: [],
      fileChoices: 0
    };
  }
  newHttpRuntime(state2, requestPayload, file, blocks) {
    const target = {
      state: state2,
      requestPayload,
      stop: new AbortController(),
      file,
      blocks,
      meters: new Meters()
    };
    const host2 = {
      networks: this.networks,
      limits: this.limits,
      downloadsOn: (networkId) => this.httpDownloadsOn(networkId),
      reconcile: () => this.reconcile(runtime),
      failDownload: (message2, discard) => this.failDownload(runtime, message2, discard),
      failNetwork: (network, message2) => this.failNetwork(runtime, network, message2),
      scheduleUpdate: () => this.scheduleUpdate(runtime)
    };
    const runtime = Object.assign(target, this.runtimeFields(), {
      kind: "http",
      transfer: new HttpTransfer(target, host2)
    });
    return runtime;
  }
  newTorrentRuntime(state2, requestPayload, file, pieces, torrentFile) {
    const target = {
      state: state2,
      requestPayload,
      stop: new AbortController(),
      file,
      pieces,
      meters: new Meters(),
      uploadMeters: new Meters()
    };
    const host2 = {
      networks: this.networks,
      limits: this.limits,
      downloadsOn: (networkId) => this.httpDownloadsOn(networkId),
      reconcile: () => this.reconcile(runtime),
      failDownload: (message2, discard) => this.failDownload(runtime, message2, discard),
      failNetwork: (network, message2) => this.failNetwork(runtime, network, message2),
      scheduleUpdate: () => this.scheduleUpdate(runtime)
    };
    const runtime = Object.assign(target, this.runtimeFields(), {
      kind: "torrent",
      transfer: new TorrentTransfer(target, host2, torrentFile, file.path)
    });
    return runtime;
  }
  async restorePersistedDownloads() {
    let entries;
    try {
      entries = await promises.readdir(this.downloadsRoot());
    } catch {
      return;
    }
    const restored = [];
    await Promise.all(
      entries.map(async (id) => {
        await promises.rm(`${this.manifestPath(id)}.tmp`, { force: true }).catch(() => {
        });
        let persisted;
        try {
          persisted = JSON.parse(await promises.readFile(this.manifestPath(id), "utf-8"));
        } catch (error) {
          if (error instanceof SyntaxError || isNotFound(error)) {
            await this.discardUnrestorable(id, void 0);
          }
          return;
        }
        if (!isCurrentManifest(persisted, id)) return this.discardUnrestorable(id, persisted);
        try {
          const runtime = await this.restoreOne(id, persisted);
          if (runtime) restored.push(runtime);
          else await this.discardUnrestorable(id, persisted);
        } catch {
        }
      })
    );
    restored.sort((a, b) => b.state.startedAt - a.state.startedAt);
    const claimed = /* @__PURE__ */ new Set();
    const kept = restored.filter((runtime) => {
      if (claimed.has(runtime.file.path)) return false;
      claimed.add(runtime.file.path);
      return true;
    });
    await Promise.all(
      restored.filter((runtime) => !kept.includes(runtime)).map((runtime) => this.removePersistedDownload(runtime, false))
    );
    await Promise.all(
      kept.map(async (runtime) => {
        if (runtime.state.status === "completed" && runtime.publicationIdentity) {
          const published = await promises.stat(runtime.state.destinationPath).catch(() => null);
          if (published?.dev === runtime.publicationIdentity.dev && published.ino === runtime.publicationIdentity.ino) {
            await runtime.file.discardLeftover().catch(() => {
            });
          }
        }
        this.runtimes.set(runtime.state.id, runtime);
        if (runtime.state.status === "completed") await this.moveToHistory(runtime);
        else await this.persistNow(runtime);
      })
    );
  }
  /** A finished download leaves the list of running ones for history, with its work units: a
   * download that is done needs none of them. Its saved state goes only once history has it. */
  async moveToHistory(runtime) {
    let entry;
    if (runtime.kind === "http") {
      const { blocks: omittedBlocks, streams: omittedStreams, ...state2 } = runtime.state;
      entry = { ...state2, unitsWritten: state2.totalBlocks };
    } else {
      const { pieces, peers: omittedPeers, ...state2 } = runtime.state;
      const written = pieces.filter((piece) => piece.status !== "skipped").length;
      const files = await this.torrentFiles(state2.id);
      entry = {
        ...state2,
        unitsWritten: written,
        downloadedFiles: files.filter((file) => file.chosen).map(
          (file) => state2.folder ? file.path.split(/[\\/]/).slice(1).join(node_path.sep) : node_path.basename(file.path)
        )
      };
    }
    try {
      await addToHistory(structuredClone(entry));
    } catch {
      return;
    }
    this.runtimes.delete(runtime.state.id);
    await this.removePersistedDownload(runtime, false);
    this.historyChanged();
  }
  historyChanged() {
    const window = this.getWindow();
    if (window && !window.isDestroyed()) window.webContents.send(IpcChannels.historyChanged);
  }
  /** Forgets every finished download. Their files are the user's: they stay. */
  async clearHistory() {
    await this.initialization;
    await Promise.allSettled(
      [...this.runtimes.values()].filter((runtime) => runtime.state.status === "completed").map((runtime) => runtime.runPromise)
    );
    await removeFromHistory();
    this.historyChanged();
  }
  /** A saved download as this version writes it, restored paused — or null when it never can
   * be: its progress doesn't fit its plan, or a torrent's .torrent is gone. */
  async restoreOne(id, persisted) {
    const requestPayload = persisted.requestPayload.kind === "http" && typeof persisted.browser === "string" ? { ...persisted.requestPayload, browser: unsealBrowser(persisted.browser) } : persisted.requestPayload;
    const saved = { progress: persisted.progress, complete: persisted.complete };
    let state2;
    let runtime;
    if (persisted.state.kind === "torrent" && requestPayload.kind === "torrent") {
      const torrentFile = await promises.readFile(this.torrentFilePath(id)).catch((error) => {
        if (isNotFound(error)) return null;
        throw error;
      });
      if (!torrentFile) return null;
      const probe = await describeTorrent(torrentFile, requestPayload.url);
      if (probe.kind !== "torrent") return null;
      const { torrent } = probe;
      const old = persisted.state;
      const pieces = restorePieces(old, saved);
      if (!pieces) return null;
      const chosen = chosenFiles(requestPayload.selectedFiles, torrent.files.length);
      state2 = {
        ...old,
        networks: old.networks.map((network) => ({ ...network, uploadSpeedBytesPerSec: 0 })),
        peers: [],
        pieces,
        totalPieces: pieces.length,
        pieceLength: torrent.pieceLength,
        files: choiceOf(chosen, torrent.files.length),
        // Its pieces no chosen file needs are skipped again.
        skippedBytes: choosePieces(pieces, torrent, chosen),
        uploadSpeedBytesPerSec: 0
      };
      runtime = this.newTorrentRuntime(
        state2,
        requestPayload,
        new TorrentDestination(
          persisted.partialPath,
          state2.totalBytes,
          unchosenPaths(torrent, chosen),
          torrent.files.map((file2) => file2.path)
        ),
        pieces,
        torrentFile
      );
    } else if (persisted.state.kind === "http" && requestPayload.kind === "http") {
      const old = persisted.state;
      const blocks = restoreBlocks(old, saved);
      if (!blocks) return null;
      state2 = { ...old, streams: [], blocks, totalBlocks: blocks.length };
      runtime = this.newHttpRuntime(
        state2,
        requestPayload,
        new DownloadFile(persisted.partialPath),
        blocks
      );
    } else {
      return null;
    }
    const units = unitsOf(runtime);
    if (state2.status === "downloading" || state2.status === "queued") {
      state2.status = "paused";
      state2.pausedAt = persisted.savedAt || Date.now();
      state2.queuedAt = void 0;
    }
    clearSpeeds(state2);
    for (const unit of units) {
      if (unit.status === "downloading") unit.status = "pending";
      if (unit.kind === "torrent") unit.provisionalBytes = 0;
    }
    const file = runtime.file;
    if (state2.status === "paused") {
      const size = await file.size().catch(() => -1);
      const publishedPath = persisted.publicationPath ?? state2.destinationPath;
      const published = await promises.stat(publishedPath).catch(() => null);
      const publishedSize = published?.isDirectory() ? state2.totalBytes : published?.size ?? -1;
      const expected = state2.totalBytes || state2.bytesDownloaded;
      const sameFile = !!published && (size >= 0 ? await promises.stat(file.path).then((partial) => partial.dev === published.dev && partial.ino === published.ino).catch(() => false) : persisted.publicationIdentity?.dev === published.dev && persisted.publicationIdentity?.ino === published.ino);
      if (units.every(isDone) && publishedSize === expected && sameFile) {
        state2.status = "completed";
        state2.destinationPath = publishedPath;
        state2.fileName = node_path.basename(publishedPath);
        state2.error = void 0;
        state2.completedAt ??= persisted.savedAt;
        if (size >= 0) await file.discardLeftover();
      } else if (size < 0) {
        state2.status = "error";
        state2.error = "The partial download file is missing. Remove this download and start again.";
        state2.resumable = false;
      } else {
        for (const unit of units) {
          const length = unit.rangeEnd === null ? 0 : unit.rangeEnd - unit.rangeStart + 1;
          if (unit.rangeStart + unit.bytesDownloaded > size || unit.status === "completed" && unit.bytesDownloaded !== length) {
            unit.status = "pending";
            unit.bytesDownloaded = 0;
            unit.bytesByInterface = {};
          }
        }
        state2.bytesDownloaded = units.reduce((sum, unit) => sum + unit.bytesDownloaded, 0);
      }
    }
    if (state2.status === "paused" && state2.scheduled === true) {
      state2.status = "queued";
      state2.queuedAt = persisted.state.queuedAt ?? state2.startedAt;
    }
    runtime.publicationPath = persisted.publicationPath;
    runtime.publicationIdentity = persisted.publicationIdentity;
    if (state2.status !== "completed") state2.speedHistory = void 0;
    recomputeAggregates(state2, units);
    return runtime;
  }
  /**
   * Clears a saved download that can't be restored, rather than keep it forever: its folder here
   * (manifest, a saved .torrent, an old version's parts/ folder), and its partial data beside the
   * destination when that is unmistakably Vynqora's (see partialLeftovers).
   */
  async discardUnrestorable(id, persisted) {
    for (const path2 of await partialLeftovers(persisted)) {
      await promises.rm(path2, { recursive: true, force: true }).catch(() => {
      });
    }
    await promises.rm(this.downloadDir(id), { recursive: true, force: true }).catch(() => {
    });
  }
  /** A snapshot of every download: updates with every work unit in them, oldest first. */
  async listDownloads() {
    await this.initialization;
    return [...this.runtimes.values()].sort((a, b) => a.state.startedAt - b.state.startedAt).map((runtime) => {
      if (runtime.kind === "http") {
        const { blocks, ...state22 } = runtime.state;
        return structuredClone({ seq: runtime.sentUpdates, state: state22, blocks });
      }
      const { pieces, ...state2 } = runtime.state;
      return structuredClone({ seq: runtime.sentUpdates, state: state2, pieces });
    });
  }
  async start(requestPayload) {
    await this.initialization;
    if (requestPayload.kind === "http" && requestPayload.browser !== void 0) {
      const browser = browserContextFrom(requestPayload.browser);
      if (!browser) throw new Error("The browser’s details for this download couldn’t be read.");
      requestPayload = { ...requestPayload, browser };
    }
    const available = await this.networks.refresh();
    const selected = available.filter((iface) => requestPayload.interfaceIds.includes(iface.id));
    if (selected.length === 0) {
      throw new Error("Select at least one network");
    }
    await ensureDirectory(requestPayload.destinationDir);
    const id = node_crypto.randomUUID();
    let runtime;
    if (requestPayload.kind === "torrent") {
      const torrentFile = probedTorrentFile(requestPayload.infoHash);
      if (!torrentFile) throw new Error("Add the torrent again to start downloading.");
      const torrentProbe = await describeTorrent(torrentFile, requestPayload.url);
      if (torrentProbe.kind !== "torrent") throw new Error("Invalid torrent metadata");
      const torrent = torrentProbe.torrent;
      const totalBytes = torrent.files.reduce((sum, entry) => sum + entry.length, 0);
      const chosen = chosenFiles(requestPayload.selectedFiles, torrent.files.length);
      const pieces = planPieces(totalBytes, torrent.pieceLength);
      const skippedBytes = choosePieces(pieces, torrent, chosen);
      await ensureDiskSpace(requestPayload.destinationDir, totalBytes - skippedBytes);
      const folder = torrent.files[0].path.includes(node_path.sep);
      const file = await TorrentDestination.create(
        requestPayload.destinationDir,
        requestPayload.suggestedFileName,
        folder,
        totalBytes,
        unchosenPaths(torrent, chosen),
        torrent.files.map((file2) => file2.path)
      );
      const destinationPath = file.path;
      await ensureDirectory(this.downloadDir(id));
      await promises.writeFile(this.torrentFilePath(id), torrentFile);
      const state2 = {
        id,
        kind: "torrent",
        files: choiceOf(chosen, torrent.files.length),
        folder,
        url: requestPayload.url,
        fileName: node_path.basename(destinationPath),
        destinationPath,
        totalBytes,
        skippedBytes,
        bytesDownloaded: 0,
        speedBytesPerSec: 0,
        bytesUploaded: 0,
        uploadSpeedBytesPerSec: 0,
        status: "downloading",
        networks: available.map((iface) => newTorrentNetwork(iface, selected.includes(iface))),
        peers: [],
        peakPeers: 0,
        pieces,
        totalPieces: pieces.length,
        pieceLength: torrent.pieceLength,
        startedAt: Date.now()
      };
      runtime = this.newTorrentRuntime(state2, requestPayload, file, pieces, torrentFile);
    } else {
      const target = new URL(requestPayload.url);
      const usable = compatibleInterfaces(
        selected,
        await resolveTargetWithin(targetHost(target), testKnobs.stallTimeoutMs)
      );
      if (usable.length === 0) throw new NoCompatibleRouteError(targetHost(target));
      const blockSizeBytes = planDownload({
        totalBytes: requestPayload.totalBytes,
        splittable: requestPayload.supportsRanges,
        networkCount: usable.length,
        maxBlockBytes: testKnobs.blockBytes
      }).blockSizeBytes;
      const blocks = planBlocks(requestPayload.totalBytes, blockSizeBytes);
      await ensureDiskSpace(requestPayload.destinationDir, requestPayload.totalBytes);
      const destinationPath = await reserveDestinationPath(
        requestPayload.destinationDir,
        requestPayload.suggestedFileName
      );
      const networks = available.map((iface) => newHttpNetwork(iface, usable.includes(iface)));
      if (!splittable(requestPayload)) {
        for (const network of networks) network.enabled &&= network.id === usable[0].id;
        for (const network of networks) network.status = network.enabled ? "on" : "off";
      }
      const state2 = {
        id,
        kind: "http",
        url: requestPayload.url,
        fileName: node_path.basename(destinationPath),
        destinationPath,
        totalBytes: requestPayload.totalBytes,
        bytesDownloaded: 0,
        speedBytesPerSec: 0,
        status: "downloading",
        networks,
        streams: [],
        peakStreams: 0,
        blocks,
        totalBlocks: blocks.length,
        blockSizeBytes,
        startedAt: Date.now(),
        ...requestPayload.browser && {
          fromBrowser: requestPayload.browser.name ?? "your browser"
        }
      };
      runtime = this.newHttpRuntime(
        state2,
        requestPayload,
        new DownloadFile(`${destinationPath}.plexo`),
        blocks
      );
    }
    const room = this.runningCount() < this.downloadsAtOnce && this.scheduleAllowsDownloads();
    if (!room) this.enqueue(runtime, false);
    runtime.state.scheduled = this.downloadSchedule?.enabled || void 0;
    this.runtimes.set(id, runtime);
    await this.persistNow(runtime);
    this.pushUpdate(runtime);
    if (room) this.begin(runtime);
    return id;
  }
  /** Runs the download, and once the run ends makes room for the next one queued. */
  launch(runtime) {
    runtime.runPromise = this.run(runtime).finally(() => this.pump());
  }
  async pause(id, forSchedule = false) {
    const runtime = this.runtimes.get(id);
    if (runtime?.state.status === "queued") {
      if (forSchedule) {
        await runtime.runPromise;
        return;
      }
      runtime.state.scheduled = void 0;
      runtime.state.status = "paused";
      runtime.state.queuedAt = void 0;
      runtime.state.pausedAt ??= Date.now();
      this.pushUpdate(runtime);
      await runtime.runPromise;
      await this.persistNow(runtime);
      return;
    }
    if (!runtime || runtime.state.status !== "downloading" || runtime.publishing) return;
    if (forSchedule) {
      runtime.scheduleStopping = true;
      this.enqueue(runtime, false);
    } else {
      runtime.state.status = "paused";
      runtime.state.scheduled = void 0;
    }
    runtime.state.pausedAt = Date.now();
    clearSpeeds(runtime.state);
    if (runtime.kind === "http") {
      for (const stream of runtime.state.streams) {
        if (stream.status !== "completed") {
          stream.status = "paused";
        }
        stream.currentBlockIndex = void 0;
        stream.hedge = void 0;
      }
    }
    for (const unit of unitsOf(runtime)) {
      if (unit.status === "downloading") {
        unit.status = "pending";
      }
      if (unit.kind === "torrent") unit.provisionalBytes = 0;
    }
    runtime.transfer.reset();
    this.stopRun(runtime);
    this.pushUpdate(runtime);
    try {
      await runtime.runPromise;
      await this.persistNow(runtime);
    } finally {
      runtime.scheduleStopping = false;
      this.pump();
    }
  }
  /** Gives a download whose link stopped working (a signed link ran out, say) a fresh link to the
   * same file, and resumes it from where it stopped. `given`: a link already checked, with the
   * browser sign-in it came with. */
  async relink(id, url, given) {
    const runtime = this.runtimes.get(id);
    if (runtime?.kind !== "http") throw new Error("Only web downloads support replacing a link.");
    const replaceable = () => {
      const { status, resumable } = runtime.state;
      return this.runtimes.get(id) === runtime && resumable !== false && (status === "error" || status === "paused");
    };
    if (runtime.state.resumable === false) {
      throw new Error("This download can’t resume. Start it again.");
    }
    if (!replaceable()) throw new Error("Pause the download before replacing its link.");
    if (this.relinking.has(id)) throw new Error("A new link for this download is being checked.");
    this.relinking.add(id);
    try {
      await this.replaceLink(runtime, url, replaceable, given);
    } finally {
      this.relinking.delete(id);
    }
  }
  async replaceLink(runtime, url, replaceable, given) {
    const browser = given?.browser ?? runtime.requestPayload.browser;
    const probe = given?.probe ?? await probeUrl(url, browser);
    if (probe.kind !== "http") throw new Error("That isn’t a link to a file");
    const { totalBytes } = runtime.state;
    if ((probe.totalBytes ?? 0) !== totalBytes) {
      throw new Error(
        `That link is to a different file: ${formatGigabytes(probe.totalBytes ?? 0)}, not ${formatGigabytes(totalBytes)}`
      );
    }
    if (splittable(runtime.requestPayload) && !probe.supportsRanges) {
      throw new Error(
        "This server doesn’t support resuming downloads. Try another link to the same file."
      );
    }
    const verdict = await this.compareWithDisk(runtime, probe.finalUrl, browser);
    if (verdict === "different") {
      throw new Error("That link is to a different file: its bytes don’t match what’s downloaded.");
    }
    if (verdict === "unknown") {
      throw new Error("Vynqora couldn’t check that link against what’s downloaded. Try again.");
    }
    if (!replaceable()) throw new Error("The download changed while its new link was checked.");
    runtime.requestPayload.url = probe.finalUrl;
    runtime.requestPayload.browser = browser;
    runtime.state.url = probe.finalUrl;
    await this.persistNow(runtime);
    this.resume(runtime.state.id);
  }
  async compareWithDisk(runtime, url, browser) {
    if (!runtime.blocks.some((block) => block.bytesDownloaded > 0)) return "same";
    const available = await this.networks.refresh();
    const enabled = (iface) => runtime.state.networks.some((network2) => network2.id === iface.id && network2.enabled);
    const network = available.find(enabled) ?? available[0];
    if (!network) return "unknown";
    const connection = new StreamConnection(() => network, {
      timeoutMs: testKnobs.stallTimeoutMs,
      connectTimeoutMs: testKnobs.connectTimeoutMs
    });
    try {
      return await compareSamples(runtime, url, browser, connection);
    } finally {
      connection.close();
    }
  }
  /** A failed download this link looks like the same file as: same name, size and strong ETag.
   * Only a suggestion for the user, who decides; relink then compares the bytes. */
  failedMatch(probe) {
    const strong = (etag2) => etag2 !== null && !/^W\//i.test(etag2);
    if (!strong(probe.etag) || !probe.totalBytes) return void 0;
    const etag = normalizeEtag(probe.etag);
    for (const runtime of this.runtimes.values()) {
      if (runtime.kind !== "http" || runtime.state.status !== "error") continue;
      const { requestPayload: request, state: state2 } = runtime;
      if (state2.resumable !== false && state2.totalBytes === probe.totalBytes && request.suggestedFileName === probe.suggestedFileName && strong(request.etag) && normalizeEtag(request.etag) === etag) {
        return { id: state2.id, fileName: state2.fileName };
      }
    }
    return void 0;
  }
  resume(id) {
    const runtime = this.runtimes.get(id);
    if (!runtime || runtime.cancelPromise) return;
    const { status, resumable } = runtime.state;
    if (status !== "paused" && !(status === "error" && resumable !== false)) return;
    void this.resumeAfterVerifying(runtime, false);
  }
  // A file that changed on the server while this download was paused is caught by the first
  // chunk request after resuming: its response is checked against the version the download
  // started on (see runWorker), which can tell a real change from a relabelled server. Whether a
  // network is there to resume on is the run's business: with none, it waits for one.
  // `byNetwork`: resumed by switching a network back on, rather than by Resume.
  async resumeAfterVerifying(runtime, byNetwork) {
    await runtime.runPromise;
    await this.networks.refresh();
    if (await runtime.file.size().catch(() => -1) < 0) {
      runtime.state.error = "The partial download file is unavailable. Reconnect the destination drive and try again.";
      this.pushUpdate(runtime);
      return;
    }
    if (runtime.cancelPromise || runtime.state.status !== "paused" && runtime.state.status !== "error")
      return;
    const { networks } = runtime.state;
    if (byNetwork && !networks.some((network) => network.enabled)) return;
    if (this.runningCount() >= this.downloadsAtOnce || !this.scheduleAllowsDownloads()) {
      this.enqueue(runtime, true);
      runtime.state.error = void 0;
      runtime.state.resumable = void 0;
      runtime.pausedForNoNetwork = void 0;
      this.pushUpdate(runtime);
      await this.persistNow(runtime);
      return;
    }
    this.begin(runtime);
  }
  /** Starts a run of a paused, failed or queued download, from where it stopped. */
  begin(runtime) {
    if (this.suspending || !this.scheduleAllowsDownloads()) {
      this.enqueue(runtime, false);
      this.pushUpdate(runtime);
      void this.persistNow(runtime);
      return;
    }
    runtime.state.scheduled = this.downloadSchedule?.enabled || void 0;
    const { networks } = runtime.state;
    runtime.state.status = "downloading";
    runtime.state.queuedAt = void 0;
    runtime.state.error = void 0;
    runtime.state.resumable = void 0;
    runtime.pausedForNoNetwork = void 0;
    if (!networks.some((network) => network.enabled)) {
      const present = (network) => !!this.networks.find(network.id);
      const again = networks.find((network) => network.id === runtime.lastSwitchedOff && present(network)) ?? networks.find(present) ?? networks.find((network) => network.id === runtime.lastSwitchedOff) ?? networks[0];
      if (again) again.enabled = true;
    }
    for (const network of runtime.state.networks) {
      if (network.status === "failed" || network.status === "unreachable") {
        network.status = "on";
        network.error = void 0;
      }
    }
    if (runtime.state.pausedAt) {
      runtime.state.totalPausedMs = (runtime.state.totalPausedMs || 0) + (Date.now() - runtime.state.pausedAt);
      runtime.state.pausedAt = void 0;
    }
    for (const unit of unitsOf(runtime)) {
      if (unit.status === "downloading") {
        unit.status = "pending";
      }
      if (unit.kind === "torrent") unit.provisionalBytes = 0;
    }
    if (runtime.kind === "http") {
      for (const stream of runtime.state.streams) {
        if (stream.status !== "completed") {
          stream.status = "pending";
        }
        stream.speedBytesPerSec = 0;
      }
    } else {
      runtime.state.peers.length = 0;
    }
    runtime.transfer.reset();
    this.pushUpdate(runtime);
    this.launch(runtime);
  }
  /** Switches one of a download's networks on or off, running or paused. Switching off the last
   * network in use pauses the download; switching one back on then resumes it. */
  async setNetworkEnabled(id, networkId, enabled) {
    const runtime = this.runtimes.get(id);
    const status = runtime?.state.status;
    if (!runtime || runtime.cancelPromise || status !== "downloading" && status !== "paused" && status !== "queued") {
      return;
    }
    const { networks } = runtime.state;
    const network = networks.find((entry) => entry.id === networkId);
    if (!network || network.enabled === enabled) return;
    const wasLast = !enabled && !networks.some((other) => other !== network && other.enabled);
    if (enabled && runtime.kind === "http" && !splittable(runtime.requestPayload)) {
      for (const other of networks) other.enabled = false;
    }
    network.enabled = enabled;
    if (!enabled) runtime.lastSwitchedOff = network.id;
    if (wasLast && status === "downloading") {
      runtime.pausedForNoNetwork = true;
      await this.pause(id);
      if (runtime.state.status !== "paused") runtime.pausedForNoNetwork = void 0;
      return;
    }
    this.reconcile(runtime);
    this.pushUpdate(runtime);
    if (enabled && status === "paused" && runtime.pausedForNoNetwork) {
      void this.resumeAfterVerifying(runtime, true);
    }
  }
  /** The computer's networks changed (see NetworkMonitor). A network whose addresses changed
   * gets its streams going again at once: what they were waiting out may be what changed. One
   * that lost an address also drops its sockets, which may be bound to it. Chrome does the same
   * when its IP address changes (ERR_NETWORK_CHANGED). */
  networksChanged() {
    const changed = /* @__PURE__ */ new Set();
    const moved = /* @__PURE__ */ new Set();
    const seen = /* @__PURE__ */ new Map();
    for (const iface of this.networks.current ?? []) {
      const addresses = iface.addresses.map((entry) => entry.address);
      const before = this.seenAddresses.get(iface.id);
      seen.set(iface.id, addresses);
      if (before?.length === addresses.length && before.every((a) => addresses.includes(a))) {
        continue;
      }
      changed.add(iface.id);
      if (before?.some((address) => !addresses.includes(address))) moved.add(iface.id);
    }
    this.seenAddresses = seen;
    for (const runtime of this.runtimes.values()) {
      const { status } = runtime.state;
      if (status !== "downloading" && status !== "paused" && status !== "queued") continue;
      this.reconcile(runtime);
      runtime.transfer.wake(
        (id) => changed.has(id),
        (id) => moved.has(id)
      );
      this.scheduleUpdate(runtime);
    }
  }
  /** The computer woke from sleep. Its sockets are likely dead, though nothing will say so until
   * a stall watchdog runs out, and every judgement made by the clock (a silent network, a
   * crawling connection) spans the sleep. All of it starts over. */
  systemResumed() {
    void this.refreshSchedule().catch(
      (error) => console.error("[vynqora] schedule after wake", error)
    );
    const now = Date.now();
    for (const runtime of this.runtimes.values()) {
      if (runtime.state.status !== "downloading") continue;
      runtime.transfer.systemResumed(now);
    }
  }
  /** Keeps the computer from sleeping while a download runs, which would stop it — as
   * qBittorrent and Transmission offer to. The display can still sleep. */
  keepAwake() {
    const running = [...this.runtimes.values()].some(
      (runtime) => runtime.state.status === "downloading"
    );
    try {
      if (running && this.awakeBlocker === null) {
        this.awakeBlocker = electron.powerSaveBlocker.start("prevent-app-suspension");
      } else if (!running && this.awakeBlocker !== null) {
        electron.powerSaveBlocker.stop(this.awakeBlocker);
        this.awakeBlocker = null;
      }
    } catch {
    }
  }
  /** A torrent download's own .torrent, read: its files never change, so they're read when
   * needed rather than kept or sent with every update. */
  async torrentInfo(id) {
    const request = this.runtimes.get(id)?.requestPayload;
    if (request?.kind !== "torrent") return null;
    const probe = await describeTorrent(await promises.readFile(this.torrentFilePath(id)), request.url);
    return probe.kind === "torrent" ? probe.torrent : null;
  }
  /** A torrent download's files, each marked by whether it's chosen. */
  async torrentFiles(id) {
    const torrent = await this.torrentInfo(id);
    const request = this.runtimes.get(id)?.requestPayload;
    if (!torrent || request?.kind !== "torrent") return [];
    const chosen = chosenFiles(request.selectedFiles, torrent.files.length);
    return torrent.files.map((file, index) => ({ ...file, chosen: !chosen || chosen.has(index) }));
  }
  /** Changes which of a torrent download's files it fetches, running or not, as its choice
   * (requestPayload.selectedFiles) everything else follows from. What's in stays in: the pieces
   * a newly chosen file needs are fetched, those no chosen file needs any more aren't. A file
   * that's in can't be dropped: it's done, and dropping it would delete it once the download is. */
  async chooseTorrentFiles(id, selected) {
    const runtime = this.runtimes.get(id);
    if (runtime?.kind !== "torrent") throw new Error("This download has no files to choose");
    const turn = ++runtime.fileChoices;
    const torrent = await this.torrentInfo(id);
    if (!torrent) throw new Error("This download has no files to choose");
    const settled = () => runtime.publishing || runtime.state.status === "completed" || runtime.state.status === "cancelled" || this.runtimes.get(id) !== runtime;
    if (settled()) throw new Error("This download’s files can’t change now");
    const chosen = chosenFiles(selected, torrent.files.length);
    const completed = runtime.pieces.map((piece) => piece.status === "completed");
    const finished = finishedFiles(torrent.files, torrent.pieceLength, completed);
    if (chosen && [...finished].some((index) => !chosen.has(index))) {
      throw new Error("A file that’s already downloaded stays");
    }
    const wanted = chosen && wantedPieces(torrent.files, torrent.pieceLength, chosen);
    let adding = 0;
    for (const piece of runtime.pieces) {
      if (piece.status === "skipped" && (!wanted || wanted[piece.index])) {
        adding += piece.rangeEnd - piece.rangeStart + 1;
      }
    }
    await ensureDiskSpace(runtime.requestPayload.destinationDir, adding);
    if (settled()) throw new Error("This download’s files can’t change now");
    if (turn !== runtime.fileChoices) return;
    runtime.state.files = choiceOf(chosen, torrent.files.length);
    runtime.requestPayload.selectedFiles = runtime.state.files.selected;
    runtime.state.skippedBytes = choosePieces(runtime.pieces, torrent, chosen);
    runtime.file.unwanted = unchosenPaths(torrent, chosen);
    runtime.transfer.filesChosen();
    this.pushUpdate(runtime);
  }
  async cancel(id) {
    const runtime = this.runtimes.get(id);
    if (runtime?.cancelPromise) return runtime.cancelPromise;
    if (!runtime || runtime.publishing || runtime.state.status !== "downloading" && runtime.state.status !== "paused" && runtime.state.status !== "queued" && runtime.state.status !== "error")
      return;
    runtime.cancelPromise = this.cancelRuntime(runtime);
    try {
      await runtime.cancelPromise;
    } finally {
      runtime.cancelPromise = void 0;
    }
  }
  async cancelRuntime(runtime) {
    try {
      await this.pause(runtime.state.id);
      if (runtime.state.status !== "error") {
        runtime.state.status = "paused";
        runtime.state.queuedAt = void 0;
        runtime.state.pausedAt ??= Date.now();
      }
      clearSpeeds(runtime.state);
      this.stopRun(runtime);
      this.pushUpdate(runtime, false);
      await runtime.runPromise?.catch(() => {
      });
      await runtime.file.discard();
      await this.removePersistedDownload(runtime, false);
      runtime.state.status = "cancelled";
      if (runtime.kind === "http") {
        for (const stream of runtime.state.streams) stream.status = "cancelled";
      }
      this.pushUpdate(runtime, false);
    } catch (error) {
      runtime.removed = false;
      runtime.state.status = "error";
      runtime.state.error = error instanceof Error ? error.message : String(error);
      runtime.state.resumable = false;
      this.pushUpdate(runtime, false);
      await this.persistNow(runtime);
      throw error;
    } finally {
      this.pump();
    }
  }
  /** Removes a download, cancelling one under way. A finished one's file stays where it is,
   * unless `trashFile`: then it goes to the Trash, where the user can still get it back. The
   * path is the download's own, never one the window names. */
  async remove(id, trashFile = false) {
    await this.initialization;
    let runtime = this.runtimes.get(id);
    if (runtime?.state.status === "completed") {
      await runtime.runPromise?.catch(() => {
      });
      runtime = this.runtimes.get(id);
    }
    if (runtime && (runtime.state.status === "downloading" || runtime.state.status === "paused" || runtime.state.status === "queued" || runtime.state.status === "error")) {
      await this.cancel(id);
    }
    if (runtime) {
      if (trashFile && runtime.state.status === "completed") {
        const owned = runtime.kind === "torrent" ? (await this.torrentFiles(id)).filter((file) => file.chosen).map((file) => file.path.split(/[\\/]/).slice(1).join(node_path.sep)) : void 0;
        await trashDownload(runtime.state, owned);
      }
      this.runtimes.delete(id);
      await this.removePersistedDownload(runtime);
      if (runtime.state.status === "completed") {
        await removeFromHistory([id]);
        this.historyChanged();
      }
      return;
    }
    const entry = trashFile ? await findInHistory(id) : void 0;
    if (entry && !entry.missing) await trashDownload(entry);
    await removeFromHistory([id]);
    this.historyChanged();
  }
  /** Shows a download's file in its folder (while it's downloading, its `.plexo` staging file):
   * by the download's own path, never one the window
   * names, and only once it's checked to be there — the window's view of that can be old (the
   * file moved or deleted since). When it isn't, the window is told to look again, and the
   * history it gets marks it missing. */
  async reveal(id) {
    const runtime = this.runtimes.get(id);
    const download2 = runtime?.state ?? await findInHistory(id);
    const unfinished = runtime && runtime.state.status !== "completed";
    for (const path2 of [unfinished ? runtime.file.path : void 0, download2?.destinationPath]) {
      if (path2 && await pathExists(path2).catch(() => false)) {
        electron.shell.showItemInFolder(path2);
        return true;
      }
    }
    this.historyChanged();
    return false;
  }
  /** Opens a finished download with the app the OS picks for it; a torrent's folder opens in the
   * file manager. Like reveal, it checks the path first and false means it's no longer there. */
  async open(id) {
    const download2 = this.runtimes.get(id)?.state ?? await findInHistory(id);
    const path2 = download2?.destinationPath;
    if (path2 && await pathExists(path2).catch(() => false)) {
      return await electron.shell.openPath(path2) === "";
    }
    this.historyChanged();
    return false;
  }
  async suspendAll() {
    await this.initialization;
    this.suspending = true;
    clearTimeout(this.scheduleTimer);
    await Promise.all(
      [...this.runtimes.values()].map(async (runtime) => {
        if (runtime.state.status === "downloading")
          await this.pause(runtime.state.id, runtime.state.scheduled === true);
        else {
          if (runtime.scheduleStopping) await runtime.runPromise;
          await this.persistNow(runtime);
        }
      })
    );
    await this.limits.save();
  }
  /**
   * Runs the download until every block is in, or it is stopped. Each TICK_MS, and whenever a
   * stream ends, it takes stock: speeds, stuck connections, which networks run streams (see
   * reconcile) and how many (see concurrency.ts). With no network to use, it waits for one.
   */
  async run(runtime) {
    if (runtime.stop.signal.aborted) runtime.stop = new AbortController();
    runtime.transfer.reset();
    runtime.meters.clear();
    if (runtime.kind === "torrent") runtime.uploadMeters.clear();
    const { signal } = runtime.stop;
    this.reconcile(runtime);
    const watched = /* @__PURE__ */ new WeakSet();
    let wake = null;
    let tickedAt = Date.now();
    const lastReading = runtime.peakReadings.at(-1);
    const paused = lastReading ? tickedAt - lastReading.time : 0;
    runtime.peakReadings = runtime.peakReadings.map((reading) => ({
      time: reading.time + paused,
      bytes: reading.bytes
    }));
    if (runtime.peakReadings.at(-1)?.bytes !== runtime.state.bytesDownloaded) {
      runtime.peakReadings.push({ time: tickedAt, bytes: runtime.state.bytesDownloaded });
    }
    while (runtime.state.status === "downloading" && unitsOf(runtime).some((unit) => !isDone(unit))) {
      await new Promise((resolve, reject) => {
        wake = { resolve, reject };
        for (const worker of runtime.transfer.running()) {
          if (watched.has(worker)) continue;
          watched.add(worker);
          worker.then(
            () => wake?.resolve(),
            (error) => wake?.reject(error)
          );
        }
        void delay(TICK_MS, signal).then(resolve);
      });
      if (runtime.state.status !== "downloading") break;
      const now = Date.now();
      const speedsChanged = updateSpeeds(runtime, now);
      const timeLeftChanged = updateTimeLeft(runtime.state, (now - tickedAt) / 1e3);
      tickedAt = now;
      if (speedsChanged || timeLeftChanged) this.scheduleUpdate(runtime);
      if (now - runtime.speedSampledAt >= 1e3) {
        runtime.speedSampledAt = now;
        sampleSpeeds(runtime.state);
        samplePeak(runtime, now);
        this.scheduleUpdate(runtime);
      }
      runtime.transfer.tick(now);
    }
    samplePeak(runtime, Date.now());
    runtime.stop.abort();
    await Promise.all(runtime.transfer.running());
    clearSpeeds(runtime.state);
    if (runtime.state.status !== "downloading") {
      if (runtime.state.status === "error") {
        this.pushUpdate(runtime);
        if (runtime.state.resumable === false) await runtime.file.discard();
      }
      return;
    }
    runtime.publishing = true;
    try {
      if (unitsOf(runtime).some((unit) => !isDone(unit))) {
        throw new Error("Download is incomplete — refusing to publish the file");
      }
      await this.persistNow(runtime);
      const publishedPath = await runtime.file.publish(
        runtime.state.destinationPath,
        runtime.state.totalBytes,
        async (candidate) => {
          runtime.publicationPath = candidate;
          const partial = await promises.stat(runtime.file.path);
          runtime.publicationIdentity = { dev: partial.dev, ino: partial.ino };
          await this.persistNow(runtime, true);
        }
      );
      runtime.state.destinationPath = publishedPath;
      runtime.state.fileName = node_path.basename(publishedPath);
      runtime.state.status = "completed";
      runtime.state.completedAt = Date.now();
      const [start] = runtime.peakReadings;
      const end2 = runtime.peakReadings.at(-1);
      const ranFor = start && end2 ? (end2.time - start.time) / 1e3 : 0;
      if (ranFor > 0) {
        runtime.state.peakSpeedBytesPerSec ??= (end2.bytes - start.bytes) / ranFor;
      }
      runtime.state.bytesDownloaded = runtime.state.totalBytes - (runtime.state.kind === "torrent" ? runtime.state.skippedBytes : 0) || runtime.state.bytesDownloaded;
      await this.persistNow(runtime);
      await runtime.file.discardLeftover().catch(() => {
      });
      this.notify("Download complete", `${runtime.state.fileName} has finished downloading.`);
    } catch (error) {
      runtime.state.status = "error";
      runtime.state.error = error instanceof Error ? error.message : String(error);
      this.notify(
        "Download failed",
        `${runtime.state.fileName}: ${describeError(runtime.state.error)}`
      );
    }
    runtime.publishing = false;
    this.pushUpdate(runtime);
    if (runtime.state.status === "completed") await this.moveToHistory(runtime);
  }
  /** Stops the current run: every stream, and the run's own wait. */
  stopRun(runtime) {
    runtime.stop.abort();
    runtime.transfer.abort();
  }
  /** Ends the download in an error. What it has downloaded stays for a resume, unless
   * `discard`: bytes that are no use any more. */
  failDownload(runtime, message2, discard = false) {
    if (runtime.state.status !== "downloading") return;
    runtime.state.status = "error";
    runtime.state.error = message2;
    runtime.state.resumable = !discard;
    this.notify("Download failed", `${runtime.state.fileName}: ${describeError(message2)}`);
    this.stopRun(runtime);
  }
  /** The server keeps refusing requests over this network: it stops being used until the user
   * switches it off and on, it reconnects, or the download is resumed. */
  failNetwork(runtime, network, message2) {
    network.status = "failed";
    network.error = message2;
    this.reconcile(runtime);
  }
  /**
   * Brings the download's networks up to date with the computer's, and each network's streams in
   * line with what it can do now. Runs every tick and whenever something changes — a network
   * came or went, the user switched one, one stopped getting through — and is safe to run any
   * time.
   *
   * Networks: every one on the computer is listed; one that turns up mid-download starts off,
   * for the user to switch on. A network the download never used is dropped once it goes.
   *
   * Streams, while the download runs, are the transfer's (see HttpTransfer.reconcile).
   */
  reconcile(runtime) {
    const { state: state2 } = runtime;
    const present = this.networks.current;
    const known = present !== null;
    if (known) {
      if (state2.kind === "http") {
        state2.networks = state2.networks.filter(
          (network) => network.enabled || network.bytesDownloaded > 0 || present.some((iface) => iface.id === network.id) || state2.streams.some((stream) => stream.interfaceId === network.id)
        );
      } else {
        state2.networks = state2.networks.filter(
          (network) => network.enabled || network.bytesDownloaded > 0 || network.bytesUploaded > 0 || present.some((iface) => iface.id === network.id) || state2.peers.some((peer) => peer.interfaceId === network.id)
        );
      }
      for (const iface of present) {
        if (!state2.networks.some((network) => network.id === iface.id)) {
          if (state2.kind === "http") state2.networks.push(newHttpNetwork(iface, false));
          else state2.networks.push(newTorrentNetwork(iface, false));
        }
      }
    }
    for (const network of state2.networks) {
      const iface = this.networks.find(network.id);
      if (iface) {
        network.label = iface.displayName;
        network.kind = iface.kind;
      }
      const status = !network.enabled ? "off" : !iface && known ? "offline" : this.limits.limitReached(network.id) ? "limit" : network.status === "off" || network.status === "offline" || network.status === "limit" ? "on" : network.status;
      if (status !== network.status) {
        network.status = status;
        network.error = void 0;
      }
    }
    if (state2.status !== "downloading" || runtime.stop.signal.aborted) return;
    if (!this.scheduleAllowsDownloads()) {
      void this.pause(state2.id, true).catch(
        (error) => console.error("[vynqora] schedule cutoff", error)
      );
      return;
    }
    const enabled = state2.networks.filter((network) => network.enabled);
    if (enabled.length > 0 && enabled.every((network) => network.status === "failed")) {
      this.failDownload(runtime, enabled[0].error ?? "No network could reach the server");
      return;
    }
    runtime.transfer.reconcile();
  }
  notify(title, body) {
    if (testKnobs.userDataDir || !electron.Notification.isSupported()) return;
    try {
      const notification = new electron.Notification({ title, body });
      notification.on("click", () => {
        const window = this.getWindow();
        if (window && !window.isDestroyed()) {
          if (window.isMinimized()) window.restore();
          window.show();
          window.focus();
        }
      });
      notification.show();
    } catch {
    }
  }
  scheduleUpdate(runtime) {
    if (runtime.pushScheduled) return;
    runtime.pushScheduled = true;
    setTimeout(() => {
      runtime.pushScheduled = false;
      this.pushUpdate(runtime);
    }, UI_UPDATE_MS);
  }
  pushUpdate(runtime, persist = true) {
    this.keepAwake();
    if (this.runtimes.get(runtime.state.id) !== runtime) return;
    if (persist) this.schedulePersistence(runtime);
    const window = this.getWindow();
    if (!window || window.isDestroyed()) return;
    if (runtime.state.status === "paused" || runtime.state.status === "cancelled") {
      clearSpeeds(runtime.state);
    }
    window.webContents.send(IpcChannels.downloadUpdated, this.takeUpdate(runtime));
  }
  /** What the window hasn't been sent yet: the download's state, and the work units that moved. */
  takeUpdate(runtime) {
    if (runtime.kind === "http") {
      const changed2 = this.changedUnits(runtime, runtime.blocks);
      const { blocks: omittedBlocks, ...state22 } = runtime.state;
      return structuredClone({ seq: ++runtime.sentUpdates, state: state22, blocks: changed2 });
    }
    const changed = this.changedUnits(runtime, runtime.pieces);
    const { pieces: omittedPieces, ...state2 } = runtime.state;
    return structuredClone({ seq: ++runtime.sentUpdates, state: state2, pieces: changed });
  }
  changedUnits(runtime, units) {
    const sent = runtime.sentUnits;
    const changed = [];
    for (const unit of units) {
      const last = sent[unit.index];
      if (last?.status === unit.status && last.interfaceId === unit.interfaceId && last.bytesDownloaded === unit.bytesDownloaded && last.provisionalBytes === (unit.kind === "torrent" ? unit.provisionalBytes : void 0)) {
        continue;
      }
      sent[unit.index] = {
        status: unit.status,
        interfaceId: unit.interfaceId,
        bytesDownloaded: unit.bytesDownloaded,
        provisionalBytes: unit.kind === "torrent" ? unit.provisionalBytes : void 0
      };
      changed.push(unit);
    }
    return changed;
  }
  schedulePersistence(runtime) {
    if (this.suspending || runtime.removed || runtime.persistenceTimer || runtime.checkpointQueued)
      return;
    runtime.persistenceTimer = setTimeout(() => {
      runtime.persistenceTimer = void 0;
      runtime.checkpointQueued = true;
      void this.persistNow(runtime, false, true);
    }, CHECKPOINT_INTERVAL_MS);
  }
  persistNow(runtime, required = false, routineCheckpoint = false) {
    if (runtime.removed) return runtime.persistenceChain;
    if (runtime.persistenceTimer) {
      clearTimeout(runtime.persistenceTimer);
      runtime.persistenceTimer = void 0;
    }
    const operation = runtime.persistenceChain.catch(() => {
    }).then(async () => {
      if (routineCheckpoint) runtime.checkpointQueued = false;
      if (runtime.removed) return;
      const dir = this.downloadDir(runtime.state.id);
      const path2 = this.manifestPath(runtime.state.id);
      const temporaryPath = `${path2}.tmp`;
      let state2;
      if (runtime.kind === "http") {
        const { blocks: omittedBlocks, streams: omittedStreams, ...rest } = runtime.state;
        state2 = rest;
      } else {
        const { pieces: omittedPieces, peers: omittedPeers, ...rest } = runtime.state;
        state2 = rest;
      }
      const persisted = {
        version: 7,
        savedAt: Date.now(),
        state: structuredClone(state2),
        ...saveBlocks(unitsOf(runtime)),
        partialPath: runtime.file.path,
        publicationPath: runtime.publicationPath,
        publicationIdentity: runtime.publicationIdentity,
        ...savedRequest(runtime)
      };
      if (["downloading", "paused", "queued"].includes(runtime.state.status)) {
        await runtime.file.sync();
      }
      await ensureDirectory(dir);
      await promises.writeFile(temporaryPath, JSON.stringify(persisted), "utf-8");
      await promises.rename(temporaryPath, path2);
    });
    runtime.persistenceChain = operation.catch(() => {
    });
    return required ? operation : runtime.persistenceChain;
  }
  async removePersistedDownload(runtime, discardPartial = true) {
    runtime.removed = true;
    if (runtime.persistenceTimer) clearTimeout(runtime.persistenceTimer);
    await runtime.persistenceChain.catch(() => {
    });
    if (discardPartial) {
      const file = runtime.file;
      await (runtime.state.status === "completed" ? file.discardLeftover() : file.discard()).catch(
        () => {
        }
      );
    }
    await promises.rm(this.downloadDir(runtime.state.id), { recursive: true, force: true });
  }
}
const links = /* @__PURE__ */ new Map();
function acceptedLink(candidate) {
  if (/^magnet:\?/i.test(candidate)) return candidate;
  if (!node_path.isAbsolute(candidate) || !/\.torrent$/i.test(candidate)) return null;
  try {
    return node_fs.statSync(candidate).isFile() ? candidate : null;
  } catch {
    return null;
  }
}
function linkFromArgs(argv) {
  for (const argument of argv.slice(1)) {
    const link = acceptedLink(argument);
    if (link) return link;
  }
  return null;
}
function bringForward(window) {
  if (window.isMinimized()) window.restore();
  if (process.platform === "win32") {
    window.setAlwaysOnTop(true);
    window.show();
    window.focus();
    window.setAlwaysOnTop(false);
    return;
  }
  if (process.platform === "darwin") electron.app.focus({ steal: true });
  window.show();
  window.focus();
}
function offerLink(offer2, window) {
  links.set(node_crypto.randomUUID(), offer2);
  if (!window || window.isDestroyed()) return;
  bringForward(window);
  window.webContents.send(IpcChannels.linkReceived);
}
function pendingLinks() {
  return [...links].map(([id, offer2]) => {
    const { browser, ...link } = offer2;
    return { id, ...link };
  });
}
function pendingLink(id) {
  return links.get(id);
}
function releaseLink(id) {
  links.delete(id);
}
const execFileAsync = node_util.promisify(node_child_process.execFile);
const DISCOVERY_TIMEOUT_MS = 5e3;
async function getMacHardwarePortNames() {
  const deviceToName = /* @__PURE__ */ new Map();
  if (process.platform !== "darwin") return deviceToName;
  try {
    const { stdout } = await execFileAsync("networksetup", ["-listallhardwareports"], {
      timeout: DISCOVERY_TIMEOUT_MS
    });
    for (const block of stdout.split(/\n\s*\n/)) {
      const [port, device] = block.split("\n").filter((line) => line.includes(":")).map((line) => line.slice(line.indexOf(":") + 1).trim());
      if (port && device && /^[a-z]+\d+$/.test(device)) deviceToName.set(device, port);
    }
  } catch {
  }
  return deviceToName;
}
function classifyLinuxDevice(device) {
  if (/^wl/.test(device)) return "wifi";
  if (/^usb|^enx|^en\w*u\d/.test(device)) return "usb";
  if (/^(en|eth)/.test(device)) return "ethernet";
  if (/^(br|virbr)/.test(device)) return "bridge";
  return "other";
}
function classifyInterface(hardwarePortName) {
  const name = hardwarePortName.toLowerCase();
  if (/wi-?fi|wireless|wlan|802\.11|airport/.test(name)) return "wifi";
  if (/rndis|remote ndis|tether|apple mobile device/.test(name)) return "usb";
  if (name.includes("iphone") || name.includes("ipad") || name.includes("usb")) return "usb";
  if (name.includes("bridge")) return "bridge";
  if (name.includes("ethernet") || name.includes("lan")) return "ethernet";
  return "other";
}
async function getWindowsAdapters() {
  if (process.platform !== "win32") return /* @__PURE__ */ new Map();
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-NetAdapter -ErrorAction Stop | Select-Object Name, InterfaceDescription, NdisPhysicalMedium | ConvertTo-Json -Compress"
      ],
      { windowsHide: true, timeout: DISCOVERY_TIMEOUT_MS, encoding: "utf8" }
    );
    const parsed = JSON.parse(stdout.trim().replace(/^\uFEFF/, ""));
    const adapters = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    return new Map(
      adapters.filter((adapter) => typeof adapter.Name === "string").map((adapter) => [adapter.Name, adapter])
    );
  } catch {
    return /* @__PURE__ */ new Map();
  }
}
function ipv4Subnet(address, netmask) {
  const ipParts = address.split(".").map(Number);
  const maskParts = netmask.split(".").map(Number);
  if (ipParts.length !== 4 || maskParts.length !== 4) return null;
  if (ipParts.some((p) => isNaN(p) || p < 0 || p > 255) || maskParts.some((p) => isNaN(p) || p < 0 || p > 255)) {
    return null;
  }
  const subnetParts = ipParts.map((part, i) => part & maskParts[i]);
  const maskBits = maskParts.map((b) => b.toString(2).padStart(8, "0")).join("").split("1").length - 1;
  return `${subnetParts.join(".")}/${maskBits}`;
}
let labels = null;
async function listActiveInterfaces() {
  const overridden = testInterfaces();
  if (overridden) return overridden;
  const all = node_os.networkInterfaces();
  const devices = Object.keys(all).sort().join("\n");
  if (labels?.devices !== devices) {
    labels = { devices, lookup: Promise.all([getMacHardwarePortNames(), getWindowsAdapters()]) };
  }
  const [hardwarePorts, windowsAdapters] = await labels.lookup;
  const result = [];
  for (const [device, addresses] of Object.entries(all)) {
    if (!addresses) continue;
    const usable = addresses.filter(
      (addr) => !addr.internal && (addr.family === "IPv4" || addr.family === "IPv6") && !addr.address.startsWith("169.254.") && !addr.address.toLowerCase().startsWith("fe80:")
    ).map((addr) => ({
      address: addr.address,
      family: addr.family === "IPv6" ? 6 : 4,
      netmask: addr.netmask,
      subnet: addr.family === "IPv4" && addr.netmask ? ipv4Subnet(addr.address, addr.netmask) ?? void 0 : void 0
    }));
    if (usable.length === 0) continue;
    const hardwareName = hardwarePorts.get(device);
    const adapter = windowsAdapters.get(device);
    let kind = process.platform === "linux" ? classifyLinuxDevice(device) : classifyInterface(adapter?.InterfaceDescription ?? hardwareName ?? device);
    if (adapter?.NdisPhysicalMedium === 1 || adapter?.NdisPhysicalMedium === 9) kind = "wifi";
    else if (kind === "other" && adapter?.NdisPhysicalMedium === 14) kind = "ethernet";
    result.push({
      id: device,
      device,
      // What the OS shows people: macOS's hardware port ("Wi-Fi", "iPhone USB"), else the device —
      // on Windows its alias ("Wi-Fi", "Ethernet 2"), on Linux its name (wlp2s0).
      displayName: hardwareName ?? device,
      addresses: usable,
      kind,
      mac: addresses.find((addr) => addr.mac && addr.mac !== "00:00:00:00:00:00")?.mac
    });
  }
  return result;
}
const POLL_MS = 1e3;
class NetworkMonitor {
  constructor(onChange) {
    this.onChange = onChange;
    void this.refresh();
    setInterval(() => void this.refresh(), POLL_MS).unref();
  }
  onChange;
  list = null;
  polling = Promise.resolve([]);
  /** Null until the first look has finished. */
  get current() {
    return this.list;
  }
  find(id) {
    return this.list?.find((iface) => iface.id === id);
  }
  /** Looks now, rather than at the next poll. Looks run one at a time, so the last word is
   * always the newest. */
  refresh() {
    this.polling = this.polling.catch(() => []).then(async () => {
      const next = await listActiveInterfaces().catch(() => this.list ?? []);
      if (JSON.stringify(next) !== JSON.stringify(this.list)) {
        this.list = next;
        this.onChange(next);
      }
      return next;
    });
    return this.polling;
  }
}
const CHECK_EVERY_MS = 4 * 60 * 6e4;
const DOWNLOAD_PAGE = "https://github.com/rajvdalvi/Vynqora/releases";
let state = { status: "idle", autoUpdate: true };
let getWindow = () => null;
let asked = false;
function updateState() {
  return state;
}
function set(patch) {
  const before = state;
  state = { ...state, ...patch };
  getWindow()?.webContents.send(IpcChannels.updateStateChanged, state);
  if (state.status !== before.status || state.autoUpdate !== before.autoUpdate) setAppMenu();
}
function answer(message2, detail) {
  if (!asked) return;
  asked = false;
  void electron.dialog.showMessageBox({ message: message2, detail });
}
function check(fromMenu = false) {
  if (!fromMenu) return;
  asked = true;
  set({ status: "idle", version: void 0 });
  answer("You’re up to date", `Vynqora ${electron.app.getVersion()} is the latest version.`);
}
function download() {
  set({ status: "downloading", percent: 0 });
  electronUpdater.autoUpdater.downloadUpdate().catch(() => {
  });
}
function setAutoUpdate(on) {
  electronUpdater.autoUpdater.autoDownload = on;
  set({ autoUpdate: on });
  saveSettings({ autoUpdate: on }).catch(
    (error) => console.error("[vynqora] failed to save the automatic updates setting", error)
  );
  if (on && state.status === "available") download();
}
function menuItems() {
  const { status, version } = state;
  const items = [];
  if (status === "ready") {
    items.push({
      label: `Restart to Update to ${version}`,
      click: () => electronUpdater.autoUpdater.quitAndInstall(true, true)
    });
  } else if (status === "downloading") {
    items.push({ label: `Downloading ${version}…`, enabled: false });
  } else if (status === "available") {
    items.push({ label: `Download Vynqora ${version}`, click: download });
  } else if (status === "error") {
    items.push({
      label: `Get Vynqora ${version} from the Website…`,
      click: () => void electron.shell.openExternal(DOWNLOAD_PAGE)
    });
  }
  items.push(
    {
      label: status === "checking" ? "Checking for Updates…" : "Check for Updates…",
      enabled: status === "idle" || status === "available" || status === "error",
      click: () => check(true)
    },
    {
      label: "Update Automatically",
      type: "checkbox",
      checked: state.autoUpdate,
      click: (item) => setAutoUpdate(item.checked)
    }
  );
  return items;
}
function showUpdateMenu() {
  const window = getWindow();
  if (window) electron.Menu.buildFromTemplate(menuItems()).popup({ window });
}
function setAppMenu() {
  if (process.platform !== "darwin") return;
  electron.Menu.setApplicationMenu(
    electron.Menu.buildFromTemplate([
      {
        label: electron.app.name,
        submenu: [
          { role: "about" },
          { type: "separator" },
          ...menuItems(),
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" }
        ]
      },
      { role: "fileMenu" },
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" }
    ])
  );
}
function startUpdater(window, autoUpdate) {
  getWindow = window;
  state = { ...state, autoUpdate };
  electronUpdater.autoUpdater.autoDownload = autoUpdate;
  electronUpdater.autoUpdater.allowPrerelease = false;
  electronUpdater.autoUpdater.on("checking-for-update", () => set({ status: "checking" }));
  electronUpdater.autoUpdater.on("update-not-available", () => {
    set({ status: "idle", version: void 0 });
    answer("You’re up to date", `Vynqora ${electron.app.getVersion()} is the newest version.`);
  });
  electronUpdater.autoUpdater.on("update-available", ({ version }) => {
    asked = false;
    set({ status: electronUpdater.autoUpdater.autoDownload ? "downloading" : "available", version, percent: 0 });
  });
  electronUpdater.autoUpdater.on("download-progress", ({ percent }) => {
    const whole = Math.floor(percent);
    if (whole !== state.percent) set({ status: "downloading", percent: whole });
  });
  electronUpdater.autoUpdater.on("update-downloaded", ({ version }) => set({ status: "ready", version }));
  electronUpdater.autoUpdater.on("error", (error) => {
    console.error("[vynqora] update failed", error);
    set({ status: state.version ? "error" : "idle" });
    answer("Couldn’t check for updates", "Check your connection and try again.");
  });
  setAppMenu();
  check();
  setInterval(check, CHECK_EVERY_MS);
}
async function openNetworkSettings() {
  if (process.platform === "win32") {
    await electron.shell.openExternal("ms-settings:network-status");
  } else if (process.platform === "darwin") {
    await electron.shell.openExternal("x-apple.systempreferences:com.apple.preference.network");
  } else if (process.platform === "linux") {
    try {
      const { exec } = await import("node:child_process");
      exec("gnome-control-center network || nm-connection-editor || true");
    } catch {
    }
  }
}
function handle$1(channel, listener) {
  electron.ipcMain.handle(
    IpcChannels[channel],
    listener
  );
}
const DESTINATION_CHECK_MS = 300;
async function freeSpace(dir) {
  try {
    const stats = await promises.statfs(dir);
    return stats.bavail * stats.bsize;
  } catch {
    return null;
  }
}
function registerIpcHandlers(getWindow2) {
  const networks = new NetworkMonitor((list) => {
    manager.networksChanged();
    const window = getWindow2();
    if (window && !window.isDestroyed()) window.webContents.send(IpcChannels.networksChanged, list);
  });
  const manager = new DownloadManager(getWindow2, networks);
  electron.powerMonitor.on("resume", () => {
    manager.systemResumed();
    void networks.refresh();
  });
  handle$1("listInterfaces", () => networks.refresh());
  const bindingSupport = deviceBindingSupported();
  handle$1("deviceBindingSupported", async () => bindingSupport);
  const currentThemeSource = () => electron.nativeTheme.themeSource === "dark" ? "dark" : "light";
  handle$1("updateSettings", async (_event, patch) => {
    if (patch?.themeSource === "light" || patch?.themeSource === "dark") {
      electron.nativeTheme.themeSource = patch.themeSource;
    }
    await saveSettings(patch);
    await manager.applySettings(await loadSettings());
  });
  electron.ipcMain.on(IpcChannels.getInitialState, async (event) => {
    try {
      const settings = await loadSettings();
      const { destinationDir } = settings;
      const destinationExists = destinationDir !== void 0 && await Promise.race([
        promises.stat(destinationDir).then(
          (stats) => stats.isDirectory(),
          () => false
        ),
        new Promise((resolve) => setTimeout(resolve, DESTINATION_CHECK_MS, false))
      ]);
      event.returnValue = {
        downloadSchedule: settings.downloadSchedule,
        homeDir: getHomeDir(),
        downloadsDir: getDefaultDownloadsDir(),
        themeSource: currentThemeSource(),
        networkPreferences: settings.networkPreferences ?? {},
        downloadsAtOnce: settings.downloadsAtOnce ?? DOWNLOADS_AT_ONCE.default,
        speedLimit: settings.speedLimit,
        slowMode: settings.slowMode ?? false,
        slowModeSpeed: settings.slowModeSpeed ?? DEFAULT_SLOW_MODE_SPEED,
        speedUnit: settings.speedUnit ?? "bytes",
        destinationDir: destinationExists ? destinationDir : void 0
      };
    } catch (error) {
      console.error("[vynqora] failed to read initial state", error);
      event.returnValue = {
        homeDir: "",
        downloadsDir: "",
        themeSource: currentThemeSource(),
        networkPreferences: {},
        downloadsAtOnce: DOWNLOADS_AT_ONCE.default,
        slowMode: false,
        slowModeSpeed: DEFAULT_SLOW_MODE_SPEED,
        speedUnit: "bytes"
      };
    }
  });
  handle$1("openNetworkSettings", async () => {
    await openNetworkSettings();
  });
  handle$1("probeUrl", async (_event, url) => probeUrl(url));
  handle$1("chooseDestinationFolder", async (_event, defaultPath) => {
    const window = getWindow2();
    if (!window) return null;
    const result = await electron.dialog.showOpenDialog(window, {
      defaultPath,
      properties: ["openDirectory", "createDirectory"]
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });
  handle$1("chooseTorrentFile", async () => {
    const window = getWindow2();
    if (!window) return null;
    const result = await electron.dialog.showOpenDialog(window, {
      properties: ["openFile"],
      filters: [{ name: "Torrent", extensions: ["torrent"] }]
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });
  handle$1("pendingLinks", async () => pendingLinks());
  handle$1("resumeFromLink", async (_event, linkId, downloadId) => {
    const link = pendingLink(linkId);
    if (link?.probe?.kind !== "http") throw new Error("That download is no longer waiting.");
    await manager.relink(downloadId, link.probe.finalUrl, {
      probe: link.probe,
      browser: link.browser
    });
    releaseLink(linkId);
  });
  handle$1("dismissLink", async (_event, id) => releaseLink(id));
  handle$1("readClipboardText", async () => electron.clipboard.readText());
  handle$1("revealDownload", async (_event, id) => manager.reveal(id));
  handle$1("openDownload", async (_event, id) => manager.open(id));
  handle$1("startDownload", async (_event, request, linkId) => {
    const browser = linkId === void 0 ? void 0 : pendingLink(linkId)?.browser;
    const id = await manager.start(
      browser && request.kind === "http" ? { ...request, browser } : request
    );
    if (linkId !== void 0) releaseLink(linkId);
    return id;
  });
  handle$1("listDownloads", async () => manager.listDownloads());
  handle$1("listHistory", async () => listHistory());
  handle$1("clearHistory", async () => manager.clearHistory());
  handle$1("networkUsage", async () => manager.limits.usedByPeriod());
  handle$1("resetNetworkUsage", async (_event, id) => manager.resetNetworkUsage(id));
  handle$1("freeSpace", async (_event, dir) => freeSpace(dir));
  handle$1("torrentFiles", async (_event, id) => manager.torrentFiles(id));
  handle$1(
    "chooseTorrentFiles",
    async (_event, id, selected) => manager.chooseTorrentFiles(id, selected)
  );
  handle$1("pauseDownload", async (_event, id) => {
    await manager.pause(id);
  });
  handle$1("resumeDownload", async (_event, id) => {
    manager.resume(id);
  });
  handle$1("relinkDownload", async (_event, id, url) => manager.relink(id, url));
  handle$1("setDownloadNetwork", async (_event, id, networkId, enabled) => {
    await manager.setNetworkEnabled(id, networkId, enabled);
  });
  handle$1("cancelDownload", async (_event, id) => manager.cancel(id));
  handle$1(
    "removeDownload",
    async (_event, id, options) => manager.remove(id, options?.trashFile === true)
  );
  handle$1("updateState", () => updateState());
  handle$1("showUpdateMenu", () => showUpdateMenu());
  return manager;
}
const BRIDGE_PORTS = [19288, 19289, 19290];
const BRIDGE_API = 1;
const BRIDGE_DEADLINE_MS = 8e3;
const MAX_BODY_BYTES = 64 * 1024;
const HANDOFF_MS = 15e3;
const EXTENSION_ORIGIN = /^(chrome|moz)-extension:\/\/[a-z0-9-]+$/i;
let host = null;
let listeningOn = null;
const handoffs = /* @__PURE__ */ new Map();
let extensionUsed = false;
function keepsRunningForBrowser() {
  return listeningOn !== null && extensionUsed;
}
async function startBridge(bridgeHost) {
  host = bridgeHost;
  extensionUsed = (await loadSettings()).browserExtensionUsed === true;
  for (const port of BRIDGE_PORTS) {
    const server = node_http.createServer(
      (req, res) => void handle(req, res, port).catch(() => end(res, 500))
    );
    const listened = await new Promise((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => resolve(true));
    });
    if (listened) {
      listeningOn = port;
      return;
    }
  }
  console.error(`[vynqora] browser bridge: ports ${BRIDGE_PORTS.join(", ")} are all taken`);
}
function end(res, code, headers = {}) {
  if (!res.headersSent) res.writeHead(code, headers);
  res.end();
}
function json(res, code, headers, body) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(code, { ...headers, "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}
async function handle(req, res, port) {
  const origin = req.headers.origin;
  const local = req.headers.host === `127.0.0.1:${port}` || req.headers.host === `localhost:${port}`;
  if (!local || origin && !EXTENSION_ORIGIN.test(origin)) {
    return end(res, 403);
  }
  const cors = origin ? {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST",
    Vary: "Origin"
  } : {};
  if (req.method === "OPTIONS") return end(res, 204, cors);
  const path2 = new URL(req.url ?? "/", "http://local").pathname;
  if (req.method === "POST" && !/^application\/json\b/i.test(req.headers["content-type"] ?? "")) {
    return end(res, 415, cors);
  }
  if (req.method === "GET" && path2 === "/ping") {
    noteExtension();
    return json(res, 200, cors, {
      app: "plexo",
      version: electron.app.getVersion(),
      api: BRIDGE_API
    });
  }
  if (req.method === "POST" && path2 === "/add") {
    const request = addRequestFrom(await readJson(req));
    if (!request) return end(res, 400, cors);
    noteExtension();
    return add(request, res, cors);
  }
  if (req.method === "POST" && path2 === "/confirm") {
    const body = await readJson(req);
    const token = typeof body === "object" && body !== null ? body.token : null;
    const offer2 = typeof token === "string" ? handoffs.get(token) : void 0;
    if (!host || !offer2 || typeof token !== "string") return end(res, 410, cors);
    handoffs.delete(token);
    host.offer(offer2);
    return json(res, 200, cors, {});
  }
  end(res, 404, cors);
}
function noteExtension() {
  if (extensionUsed) return;
  extensionUsed = true;
  void saveSettings({ browserExtensionUsed: true }).catch(() => {
  });
}
async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf-8"));
  } catch {
    return null;
  }
}
function addRequestFrom(body) {
  if (typeof body !== "object" || body === null) return null;
  const { url, browser, pageUrl, minBytes, fileName } = body;
  if (typeof url !== "string" || url.length > 8192 || !/^(https?:\/\/|magnet:\?)/i.test(url)) {
    return null;
  }
  const context = browser === void 0 ? void 0 : browserContextFrom(browser);
  if (context === null) return null;
  if (pageUrl !== void 0 && !(typeof pageUrl === "string" && /^https?:\/\//i.test(pageUrl))) {
    return null;
  }
  if (minBytes !== void 0 && !Number.isSafeInteger(minBytes)) return null;
  if (fileName !== void 0 && // eslint-disable-next-line no-control-regex -- a name, never a path or a control character
  !(typeof fileName === "string" && /^[^\x00-\x1f\x7f/\\]{1,255}$/.test(fileName))) {
    return null;
  }
  return {
    url,
    browser: context,
    pageUrl,
    minBytes,
    fileName
  };
}
async function checked(request, gone) {
  let timer;
  try {
    return await Promise.race([
      probeUrl(request.url, request.browser),
      new Promise((resolve) => {
        timer = setTimeout(resolve, BRIDGE_DEADLINE_MS, "The server took too long to answer.");
      }),
      gone.then(() => "gone")
    ]);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    clearTimeout(timer);
  }
}
async function add(request, res, cors) {
  if (!host) return end(res, 503, cors);
  const keep = (reason) => json(res, 422, cors, { reason });
  const hold = (offer2) => {
    const token = node_crypto.randomUUID();
    handoffs.set(token, offer2);
    setTimeout(() => handoffs.delete(token), HANDOFF_MS).unref();
    json(res, 200, cors, { token });
  };
  if (/^magnet:/i.test(request.url)) return hold({ url: request.url });
  const gone = new Promise(
    (resolve) => res.once("close", () => !res.writableFinished && resolve())
  );
  const checkedProbe = await checked(request, gone);
  const probe = typeof checkedProbe !== "string" && checkedProbe.kind === "http" && request.fileName ? { ...checkedProbe, suggestedFileName: request.fileName } : checkedProbe;
  if (res.writableEnded || res.destroyed) return;
  if (typeof probe === "string") return keep(probe);
  if (probe.kind === "http" && request.minBytes !== void 0 && probe.totalBytes !== null && probe.totalBytes < request.minBytes) {
    return keep("smaller than the minimum size");
  }
  hold({
    url: request.url,
    probe,
    browser: request.browser,
    from: request.browser?.name,
    signedInTo: signedInTo(request, probe),
    resumes: probe.kind === "http" ? host.manager.failedMatch(probe) : void 0
  });
}
function signedInTo(request, probe) {
  const browser = request.browser;
  const fileUrl = new URL(probe.finalUrl);
  if (!browser || !requestHeaders(fileUrl, browser)["Cookie"]) return void 0;
  return new URL(request.pageUrl ?? browser.referer ?? fileUrl).hostname;
}
electron.app.setName("Vynqora");
if (testKnobs.userDataDir) electron.app.setPath("userData", testKnobs.userDataDir);
if (!electron.app.requestSingleInstanceLock()) electron.app.exit(0);
let mainWindow = null;
let downloadManager = null;
let quitAfterSuspending = false;
let tray = null;
function ensureWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  return mainWindow;
}
function offer(candidate) {
  const link = acceptedLink(candidate);
  if (!link) return;
  offerLink({ url: link }, electron.app.isReady() ? ensureWindow() : null);
}
electron.app.on("second-instance", (_event, argv) => {
  const link = linkFromArgs(argv);
  if (link) return offer(link);
  bringForward(ensureWindow());
});
electron.app.on("open-url", (event, url) => {
  event.preventDefault();
  offer(url);
});
electron.app.on("open-file", (event, path2) => {
  event.preventDefault();
  offer(path2);
});
const launchLink = linkFromArgs(process.argv);
if (launchLink) offer(launchLink);
function titleBarOverlay() {
  const dark = electron.nativeTheme.shouldUseDarkColors;
  return {
    color: dark ? "#07080b" : "#ffffff",
    symbolColor: dark ? "#f8fafc" : "#0f172a",
    height: 44
  };
}
function createWindow() {
  mainWindow = new electron.BrowserWindow({
    width: 760,
    height: 640,
    minWidth: 720,
    // Room under the download screen's pinned block grid for a network row and a few of its rows.
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    title: "Vynqora",
    // Matches the renderer's dark-mode background so a live window resize
    // (which briefly exposes the raw window background) doesn't flash white.
    backgroundColor: electron.nativeTheme.shouldUseDarkColors ? "#000000" : "#f6f8fb",
    ...process.platform !== "darwin" ? { icon } : {},
    // One title bar on every OS: the renderer's own strip (see TitleBar.tsx), with the OS's
    // window controls over it — macOS's traffic lights, or the minimize/maximize/close that
    // Windows and Linux draw over the strip's right end.
    titleBarStyle: "hidden",
    ...process.platform === "darwin" ? (
      // Center the 14px native buttons in the renderer’s 32px macOS title bar.
      { trafficLightPosition: { x: 16, y: 9 } }
    ) : { titleBarOverlay: titleBarOverlay() },
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      // A hidden e2e window would otherwise have its timers throttled.
      backgroundThrottling: !testKnobs.hideWindow
    }
  });
  mainWindow.on("ready-to-show", () => {
    if (!testKnobs.hideWindow) mainWindow?.show();
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (/^https?:/i.test(details.url)) void electron.shell.openExternal(details.url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("context-menu", (_, { isEditable, selectionText, editFlags }) => {
    const template = isEditable ? [
      { role: "cut", enabled: editFlags.canCut },
      { role: "copy", enabled: editFlags.canCopy },
      { role: "paste", enabled: editFlags.canPaste },
      { type: "separator" },
      { role: "selectAll", enabled: editFlags.canSelectAll }
    ] : selectionText.trim() ? [{ role: "copy" }] : [];
    if (template.length) electron.Menu.buildFromTemplate(template).popup();
  });
  if (utils.is.dev && process.env["ELECTRON_RENDERER_URL"]) {
    mainWindow.loadURL(process.env["ELECTRON_RENDERER_URL"]);
  } else {
    mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}
electron.app.whenReady().then(async () => {
  utils.electronApp.setAppUserModelId("com.vynqora.app");
  await migrateLegacyNetworkPreferences().catch(
    (error) => console.error("[vynqora] failed to migrate network-preferences.json", error)
  );
  electron.app.setAboutPanelOptions({
    credits: "Vynqora — Parallel Network Download Accelerator.\nRedesigned by Raj Dalvi."
  });
  electron.nativeTheme.themeSource = await loadThemeSource();
  electron.app.on("browser-window-created", (_, window) => {
    utils.optimizer.watchWindowShortcuts(window);
  });
  downloadManager = registerIpcHandlers(() => mainWindow);
  void startBridge({
    manager: downloadManager,
    offer: (link) => offerLink(link, ensureWindow())
  }).catch((error) => console.error("[vynqora] browser bridge failed to start", error));
  if (electron.app.isPackaged) electron.app.setAsDefaultProtocolClient("vynqora");
  electron.nativeTheme.on("updated", () => {
    mainWindow?.setBackgroundColor(electron.nativeTheme.shouldUseDarkColors ? "#000000" : "#f6f8fb");
    if (process.platform !== "darwin") mainWindow?.setTitleBarOverlay(titleBarOverlay());
  });
  createWindow();
  if (testKnobs.hideWindow) electron.app.dock?.hide();
  startUpdater(() => mainWindow, (await loadSettings()).autoUpdate !== false);
  electron.app.on("activate", function() {
    if (electron.BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
electron.app.on("before-quit", (event) => {
  if (quitAfterSuspending || !downloadManager) return;
  event.preventDefault();
  const forceQuitTimeout = setTimeout(() => {
    electron.app.exit(0);
  }, 3e3);
  void downloadManager.suspendAll().finally(() => {
    clearTimeout(forceQuitTimeout);
    quitAfterSuspending = true;
    electron.app.exit(0);
  });
});
electron.app.on("window-all-closed", () => {
  if (process.platform === "darwin") return;
  if (!keepsRunningForBrowser()) return electron.app.quit();
  if (tray) return;
  tray = new electron.Tray(electron.nativeImage.createFromPath(icon).resize({ width: 16, height: 16 }));
  tray.setToolTip("Vynqora");
  tray.on("click", () => bringForward(ensureWindow()));
  tray.setContextMenu(
    electron.Menu.buildFromTemplate([
      { label: "Open Vynqora", click: () => bringForward(ensureWindow()) },
      { type: "separator" },
      { label: "Quit Vynqora", click: () => electron.app.quit() }
    ])
  );
});
