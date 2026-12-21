import { effect, signal, Text, View } from "nsh";
import { DEFAULT_MODULES, DISPLAY_MODULES, type DisplayConfig, type DisplayModule } from "../api";
import {
  currentDevices,
  currentSnapshot,
  isBusy,
  pushScreenRefresh,
  resetDisplayConfig,
  saveDisplayConfig,
} from "../store";
import { AppButton, Card, CheckRow, SelectField, TextField } from "../ui";

const HOME_TARGET = "__home__";

function resolveConfig(targetId: string): DisplayConfig {
  const snap = currentSnapshot();
  const base: DisplayConfig = snap?.config ?? {
    title: "家的日常",
    refresh_seconds: 900,
    expiring_days: 3,
    modules: [...DEFAULT_MODULES],
  };
  if (targetId === HOME_TARGET) return base;
  const dev = currentDevices().find((d) => d.id === targetId);
  if (dev?.config_override) {
    try {
      return JSON.parse(dev.config_override) as DisplayConfig;
    } catch {
      return base;
    }
  }
  return base;
}

export function SettingsPage() {
  const target = signal<string>(HOME_TARGET);
  const title = signal("");
  const refreshSeconds = signal("900");
  const expiringDays = signal("3");
  const modules = signal<DisplayModule[]>([...DEFAULT_MODULES]);

  const syncFromStore = (targetId: string) => {
    const cfg = resolveConfig(targetId);
    title.set(cfg.title);
    refreshSeconds.set(String(cfg.refresh_seconds));
    expiringDays.set(String(cfg.expiring_days));
    const mods = Array.isArray(cfg.modules) && cfg.modules.length > 0 ? cfg.modules : DEFAULT_MODULES;
    modules.set([...mods]);
  };

  effect(() => {
    const t = target();
    // Re-sync whenever snapshot or devices change.
    currentSnapshot();
    currentDevices();
    syncFromStore(t);
  });

  const targetItems = () => [
    { value: HOME_TARGET, title: "家庭默认" },
    ...currentDevices().map((d) => ({ value: d.id, title: d.name })),
  ];

  const toggleModule = (mod: DisplayModule) => {
    modules.update((list) => {
      if (list.includes(mod)) {
        return list.filter((m) => m !== mod);
      }
      return DEFAULT_MODULES.filter((m) => m === mod || list.includes(m));
    });
  };

  const applyPreset = (preset: DisplayModule[]) => {
    modules.set([...preset]);
  };

  const submit = () => {
    const deviceId = target() === HOME_TARGET ? null : target();
    void saveDisplayConfig(deviceId, {
      title: title(),
      refresh_seconds: Number(refreshSeconds().trim()),
      expiring_days: Number(expiringDays().trim()),
      modules: modules(),
    });
  };

  return (
    <View class="gap-3">
      <Text class="text-sm text-muted-foreground">设备默认跟随家庭设置，也可独立选择 Kindle 同时或分开渲染的模块。</Text>
      <Card>
        <SelectField
          label="配置对象"
          value={target()}
          items={targetItems()}
          onChange={(v) => target.set(v)}
          testID="config-target"
        />
        <TextField label="看板标题" value={title()} onChange={(v) => title.set(v)} maxLength={32} testID="config-title" />
        <View class="gap-2 pt-1">
          <Text class="text-sm text-muted-foreground">Kindle 渲染内容（可同时渲染，也可分开渲染）</Text>
          <View class="flex-row flex-wrap gap-2">
            {DISPLAY_MODULES.map((mod) => (
              <CheckRow
                label={mod.title}
                checked={modules().includes(mod.value)}
                onToggle={() => toggleModule(mod.value)}
                disabled={isBusy()}
                testID={`module-${mod.value}`}
              />
            ))}
          </View>
          <View class="flex-row flex-wrap gap-2 pt-1">
            <AppButton
              label="全部同时渲染"
              size="sm"
              variant="secondary"
              onPress={() => applyPreset([...DEFAULT_MODULES])}
              disabled={isBusy()}
              testID="preset-all"
            />
            <AppButton
              label="仅冰箱食材"
              size="sm"
              variant="ghost"
              onPress={() => applyPreset(["ingredients"])}
              disabled={isBusy()}
              testID="preset-ingredients"
            />
            <AppButton
              label="仅家庭待办"
              size="sm"
              variant="ghost"
              onPress={() => applyPreset(["chores"])}
              disabled={isBusy()}
              testID="preset-chores"
            />
            <AppButton
              label="仅朴素一餐"
              size="sm"
              variant="ghost"
              onPress={() => applyPreset(["meals"])}
              disabled={isBusy()}
              testID="preset-meals"
            />
          </View>
        </View>
        <View class="flex-row gap-3 pt-1">
          <TextField
            label="刷新间隔（秒）"
            value={refreshSeconds()}
            onChange={(v) => refreshSeconds.set(v)}
            keyboardType="decimal-pad"
            testID="config-refresh"
            grow
          />
          <TextField
            label="临期提醒（天）"
            value={expiringDays()}
            onChange={(v) => expiringDays.set(v)}
            keyboardType="decimal-pad"
            testID="config-expiring"
            grow
          />
        </View>
        <View class="flex-row flex-wrap gap-2 pt-2">
          <AppButton label={isBusy() ? "保存中…" : "保存显示设置"} onPress={submit} disabled={isBusy()} testID="save-config" grow />
          <If when={target() !== HOME_TARGET}>
            <AppButton
              label="恢复跟随家庭默认"
              variant="secondary"
              onPress={() => resetDisplayConfig(target())}
              disabled={isBusy()}
              testID="reset-config"
            />
          </If>
        </View>
        <If when={target() !== HOME_TARGET}>
          <View class="pt-1">
            <AppButton
              label="⚡ 立即刷新此设备"
              variant="secondary"
              onPress={() => pushScreenRefresh(target())}
              disabled={isBusy()}
              testID="refresh-selected-device"
            />
          </View>
        </If>
      </Card>
    </View>
  );
}
