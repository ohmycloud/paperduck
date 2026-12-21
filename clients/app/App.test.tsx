import { expect, open, test } from "nsh/test";

const BASE = "http://192.168.1.10:3000";
const TOKEN = "test-admin-token";

interface Ingredient {
  id: string;
  name: string;
  category: string;
  quantity: number;
  unit: string;
  purchased_on: string;
  expires_on: string;
  location: string;
  version: number;
}
interface Chore {
  id: string;
  title: string;
  assignee: string;
  due_on: string;
  completed: boolean;
  version: number;
}
interface Meal {
  id: string;
  meal_date: string;
  slot: "breakfast" | "lunch" | "dinner" | "snack";
  dishes: string;
  note: string;
  version: number;
}
type Request = { method: string; url: string; headers: Record<string, string>; body?: string | null };

/** A stateful stand-in for the Rust server: the endpoints the client uses, with its auth and version checks. */
function fakeServer() {
  let nextId = 1;
  let refreshCount = 0;
  let config = {
    title: "家的日常",
    refresh_seconds: 900,
    expiring_days: 3,
    modules: ["ingredients", "chores", "meals"],
  };
  const ingredients: Ingredient[] = [
    { id: "egg", name: "鸡蛋", category: "protein", quantity: 6, unit: "个", purchased_on: "2026-12-01", expires_on: "2026-12-20", location: "冷藏", version: 1 },
    { id: "milk", name: "牛奶", category: "dairy", quantity: 1, unit: "盒", purchased_on: "2026-12-01", expires_on: "2026-12-07", location: "冷藏", version: 1 },
  ];
  const chores: Chore[] = [{ id: "fridge", title: "清理冰箱", assignee: "大家", due_on: "2026-12-09", completed: false, version: 1 }];
  const meals: Meal[] = [{ id: "lunch1", meal_date: "2026-12-08", slot: "lunch", dishes: "蒜蓉西兰花 · 猪排", note: "少盐", version: 1 }];
  const devices = [{ id: "kindle-1", name: "客厅 Kindle PW3", width: 1072, height: 1448, config_override: null as string | null, last_seen: null, created_at: "2026-12-08T00:00:00Z" }];
  const authorized = (r: Request) => (r.headers["authorization"] ?? r.headers["Authorization"]) === `Bearer ${TOKEN}`;
  const unauthorized = { status: 401, body: { error: { code: "unauthorized", message: "令牌无效" } } };
  const conflict = { status: 409, body: { error: { code: "version_conflict", message: "记录已被修改，请刷新后重试" } } };
  const idOf = (url: string) => decodeURIComponent(url.split("?")[0].split("/").pop()!);
  const versionOf = (url: string) => Number(new URL(url).searchParams.get("version"));
  const routes = {
    [`GET ${BASE}/api/dashboard`]: (r: Request) =>
      authorized(r)
        ? {
            body: {
              date: "2026-12-08",
              config: { ...config, modules: [...config.modules] },
              ingredients: [...ingredients].sort((a, b) => a.expires_on.localeCompare(b.expires_on)),
              chores: [...chores],
              meals: [...meals],
            },
          }
        : unauthorized,
    [`GET ${BASE}/api/devices`]: (r: Request) => (authorized(r) ? { body: [...devices] } : unauthorized),
    [`POST ${BASE}/api/devices/refresh`]: (r: Request) => {
      if (!authorized(r)) return unauthorized;
      refreshCount += 1;
      return { body: { devices: devices.length, waiting: 1 } };
    },
    [`PUT ${BASE}/api/config`]: (r: Request) => {
      if (!authorized(r)) return unauthorized;
      config = JSON.parse(r.body!);
      return { body: config };
    },
    [`PUT ${BASE}/api/devices/*/config`]: (r: Request) => {
      if (!authorized(r)) return unauthorized;
      const dev = devices[0];
      dev.config_override = r.body!;
      return { body: JSON.parse(r.body!) };
    },
    [`POST ${BASE}/api/ingredients`]: (r: Request) => {
      if (!authorized(r)) return unauthorized;
      const id = `new-${nextId++}`;
      ingredients.push({ ...JSON.parse(r.body!), id, version: 1 });
      return { status: 201, body: { id, version: 1 } };
    },
    [`DELETE ${BASE}/api/ingredients`]: (r: Request) => {
      if (!authorized(r)) return unauthorized;
      const deleted = ingredients.splice(0, ingredients.length).length;
      return { body: { deleted } };
    },
    [`PUT ${BASE}/api/ingredients/*`]: (r: Request) => {
      const item = ingredients.find((i) => i.id === idOf(r.url));
      const body = JSON.parse(r.body!);
      if (!item) return { status: 404 };
      if (item.version !== body.version) return conflict;
      Object.assign(item, body, { version: item.version + 1 });
      return { body: { version: item.version } };
    },
    [`DELETE ${BASE}/api/ingredients/*`]: (r: Request) => {
      const at = ingredients.findIndex((i) => i.id === idOf(r.url));
      if (at < 0) return { status: 404 };
      if (ingredients[at].version !== versionOf(r.url)) return conflict;
      ingredients.splice(at, 1);
      return { status: 204 };
    },
    [`POST ${BASE}/api/chores`]: (r: Request) => {
      const id = `chore-${nextId++}`;
      chores.push({ ...JSON.parse(r.body!), id, version: 1 });
      return { status: 201, body: { id, version: 1 } };
    },
    [`DELETE ${BASE}/api/chores`]: (r: Request) => {
      if (!authorized(r)) return unauthorized;
      const deleted = chores.splice(0, chores.length).length;
      return { body: { deleted } };
    },
    [`PUT ${BASE}/api/chores/*`]: (r: Request) => {
      const chore = chores.find((c) => c.id === idOf(r.url));
      const body = JSON.parse(r.body!);
      if (!chore) return { status: 404 };
      if (chore.version !== body.version) return conflict;
      Object.assign(chore, body, { version: chore.version + 1 });
      return { body: { version: chore.version } };
    },
    [`DELETE ${BASE}/api/chores/*`]: (r: Request) => {
      const at = chores.findIndex((c) => c.id === idOf(r.url));
      if (at < 0) return { status: 404 };
      if (chores[at].version !== versionOf(r.url)) return conflict;
      chores.splice(at, 1);
      return { status: 204 };
    },
    [`POST ${BASE}/api/meals`]: (r: Request) => {
      if (!authorized(r)) return unauthorized;
      const id = `meal-${nextId++}`;
      meals.push({ ...JSON.parse(r.body!), id, version: 1 });
      return { status: 201, body: { id, version: 1 } };
    },
    [`DELETE ${BASE}/api/meals`]: (r: Request) => {
      if (!authorized(r)) return unauthorized;
      const deleted = meals.splice(0, meals.length).length;
      return { body: { deleted } };
    },
    [`PUT ${BASE}/api/meals/*`]: (r: Request) => {
      const meal = meals.find((m) => m.id === idOf(r.url));
      const body = JSON.parse(r.body!);
      if (!meal) return { status: 404 };
      if (meal.version !== body.version) return conflict;
      Object.assign(meal, body, { version: meal.version + 1 });
      return { body: { version: meal.version } };
    },
    [`DELETE ${BASE}/api/meals/*`]: (r: Request) => {
      const at = meals.findIndex((m) => m.id === idOf(r.url));
      if (at < 0) return { status: 404 };
      if (meals[at].version !== versionOf(r.url)) return conflict;
      meals.splice(at, 1);
      return { status: 204 };
    },
  };
  return { routes, ingredients, chores, meals, getConfig: () => config, getRefreshCount: () => refreshCount };
}

type Platform = "ios" | "android" | "macos" | "windows" | "linux" | "web";

async function connected(server = fakeServer(), platform: Platform = "ios") {
  const desktop = platform !== "ios" && platform !== "android";
  const app = await open("./App.tsx", {
    network: server.routes,
    platform,
    ...(desktop ? { width: 1024, height: 768 } : {}),
  });
  await app.clear("id:base-url");
  await app.type("id:base-url", `${BASE}/`);
  await app.type("id:admin-token", TOKEN);
  await app.press("id:connect");
  await app.waitFor("id:summary");
  return { app, server };
}

test("rejects an address with a path before any request", async () => {
  const app = await open("./App.tsx", { network: {} });
  await app.type("id:base-url", `${BASE}/api`);
  await app.type("id:admin-token", TOKEN);
  await app.press("id:connect");
  await app.waitFor("id:notice");
  expect(app.texts().some((t) => t.includes("服务根地址"))).toBe(true);
  expect(app.requests().length).toBe(0);
});

test("a wrong token stays on the connect page with the server's reason", async () => {
  const server = fakeServer();
  const app = await open("./App.tsx", { network: server.routes });
  await app.type("id:base-url", BASE);
  await app.type("id:admin-token", "wrong");
  await app.press("id:connect");
  await app.waitFor("id:notice");
  expect(app.texts().some((t) => t.includes("管理令牌无效"))).toBe(true);
  expect(app.shows("id:summary")).toBe(false);
});

test("connects, remembers only the address, and shows the dashboard", async () => {
  const { app } = await connected();
  expect(app.texts()).toContain("家的日常");
  expect(app.texts().some((t) => t.includes("2 份食材") && t.includes("1 件待办"))).toBe(true);
  expect(app.shows("text:已过期，请勿食用")).toBe(true);
  const request = app.requests()[0];
  expect(request.url).toBe(`${BASE}/api/dashboard`);
  expect(request.headers["authorization"] ?? request.headers["Authorization"]).toBe(`Bearer ${TOKEN}`);
});

test("adds an ingredient through the editor", async () => {
  const { app, server } = await connected();
  await app.press("id:add-ingredient");
  await app.type("id:ingredient-name", "西兰花");
  await app.press("id:save-ingredient");
  await app.waitFor("text:食材已添加");
  const added = server.ingredients.find((i) => i.name === "西兰花")!;
  expect(added.category).toBe("vegetable");
  expect(added.quantity).toBe(1);
  expect(added.purchased_on).toBe("2026-12-08");
  expect("id" in JSON.parse(app.requests().find((r) => r.method === "POST")!.body!)).toBe(false);
  expect(app.texts().some((t) => t.includes("3 份食材"))).toBe(true);
});

test("an invalid quantity is caught before it is sent", async () => {
  const { app } = await connected();
  await app.press("id:add-ingredient");
  await app.type("id:ingredient-name", "米");
  await app.clear("id:ingredient-quantity");
  await app.type("id:ingredient-quantity", "0");
  await app.press("id:save-ingredient");
  await app.waitFor("id:notice");
  expect(app.texts().some((t) => t.includes("数量须大于 0"))).toBe(true);
  expect(app.requests().filter((r) => r.method === "POST").length).toBe(0);
});

test("edits send the current version; a conflict reloads instead of overwriting", async () => {
  const { app, server } = await connected();
  await app.press("id:edit-egg");
  await app.clear("id:ingredient-quantity");
  await app.type("id:ingredient-quantity", "4");
  // Another family member saves first.
  server.ingredients.find((i) => i.id === "egg")!.version = 2;
  await app.press("id:save-ingredient");
  await app.waitFor("id:notice");
  expect(app.texts().some((t) => t.includes("已被其他成员修改"))).toBe(true);
  expect(server.ingredients.find((i) => i.id === "egg")!.quantity).toBe(6);
  const put = app.requests().find((r) => r.method === "PUT")!;
  expect(JSON.parse(put.body!).version).toBe(1);
});

test("removes an ingredient with its version", async () => {
  const { app, server } = await connected();
  await app.press("id:remove-milk");
  await app.waitFor("text:已移除「牛奶」");
  expect(server.ingredients.map((i) => i.id)).toEqual(["egg"]);
  expect(app.requests().some((r) => r.method === "DELETE" && r.url.endsWith("/api/ingredients/milk?version=1"))).toBe(true);
});

test("completing a chore sends the whole record", async () => {
  const { app, server } = await connected();
  await app.press("id:tab-chores");
  await app.press("id:toggle-fridge");
  await app.waitFor("text:撤销");
  const put = JSON.parse(app.requests().find((r) => r.method === "PUT")!.body!);
  expect(put).toEqual({ title: "清理冰箱", assignee: "大家", due_on: "2026-12-09", completed: true, version: 1 });
  expect(server.chores[0].completed).toBe(true);
});

test("adds a chore", async () => {
  const { app, server } = await connected();
  await app.press("id:tab-chores");
  await app.press("id:add-chore");
  await app.type("id:chore-title", "给猫咪换水");
  await app.press("id:save-chore");
  await app.waitFor("text:待办已添加");
  expect(server.chores.map((c) => c.title)).toContain("给猫咪换水");
});

for (const platform of ["ios", "android", "macos", "windows", "linux", "web"] as const) {
  test(`the editor flow works as ${platform}`, async () => {
    const { app, server } = await connected(fakeServer(), platform);
    await app.press("id:add-ingredient");
    await app.type("id:ingredient-name", "豆腐");
    await app.press("id:save-ingredient");
    await app.waitFor("text:食材已添加");
    expect(server.ingredients.map((i) => i.name)).toContain("豆腐");
    await app.press("id:tab-chores");
    await app.press("id:edit-fridge");
    await app.clear("id:chore-assignee");
    await app.type("id:chore-assignee", "小明");
    await app.press("id:save-chore");
    await app.waitFor("text:待办已更新");
    expect(server.chores[0].assignee).toBe("小明");
    await app.press("id:toggle-fridge");
    await app.waitFor("text:撤销");
    await app.press("id:remove-fridge");
    await app.waitFor("text:已删除「清理冰箱」");
    expect(server.chores.length).toBe(0);
  });
}

test("web defaults to its own server even when storage contains another address", async () => {
  const server = fakeServer();
  const app = await open("./App.tsx", {
    platform: "web",
    network: server.routes,
    modules: { nsh: { "UrlScheme.url": `${BASE}/app/` } },
    storage: { "paperduck.baseUrl": "http://old-nas:3000" },
  });
  await app.type("id:admin-token", TOKEN);
  await app.press("id:connect");
  await app.waitFor("id:summary");
  expect(app.requests()[0].url).toBe(`${BASE}/api/dashboard`);
});

test("web rejects another origin before sending the token", async () => {
  const app = await open("./App.tsx", { platform: "web", modules: { nsh: { "UrlScheme.url": `${BASE}/app/` } }, network: {} });
  await app.clear("id:base-url");
  await app.type("id:base-url", "https://elsewhere.example");
  await app.type("id:admin-token", TOKEN);
  await app.press("id:connect");
  await app.waitFor("id:notice");
  expect(app.texts().some((t) => t.includes("当前网站"))).toBe(true);
  expect(app.requests().length).toBe(0);
});

test("returning to the foreground reloads changes made by another member", async () => {
  const { app, server } = await connected();
  await app.setLifecycle("background");
  server.ingredients[0].quantity = 12;
  await app.setLifecycle("active");
  await app.waitFor("text:鸡蛋 · 12个");
  expect(app.requests().filter((r) => r.url.endsWith("/api/dashboard")).length).toBe(2);
});

test("desktop wake and network recovery reload the dashboard", async () => {
  const { app, server } = await connected(fakeServer(), "macos");
  server.ingredients[0].quantity = 8;
  await app.wake();
  await app.waitFor("text:鸡蛋 · 8个");
  await app.setNetworkState({ kind: "none" });
  server.ingredients[0].quantity = 10;
  await app.setNetworkState({ kind: "wifi" });
  await app.waitFor("text:鸡蛋 · 10个");
});

test("Android back dismisses an editor without saving", async () => {
  const { app } = await connected(fakeServer(), "android");
  await app.press("id:add-ingredient");
  await app.type("id:ingredient-name", "未保存的食材");
  await app.back();
  expect(app.shows("id:save-ingredient")).toBe(false);
  expect(app.requests().some((r) => r.method === "POST")).toBe(false);
});

test("disconnecting forgets the data and returns to the connect page", async () => {
  const { app } = await connected();
  await app.press("id:disconnect");
  await app.waitFor("id:connect");
  expect(app.shows("text:鸡蛋 · 6个")).toBe(false);
});

test("remembers token when opted in and auto-connects on reopen", async () => {
  const server = fakeServer();
  const app = await open("./App.tsx", {
    network: server.routes,
    storage: { "paperduck.baseUrl": BASE, "paperduck.token": TOKEN },
  });
  await app.waitFor("id:summary");
  expect(app.texts()).toContain("家的日常");
});

test("adds and clears meals, updates Kindle module selection, and pushes manual refresh", async () => {
  const { app, server } = await connected();

  // Add a meal then bulk-clear meals.
  await app.press("id:tab-meals");
  await app.press("id:add-meal");
  await app.type("id:meal-dishes", "番茄鸡蛋面");
  await app.press("id:save-meal");
  await app.waitFor("text:餐食已添加");
  expect(server.meals.map((m) => m.dishes)).toContain("番茄鸡蛋面");

  await app.press("id:clear-meals");
  await app.press("id:confirm-clear-meals");
  await app.waitFor("text:已清空 2 条餐食计划");
  expect(server.meals.length).toBe(0);

  // Switch Kindle render mode to meals-only in Settings, and test anchored dropdown selection.
  await app.press("id:tab-settings");
  await app.press("id:preset-meals");
  await app.press("id:save-config");
  await app.waitFor("text:显示设置已保存");
  expect(server.getConfig().modules).toEqual(["meals"]);

  await app.press("id:config-target");
  await app.press("id:config-target-option-kindle-1");
  await app.waitFor("id:reset-config");

  // Push immediate screen refresh.
  await app.press("id:push-refresh");
  await app.waitFor("text:已推送立即刷新，Kindle 将在 1–2 秒内更新");
  expect(server.getRefreshCount()).toBe(1);

  // Bulk-clear ingredients with confirmation.
  await app.press("id:tab-ingredients");
  await app.press("id:clear-ingredients");
  await app.press("id:confirm-clear-ingredients");
  await app.waitFor("text:已清空 2 条食材");
  expect(server.ingredients.length).toBe(0);
});
