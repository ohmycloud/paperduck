// The app's state: its signals stay private here, pages read them through the
// accessors and change them through the functions below.
import { batch, signal, Storage } from "nsh";
import { browserServer } from "./environment";
import {
  ApiError,
  type Chore,
  type ChoreInput,
  type Device,
  type DisplayConfig,
  type Ingredient,
  type IngredientInput,
  type Meal,
  type MealInput,
  normalizeBaseUrl,
  PaperduckApi,
  type Snapshot,
  validateChore,
  validateDisplayConfig,
  validateIngredient,
  validateMeal,
} from "./api";

const BASE_URL_KEY = "paperduck.baseUrl";
const TOKEN_KEY = "paperduck.token";

export type NoticeKind = "info" | "error";
export interface Notice {
  kind: NoticeKind;
  text: string;
}

const api = signal<PaperduckApi | null>(null);
const snapshot = signal<Snapshot | null>(null);
const devices = signal<Device[]>([]);
const busy = signal(false);
const notice = signal<Notice | null>(null);
const savedBaseUrl = signal("");
const savedToken = signal("");

/** The current dashboard snapshot, null until connected. */
export const currentSnapshot = () => snapshot();
/** The household's registered e-ink devices. */
export const currentDevices = () => devices();
/** Whether the app holds a working connection. */
export const connected = () => api() !== null && snapshot() !== null;
/** Whether a request the user started is running (buttons disable while it is). */
export const isBusy = () => busy();
/** The latest message for the user. */
export const currentNotice = () => notice();
/** The server address remembered from the last successful connection. */
export const rememberedBaseUrl = () => savedBaseUrl();
/** The remembered admin token if the user opted in to "记住令牌". */
export const rememberedToken = () => savedToken();

let noticeTimer: ReturnType<typeof setTimeout> | undefined;

/** Shows a message; info messages fade after a few seconds, errors stay until replaced. */
export function showNotice(kind: NoticeKind, text: string) {
  if (noticeTimer) clearTimeout(noticeTimer);
  notice.set({ kind, text });
  if (kind === "info") noticeTimer = setTimeout(() => notice.set(null), 3500);
}

export function dismissNotice() {
  if (noticeTimer) clearTimeout(noticeTimer);
  notice.set(null);
}

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

/** Loads the remembered server address and optional remembered token; auto-connects when both exist. */
export async function restore() {
  const origin = browserServer();
  let url = origin ?? "";
  let token = "";
  try {
    if (!url) url = (await Storage.getItem(BASE_URL_KEY)) ?? "";
    token = (await Storage.getItem(TOKEN_KEY)) ?? "";
  } catch {
    // Storage unavailable: the user types the address and token manually.
  }
  batch(() => {
    savedBaseUrl.set(url);
    savedToken.set(token);
  });
  if (url && token && !api()) {
    const ok = await connect(url, token, true);
    if (!ok) {
      savedToken.set("");
      Storage.removeItem(TOKEN_KEY).catch(() => {});
    }
  }
}

// Each load carries a revision; an older response never replaces a newer one.
let revision = 0;

async function fetchDevicesSafe(client: PaperduckApi): Promise<Device[]> {
  try {
    return await client.devices();
  } catch {
    return [];
  }
}

async function load(client: PaperduckApi) {
  const mine = ++revision;
  const [next, nextDevices] = await Promise.all([client.dashboard(), fetchDevicesSafe(client)]);
  if (mine === revision && api() === client) {
    batch(() => {
      snapshot.set(next);
      devices.set(nextDevices);
    });
  }
}

/** Runs one user action at a time, reporting its failure as a notice. Returns whether it succeeded. */
async function run(task: () => Promise<void>): Promise<boolean> {
  if (busy()) return false;
  busy.set(true);
  try {
    await task();
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401 && api()) {
      disconnect();
    } else if (error instanceof ApiError && (error.status === 409 || error.status === 404)) {
      const client = api();
      if (client) await load(client).catch(() => {});
    }
    showNotice("error", messageOf(error));
    return false;
  } finally {
    busy.set(false);
  }
}

export function connect(baseUrlText: string, tokenText: string, remember = false): Promise<boolean> {
  return run(async () => {
    const baseUrl = normalizeBaseUrl(baseUrlText);
    if (!baseUrl) throw new ApiError("invalid", "请输入完整的服务根地址，例如 http://192.168.1.1:3000（不含路径）");
    const origin = browserServer();
    if (origin && baseUrl !== origin) {
      throw new ApiError("invalid", "Web 客户端须连接当前网站的服务地址；请从家庭服务的 /app/ 打开");
    }
    const token = tokenText.trim();
    if (!token) throw new ApiError("invalid", "请输入令牌");
    const client = new PaperduckApi({ baseUrl, token });
    const [first, firstDevices] = await Promise.all([client.dashboard(), fetchDevicesSafe(client)]);
    batch(() => {
      api.set(client);
      snapshot.set(first);
      devices.set(firstDevices);
      savedBaseUrl.set(baseUrl);
      savedToken.set(remember ? token : "");
    });
    dismissNotice();
    Storage.setItem(BASE_URL_KEY, baseUrl).catch(() => {});
    if (remember) {
      Storage.setItem(TOKEN_KEY, token).catch(() => {});
    } else {
      Storage.removeItem(TOKEN_KEY).catch(() => {});
    }
  });
}

/** Forgets the token (including remembered token) and every loaded record. */
export function disconnect() {
  revision++;
  batch(() => {
    api.set(null);
    snapshot.set(null);
    devices.set([]);
    savedToken.set("");
  });
  Storage.removeItem(TOKEN_KEY).catch(() => {});
}

export function refresh(): Promise<boolean> {
  return run(async () => {
    const client = api();
    if (client) await load(client);
  });
}

function requireClient(): PaperduckApi {
  const client = api();
  if (!client) throw new ApiError("disconnected", "尚未连接服务");
  return client;
}

function trimIngredient(input: IngredientInput): IngredientInput {
  return {
    ...input,
    name: input.name.trim(),
    unit: input.unit.trim(),
    location: input.location.trim(),
  };
}

export function saveIngredient(id: string | null, input: IngredientInput): Promise<boolean> {
  return run(async () => {
    const body = trimIngredient(input);
    const invalid = validateIngredient(body);
    if (invalid) throw new ApiError("invalid", invalid);
    const client = requireClient();
    await client.saveIngredient(id, body);
    await load(client);
    showNotice("info", id ? "食材已更新" : "食材已添加");
  });
}

export function removeIngredient(item: Ingredient): Promise<boolean> {
  return run(async () => {
    const client = requireClient();
    await client.deleteIngredient(item);
    await load(client);
    showNotice("info", `已移除「${item.name}」`);
  });
}

export function clearIngredients(): Promise<boolean> {
  return run(async () => {
    const client = requireClient();
    const res = await client.clearIngredients();
    await load(client);
    showNotice("info", `已清空 ${res.deleted} 条食材`);
  });
}

function choreBody(chore: Chore, completed: boolean): ChoreInput {
  return { title: chore.title, assignee: chore.assignee, due_on: chore.due_on, completed, version: chore.version };
}

export function saveChore(id: string | null, input: ChoreInput): Promise<boolean> {
  return run(async () => {
    const body: ChoreInput = { ...input, title: input.title.trim(), assignee: input.assignee.trim() };
    const invalid = validateChore(body);
    if (invalid) throw new ApiError("invalid", invalid);
    const client = requireClient();
    await client.saveChore(id, body);
    await load(client);
    showNotice("info", id ? "待办已更新" : "待办已添加");
  });
}

export function toggleChore(chore: Chore): Promise<boolean> {
  return run(async () => {
    const client = requireClient();
    // PUT replaces the whole record (docs/api.md), so every field is sent with the new state.
    await client.saveChore(chore.id, choreBody(chore, !chore.completed));
    await load(client);
  });
}

export function removeChore(chore: Chore): Promise<boolean> {
  return run(async () => {
    const client = requireClient();
    await client.deleteChore(chore);
    await load(client);
    showNotice("info", `已删除「${chore.title}」`);
  });
}

export function clearChores(): Promise<boolean> {
  return run(async () => {
    const client = requireClient();
    const res = await client.clearChores();
    await load(client);
    showNotice("info", `已清空 ${res.deleted} 条家庭待办`);
  });
}

export function saveMeal(id: string | null, input: MealInput): Promise<boolean> {
  return run(async () => {
    const body: MealInput = { ...input, dishes: input.dishes.trim(), note: input.note.trim() };
    const invalid = validateMeal(body);
    if (invalid) throw new ApiError("invalid", invalid);
    const client = requireClient();
    await client.saveMeal(id, body);
    await load(client);
    showNotice("info", id ? "餐食已更新" : "餐食已添加");
  });
}

export function removeMeal(meal: Meal): Promise<boolean> {
  return run(async () => {
    const client = requireClient();
    await client.deleteMeal(meal);
    await load(client);
    showNotice("info", `已移除「${meal.dishes}」`);
  });
}

export function clearMeals(): Promise<boolean> {
  return run(async () => {
    const client = requireClient();
    const res = await client.clearMeals();
    await load(client);
    showNotice("info", `已清空 ${res.deleted} 条餐食计划`);
  });
}

export function saveDisplayConfig(deviceId: string | null, config: DisplayConfig): Promise<boolean> {
  return run(async () => {
    const body: DisplayConfig = { ...config, title: config.title.trim() };
    const invalid = validateDisplayConfig(body);
    if (invalid) throw new ApiError("invalid", invalid);
    const client = requireClient();
    await client.saveConfig(deviceId, body);
    await load(client);
    showNotice("info", "显示设置已保存");
  });
}

export function resetDisplayConfig(deviceId: string): Promise<boolean> {
  return run(async () => {
    const client = requireClient();
    await client.resetDeviceConfig(deviceId);
    await load(client);
    showNotice("info", "已恢复跟随家庭默认");
  });
}

export function pushScreenRefresh(deviceId?: string): Promise<boolean> {
  return run(async () => {
    const client = requireClient();
    if (deviceId) {
      const res = await client.refreshDevice(deviceId);
      showNotice(
        "info",
        res.waiting > 0 ? "已推送立即刷新，该设备将在 1–2 秒内更新" : "已更新该设备缓存，下次联网时将立即刷新",
      );
      return;
    }
    const res = await client.refreshAllDevices();
    if (res.devices === 0) {
      showNotice("error", "尚未注册墨水屏设备");
    } else if (res.waiting > 0) {
      showNotice("info", "已推送立即刷新，Kindle 将在 1–2 秒内更新");
    } else {
      showNotice("info", "已更新画面缓存，Kindle 下次联网时将立即刷新");
    }
  });
}
