import { expect, test } from "nsh/test";
import {
  daysBetween,
  freshness,
  isDate,
  normalizeBaseUrl,
  validateChore,
  validateDisplayConfig,
  validateIngredient,
  validateMeal,
} from "./api";

const valid = {
  name: "鸡蛋",
  category: "protein" as const,
  quantity: 6,
  unit: "个",
  location: "冷藏",
  purchased_on: "2026-12-01",
  expires_on: "2026-12-08",
};

test("dates follow the server's strict YYYY-MM-DD rule", () => {
  expect(isDate("2026-12-08")).toBe(true);
  expect(isDate("2026-02-30")).toBe(false);
  expect(isDate("2026-2-3")).toBe(false);
  expect(isDate("1999-12-31")).toBe(false);
  expect(isDate("2101-01-01")).toBe(false);
});

test("server addresses are a root without path", () => {
  expect(normalizeBaseUrl(" http://192.168.1.10:3000/ ")).toBe("http://192.168.1.10:3000");
  expect(normalizeBaseUrl("https://home.example.cn")).toBe("https://home.example.cn");
  expect(normalizeBaseUrl("http://nas/api")).toBe(null);
  expect(normalizeBaseUrl("192.168.1.10:3000")).toBe(null);
  expect(normalizeBaseUrl("http://user@nas")).toBe(null);
  expect(normalizeBaseUrl("http://[fd00::1]:3000/")).toBe("http://[fd00::1]:3000");
  expect(normalizeBaseUrl("http://nas:99999")).toBe(null);
  expect(normalizeBaseUrl("http://nas:abc")).toBe(null);
  expect(normalizeBaseUrl("http://nas\\api")).toBe(null);
  expect(normalizeBaseUrl("http://nas?token=secret")).toBe(null);
});

test("ingredient validation mirrors the server", () => {
  expect(validateIngredient(valid)).toBe(null);
  expect(validateIngredient({ ...valid, name: " " })).toContain("名称");
  expect(validateIngredient({ ...valid, name: "一".repeat(41) })).toContain("40");
  expect(validateIngredient({ ...valid, quantity: 0 })).toContain("数量");
  expect(validateIngredient({ ...valid, quantity: Number.NaN })).toContain("数量");
  expect(validateIngredient({ ...valid, expires_on: "2026-11-30" })).toContain("到期日不能早于购入日");
  expect(validateIngredient({ ...valid, unit: "a\u0007" })).toContain("控制字符");
});

test("chore validation", () => {
  expect(validateChore({ title: "倒垃圾", assignee: "大家", due_on: "2026-12-08", completed: false })).toBe(null);
  expect(validateChore({ title: "倒垃圾", assignee: "", due_on: "2026-12-08", completed: false })).toContain("负责人");
});

test("freshness matches the dashboard's expiry rule", () => {
  expect(daysBetween("2026-12-08", "2026-12-10")).toBe(2);
  expect(freshness({ expires_on: "2026-12-07" }, "2026-12-08", 3)).toBe("expired");
  expect(freshness({ expires_on: "2026-12-08" }, "2026-12-08", 3)).toBe("today");
  expect(freshness({ expires_on: "2026-12-11" }, "2026-12-08", 3)).toBe("expiring");
  expect(freshness({ expires_on: "2026-12-12" }, "2026-12-08", 3)).toBe("fresh");
});

test("meal and display config validation mirror the server", () => {
  expect(validateMeal({ meal_date: "2026-12-21", slot: "lunch", dishes: "蒜蓉西兰花", note: "少盐" })).toBe(null);
  expect(validateMeal({ meal_date: "2026-12-21", slot: "lunch", dishes: " ", note: "" })).toContain("菜品内容");
  expect(validateDisplayConfig({ title: "家的日常", refresh_seconds: 900, expiring_days: 3, modules: ["meals"] })).toBe(null);
  expect(validateDisplayConfig({ title: "家的日常", refresh_seconds: 900, expiring_days: 3, modules: [] })).toContain("至少选择");
});
