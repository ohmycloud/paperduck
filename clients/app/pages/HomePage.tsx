import { signal, Scroll, Text, View, windowSize } from "nsh";
import { Tab, Tabs } from "nsh/base";
import {
  currentNotice,
  currentSnapshot,
  disconnect,
  dismissNotice,
  isBusy,
  pushScreenRefresh,
  refresh,
} from "../store";
import { AppButton } from "../ui";
import { ChoresPage } from "./ChoresPage";
import { IngredientsPage } from "./IngredientsPage";
import { MealsPage } from "./MealsPage";
import { SettingsPage } from "./SettingsPage";

type Section = "ingredients" | "chores" | "meals" | "settings";

function NoticeBanner() {
  return (
    <If when={currentNotice()}>
      {(notice) => (
        <View
          role="alert"
          testID="notice"
          class={`flex-row items-center justify-between gap-3 rounded-(--radius) px-4 py-3 ${
            notice().kind === "error" ? "bg-destructive/10" : "bg-primary/10"
          }`}
        >
          <Text class={`flex-1 text-sm ${notice().kind === "error" ? "text-destructive" : "text-primary"}`}>{notice().text}</Text>
          <AppButton label="知道了" size="sm" variant="ghost" onPress={dismissNotice} />
        </View>
      )}
    </If>
  );
}

/** The household's dashboard data, once connected. */
export function HomePage() {
  const section = signal<Section>("ingredients");
  const pending = () => currentSnapshot()?.chores.filter((c) => !c.completed).length ?? 0;
  const todayMeals = () => {
    const snap = currentSnapshot();
    return snap?.meals?.filter((m) => m.meal_date === snap.date).length ?? 0;
  };
  const tab = (value: Section, label: string) => (
    <Tab
      selected={section() === value}
      onPress={() => section.set(value)}
      testID={`tab-${value}`}
      class="group flex-1 items-center rounded-(--radius) px-2 py-2"
    >
      <Text class="text-sm text-muted-foreground group-selected:font-semibold group-selected:text-foreground">{label}</Text>
    </Tab>
  );
  return (
    <Scroll class="flex-1" contentClass="w-full max-w-3xl self-center gap-4 px-4 pt-6 pb-10">
      <View class={`${windowSize().width < 600 ? "flex-col" : "flex-row items-end"} justify-between gap-3`}>
        <View class="flex-1 gap-1">
          <Text class="text-xs font-medium tracking-widest text-muted-foreground">PAPERDUCK / 家的日常</Text>
          <Text class="text-2xl font-semibold text-foreground">{currentSnapshot()?.config.title ?? ""}</Text>
          <Text class="text-sm text-muted-foreground" testID="summary">
            {currentSnapshot()?.date ?? ""} · {currentSnapshot()?.ingredients.length ?? 0} 份食材 · {pending()} 件待办 · {todayMeals()} 餐计划
          </Text>
        </View>
        <View class="flex-row flex-wrap gap-1">
          <AppButton label="刷新" size="sm" variant="secondary" onPress={() => refresh()} disabled={isBusy()} testID="refresh" />
          <AppButton label="⚡ 刷新墨水屏" size="sm" onPress={() => pushScreenRefresh()} disabled={isBusy()} testID="push-refresh" />
          <AppButton label="退出" size="sm" variant="ghost" onPress={disconnect} testID="disconnect" />
        </View>
      </View>
      <NoticeBanner />
      <Tabs class="flex-row gap-1 rounded-(--radius) bg-muted p-1" indicatorClass="inset-y-1 rounded-(--radius) bg-background">
        {tab("ingredients", "冰箱食材")}
        {tab("chores", "家庭待办")}
        {tab("meals", "朴素一餐")}
        {tab("settings", "显示设置")}
      </Tabs>
      <If when={section() === "ingredients"}>
        <IngredientsPage />
      </If>
      <If when={section() === "chores"}>
        <ChoresPage />
      </If>
      <If when={section() === "meals"}>
        <MealsPage />
      </If>
      <If when={section() === "settings"}>
        <SettingsPage />
      </If>
      <Text class="text-center text-xs text-muted-foreground">
        修改后可点右上角“⚡ 刷新墨水屏”立即同步 Kindle；新设备注册请使用 Web 管理页。
      </Text>
    </Scroll>
  );
}
