// The app's state: its signals stay private here, pages read them through the
// accessors and change them through the functions below.
import { batch, signal, Storage } from "nsh";
import { browserServer } from "./environment";
import {
  ApiError,
  type Chore,
  type ChoreInput,
  type Ingredient,
  type IngredientInput,
  normalizeBaseUrl,
  PaperduckApi,
  type Snapshot,
  validateChore,
  validateIngredient,
} from "./api";

const BASE_URL_KEY = "paperduck.baseUrl";

export type NoticeKind = "info" | "error";
export interface Notice {
  kind: NoticeKind;
  text: string;
}

const api = signal<PaperduckApi | null>(null);
const snapshot = signal<Snapshot | null>(null);
const busy = signal(false);
const notice = signal<Notice | null>(null);
const savedBaseUrl = signal("");

/** The current dashboard snapshot, null until connected. */
export const currentSnapshot = () => snapshot();
/** Whether the app holds a working connection. */
export const connected = () => api() !== null && snapshot() !== null;
/** Whether a request the user started is running (buttons disable while it is). */
export const isBusy = () => busy();
/** The latest message for the user. */
export const currentNotice = () => notice();
/** The server address remembered from the last successful connection. */
export const rememberedBaseUrl = () => savedBaseUrl();

let noticeTimer: ReturnType<typeof setTimeout> | undefined;

/** Shows a message; info messages fade after a few seconds, errors stay until replaced. */
export function showNotice(kind: NoticeKind, text: string) {
  if (noticeTimer) clearTimeout(noticeTimer);
  notice.set({ kind, text });
  if (kind === "info") noticeTimer = setTimeout(() => notice.set(null), 3000);
}

export function dismissNotice() {
  if (noticeTimer) clearTimeout(noticeTimer);
  notice.set(null);
}

function messageOf(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

/** Loads the remembered server address. The token is never stored. */
export async function restore() {
  const origin = browserServer();
  if (origin) {
    savedBaseUrl.set(origin);
    return;
  }
  try {
    savedBaseUrl.set((await Storage.getItem(BASE_URL_KEY)) ?? "");
  } catch {
    // Storage unavailable: the user types the address again.
  }
}

// Each load carries a revision; an older response never replaces a newer one.
let revision = 0;

async function load(client: PaperduckApi) {
  const mine = ++revision;
  const next = await client.dashboard();
  if (mine === revision && api() === client) snapshot.set(next);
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

export function connect(baseUrlText: string, tokenText: string): Promise<boolean> {
  return run(async () => {
    const baseUrl = normalizeBaseUrl(baseUrlText);
    if (!baseUrl) throw new ApiError("invalid", "请输入完整的服务根地址，例如 http://192.168.1.10:3000（不含路径）");
    const origin = browserServer();
    if (origin && baseUrl !== origin) {
      throw new ApiError("invalid", "Web 客户端须连接当前网站的服务地址；请从家庭服务的 /app/ 打开");
    }
    const token = tokenText.trim();
    if (!token) throw new ApiError("invalid", "请输入家庭管理令牌");
    const client = new PaperduckApi({ baseUrl, token });
    const first = await client.dashboard();
    batch(() => {
      api.set(client);
      snapshot.set(first);
      savedBaseUrl.set(baseUrl);
    });
    dismissNotice();
    Storage.setItem(BASE_URL_KEY, baseUrl).catch(() => {});
  });
}

/** Forgets the token and every loaded record. */
export function disconnect() {
  revision++;
  batch(() => {
    api.set(null);
    snapshot.set(null);
  });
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
