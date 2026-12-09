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
type Request = { method: string; url: string; headers: Record<string, string>; body?: string | null };

/** A stateful stand-in for the Rust server: the endpoints the client uses, with its auth and version checks. */
function fakeServer() {
  let nextId = 1;
  const ingredients: Ingredient[] = [
    { id: "egg", name: "鸡蛋", category: "protein", quantity: 6, unit: "个", purchased_on: "2026-12-01", expires_on: "2026-12-20", location: "冷藏", version: 1 },
    { id: "milk", name: "牛奶", category: "dairy", quantity: 1, unit: "盒", purchased_on: "2026-12-01", expires_on: "2026-12-07", location: "冷藏", version: 1 },
  ];
  const chores: Chore[] = [{ id: "fridge", title: "清理冰箱", assignee: "大家", due_on: "2026-12-09", completed: false, version: 1 }];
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
              config: { title: "家的日常", refresh_seconds: 900, expiring_days: 3 },
              ingredients: [...ingredients].sort((a, b) => a.expires_on.localeCompare(b.expires_on)),
              chores: [...chores],
            },
          }
        : unauthorized,
    [`POST ${BASE}/api/ingredients`]: (r: Request) => {
      if (!authorized(r)) return unauthorized;
      const id = `new-${nextId++}`;
      ingredients.push({ ...JSON.parse(r.body!), id, version: 1 });
      return { status: 201, body: { id, version: 1 } };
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
    [`PUT ${BASE}/api/chores/*`]: (r: Request) => {
      const chore = chores.find((c) => c.id === idOf(r.url));
      const body = JSON.parse(r.body!);
      if (!chore) return { status: 404 };
      if (chore.version !== body.version) return conflict;
      Object.assign(chore, body, { version: chore.version + 1 });
      return { body: { version: chore.version } };
    },
  };
  return { routes, ingredients, chores };
}

type Platform = "ios" | "android" | "macos" | "windows" | "linux" | "web";

async function connected(server = fakeServer(), platform: Platform = "ios") {
  const desktop = platform !== "ios" && platform !== "android";
  const app = await open("./App.tsx", {
    network: server.routes,
    platform,
    ...(desktop ? { width: 1024, height: 768 } : {}),
  });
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

for (const platform of ["android", "macos", "windows", "linux", "web"] as const) {
  test(`the editor flow works as ${platform}`, async () => {
    const { app, server } = await connected(fakeServer(), platform);
    await app.press("id:add-ingredient");
    await app.type("id:ingredient-name", "豆腐");
    await app.press("id:save-ingredient");
    await app.waitFor("text:食材已添加");
    expect(server.ingredients.map((i) => i.name)).toContain("豆腐");
  });
}

test("disconnecting forgets the data and returns to the connect page", async () => {
  const { app } = await connected();
  await app.press("id:disconnect");
  await app.waitFor("id:connect");
  expect(app.shows("text:鸡蛋 · 6个")).toBe(false);
});
