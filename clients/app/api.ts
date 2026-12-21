// The Paperduck REST API (docs/api.md): types, client-side checks that mirror the
// server's validation, and a small client. No UI code lives here, so it is tested
// on its own (api.test.ts).

export type Category = "grain" | "protein" | "vegetable" | "fruit" | "dairy" | "oil" | "other";

export const CATEGORIES: { value: Category; title: string }[] = [
  { value: "vegetable", title: "蔬菜" },
  { value: "protein", title: "蛋白质" },
  { value: "grain", title: "谷薯主食" },
  { value: "fruit", title: "水果" },
  { value: "dairy", title: "乳制品" },
  { value: "oil", title: "油脂" },
  { value: "other", title: "其他" },
];

export function categoryTitle(value: string): string {
  return CATEGORIES.find((c) => c.value === value)?.title ?? "其他";
}

export type MealSlot = "breakfast" | "lunch" | "dinner" | "snack";

export const MEAL_SLOTS: { value: MealSlot; title: string }[] = [
  { value: "breakfast", title: "早餐" },
  { value: "lunch", title: "午餐" },
  { value: "dinner", title: "晚餐" },
  { value: "snack", title: "加餐" },
];

export function mealSlotTitle(value: string): string {
  return MEAL_SLOTS.find((s) => s.value === value)?.title ?? "加餐";
}

export type DisplayModule = "ingredients" | "chores" | "meals";

export const DISPLAY_MODULES: { value: DisplayModule; title: string }[] = [
  { value: "ingredients", title: "冰箱食材" },
  { value: "chores", title: "家庭待办" },
  { value: "meals", title: "朴素一餐" },
];

export const DEFAULT_MODULES: DisplayModule[] = ["ingredients", "chores", "meals"];

export interface DisplayConfig {
  title: string;
  refresh_seconds: number;
  expiring_days: number;
  modules?: DisplayModule[];
}

export interface Ingredient {
  id: string;
  name: string;
  category: Category;
  quantity: number;
  unit: string;
  purchased_on: string;
  expires_on: string;
  location: string;
  version: number;
}

export interface Chore {
  id: string;
  title: string;
  assignee: string;
  due_on: string;
  completed: boolean;
  version: number;
}

export interface Meal {
  id: string;
  meal_date: string;
  slot: MealSlot;
  dishes: string;
  note: string;
  version: number;
}

export interface Device {
  id: string;
  name: string;
  width: number;
  height: number;
  config_override: string | null;
  last_seen: string | null;
  created_at: string;
}

export interface Snapshot {
  date: string;
  config: DisplayConfig;
  ingredients: Ingredient[];
  chores: Chore[];
  meals?: Meal[];
}

/** What an editor submits: a record without its id; `version` is required to update. */
export type IngredientInput = Omit<Ingredient, "id" | "version"> & { version?: number };
export type ChoreInput = Omit<Chore, "id" | "version"> & { version?: number };
export type MealInput = Omit<Meal, "id" | "version"> & { version?: number };

/** A failed request. `code` is the server's error code or one of the client's own. */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

// --- Validation, mirroring src/models.rs so most mistakes never reach the server.

const CONTROL = /[\u0000-\u001f\u007f]/;

function checkText(value: string, field: string, max: number): string | null {
  const trimmed = value.trim();
  if (!trimmed) return `${field}不能为空`;
  if ([...trimmed].length > max) return `${field}最多 ${max} 个字`;
  if (CONTROL.test(trimmed)) return `${field}包含不可见控制字符`;
  return null;
}

function checkOptionalText(value: string, field: string, max: number): string | null {
  const trimmed = value.trim();
  if ([...trimmed].length > max) return `${field}最多 ${max} 个字`;
  if (CONTROL.test(trimmed)) return `${field}包含不可见控制字符`;
  return null;
}

/** Whether `value` is a real calendar date in strict YYYY-MM-DD form, 2000–2100. */
export function isDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 2000 || year > 2100) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function validateIngredient(input: IngredientInput): string | null {
  return (
    checkText(input.name, "名称", 40) ??
    (CATEGORIES.some((c) => c.value === input.category) ? null : "请选择营养分类") ??
    (Number.isFinite(input.quantity) && input.quantity > 0 && input.quantity <= 1_000_000
      ? null
      : "数量须大于 0 且不超过 1000000") ??
    checkText(input.unit, "单位", 8) ??
    checkText(input.location, "存放位置", 20) ??
    (isDate(input.purchased_on) ? null : "购入日期格式应为 YYYY-MM-DD") ??
    (isDate(input.expires_on) ? null : "到期日期格式应为 YYYY-MM-DD") ??
    (input.expires_on >= input.purchased_on ? null : "到期日不能早于购入日")
  );
}

export function validateChore(input: ChoreInput): string | null {
  return (
    checkText(input.title, "待办事项", 60) ??
    checkText(input.assignee, "负责人", 20) ??
    (isDate(input.due_on) ? null : "截止日期格式应为 YYYY-MM-DD")
  );
}

export function validateMeal(input: MealInput): string | null {
  return (
    (isDate(input.meal_date) ? null : "餐食日期格式应为 YYYY-MM-DD") ??
    (MEAL_SLOTS.some((s) => s.value === input.slot) ? null : "请选择餐次") ??
    checkText(input.dishes, "菜品内容", 80) ??
    checkOptionalText(input.note, "备注", 60)
  );
}

export function validateDisplayConfig(config: DisplayConfig): string | null {
  const mods = config.modules ?? DEFAULT_MODULES;
  const validMods =
    mods.length >= 1 &&
    mods.length <= DEFAULT_MODULES.length &&
    new Set(mods).size === mods.length &&
    mods.every((m) => DISPLAY_MODULES.some((d) => d.value === m));
  return (
    checkText(config.title, "看板标题", 32) ??
    (Number.isInteger(config.refresh_seconds) && config.refresh_seconds >= 60 && config.refresh_seconds <= 86400
      ? null
      : "刷新间隔须为 60–86400 秒") ??
    (Number.isInteger(config.expiring_days) && config.expiring_days >= 0 && config.expiring_days <= 14
      ? null
      : "临期提醒天数须为 0–14 天") ??
    (validMods ? null : "至少选择一个 Kindle 渲染模块")
  );
}

/** Normalizes a server root address, or returns null when it is not `http(s)://host[:port]`. */
export function normalizeBaseUrl(value: string): string | null {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed) || /[\s\\]/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    if (!url.hostname || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

// --- Dates as the dashboard shows them.

/** Days from `today` to `date`, both YYYY-MM-DD (negative when `date` is past). */
export function daysBetween(today: string, date: string): number {
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

export type Freshness = "expired" | "today" | "expiring" | "fresh";

export function freshness(item: Pick<Ingredient, "expires_on">, today: string, expiringDays: number): Freshness {
  const days = daysBetween(today, item.expires_on);
  if (days < 0) return "expired";
  if (days === 0) return "today";
  if (days <= expiringDays) return "expiring";
  return "fresh";
}

// --- The client.

export interface Connection {
  baseUrl: string;
  token: string;
}

const STATUS_MESSAGES: Record<number, string> = {
  401: "管理令牌无效，请检查后重新连接",
  404: "记录不存在，可能已被其他成员删除，请刷新",
  409: "内容已被其他成员修改，请刷新后重新编辑",
  413: "提交内容过大",
};

export class PaperduckApi {
  readonly connection: Connection;
  constructor(connection: Connection) {
    this.connection = connection;
  }

  private async request<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.connection.baseUrl}/api${path}`, {
        method: init.method ?? "GET",
        headers: {
          Authorization: `Bearer ${this.connection.token}`,
          ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: init.signal,
      });
    } catch (error) {
      if ((error as { name?: string })?.name === "AbortError") throw error;
      throw new ApiError("network", "无法连接服务，请检查地址、网络，以及服务是否在线");
    }
    if (response.status === 204) return undefined as T;
    if (!response.ok) {
      let serverMessage: string | undefined;
      let code = `http_${response.status}`;
      try {
        const body = (await response.json()) as { error?: { code?: string; message?: string } };
        serverMessage = body.error?.message;
        code = body.error?.code ?? code;
      } catch {
        // Not every framework error is JSON (docs/api.md); fall back to the status.
      }
      const message = STATUS_MESSAGES[response.status] ?? serverMessage ?? `请求失败：HTTP ${response.status}`;
      throw new ApiError(code, response.status === 400 && serverMessage ? serverMessage : message, response.status);
    }
    return (await response.json()) as T;
  }

  dashboard(signal?: AbortSignal): Promise<Snapshot> {
    return this.request<Snapshot>("/dashboard", { signal });
  }

  devices(signal?: AbortSignal): Promise<Device[]> {
    return this.request<Device[]>("/devices", { signal });
  }

  saveIngredient(id: string | null, input: IngredientInput): Promise<{ id?: string; version: number }> {
    return this.request(id ? `/ingredients/${encodeURIComponent(id)}` : "/ingredients", {
      method: id ? "PUT" : "POST",
      body: input,
    });
  }

  deleteIngredient(item: Pick<Ingredient, "id" | "version">): Promise<void> {
    return this.request(`/ingredients/${encodeURIComponent(item.id)}?version=${item.version}`, { method: "DELETE" });
  }

  clearIngredients(): Promise<{ deleted: number }> {
    return this.request("/ingredients", { method: "DELETE" });
  }

  saveChore(id: string | null, input: ChoreInput): Promise<{ id?: string; version: number }> {
    return this.request(id ? `/chores/${encodeURIComponent(id)}` : "/chores", {
      method: id ? "PUT" : "POST",
      body: input,
    });
  }

  deleteChore(item: Pick<Chore, "id" | "version">): Promise<void> {
    return this.request(`/chores/${encodeURIComponent(item.id)}?version=${item.version}`, { method: "DELETE" });
  }

  clearChores(): Promise<{ deleted: number }> {
    return this.request("/chores", { method: "DELETE" });
  }

  saveMeal(id: string | null, input: MealInput): Promise<{ id?: string; version: number }> {
    return this.request(id ? `/meals/${encodeURIComponent(id)}` : "/meals", {
      method: id ? "PUT" : "POST",
      body: input,
    });
  }

  deleteMeal(item: Pick<Meal, "id" | "version">): Promise<void> {
    return this.request(`/meals/${encodeURIComponent(item.id)}?version=${item.version}`, { method: "DELETE" });
  }

  clearMeals(): Promise<{ deleted: number }> {
    return this.request("/meals", { method: "DELETE" });
  }

  saveConfig(deviceId: string | null, config: DisplayConfig): Promise<DisplayConfig> {
    return this.request(deviceId ? `/devices/${encodeURIComponent(deviceId)}/config` : "/config", {
      method: "PUT",
      body: config,
    });
  }

  resetDeviceConfig(deviceId: string): Promise<void> {
    return this.request(`/devices/${encodeURIComponent(deviceId)}/config`, { method: "DELETE" });
  }

  refreshAllDevices(): Promise<{ devices: number; waiting: number }> {
    return this.request("/devices/refresh", { method: "POST" });
  }

  refreshDevice(deviceId: string): Promise<{ id: string; nonce: number; waiting: number }> {
    return this.request(`/devices/${encodeURIComponent(deviceId)}/refresh`, { method: "POST" });
  }
}
