import { Scroll, signal, Text, untracked, View, windowSize } from "nsh";
import { Dialog } from "nsh/base";
import { type Meal, type MealInput, MEAL_SLOTS, type MealSlot, mealSlotTitle } from "../api";
import { clearMeals, currentSnapshot, isBusy, removeMeal, saveMeal } from "../store";
import { AppButton, Badge, Card, ConfirmDialog, DateField, EmptyState, SelectField, TextField } from "../ui";

interface Draft {
  id: string | null;
  version?: number;
  meal_date: string;
  slot: MealSlot;
  dishes: string;
  note: string;
}

function blankDraft(today: string): Draft {
  return { id: null, meal_date: today, slot: "lunch", dishes: "", note: "" };
}

function inputOf(draft: Draft): MealInput {
  return {
    meal_date: draft.meal_date,
    slot: draft.slot,
    dishes: draft.dishes,
    note: draft.note,
    ...(draft.id ? { version: draft.version } : {}),
  };
}

function MealRow(props: { meal: Meal; onEdit: () => void }) {
  const isToday = () => currentSnapshot()?.date === props.meal.meal_date;
  const slotLabel = () => (isToday() ? `今日 · ${mealSlotTitle(props.meal.slot)}` : `${props.meal.meal_date} · ${mealSlotTitle(props.meal.slot)}`);
  return (
    <Card testID={`meal-${props.meal.id}`}>
      <View class={`${windowSize().width < 600 ? "flex-col" : "flex-row"} items-start justify-between gap-3`}>
        <View class="flex-1 gap-1">
          <Text class="text-lg font-semibold text-card-foreground">{props.meal.dishes}</Text>
          <Text class="text-sm text-muted-foreground">{props.meal.note || "朴素一餐"}</Text>
          <Badge label={slotLabel()} tone={isToday() ? "warning" : "neutral"} />
        </View>
        <View class="flex-row gap-1">
          <AppButton label="编辑" size="sm" variant="ghost" onPress={props.onEdit} disabled={isBusy()} testID={`edit-meal-${props.meal.id}`} accessibilityLabel={`编辑${props.meal.dishes}`} />
          <AppButton
            label="移除"
            size="sm"
            variant="destructive"
            onPress={() => removeMeal(props.meal)}
            disabled={isBusy()}
            testID={`remove-meal-${props.meal.id}`}
            accessibilityLabel={`移除${props.meal.dishes}`}
          />
        </View>
      </View>
    </Card>
  );
}

function MealEditor(props: { initial: Draft; onSave: (draft: Draft) => void; onCancel: () => void }) {
  const current = signal<Draft>(untracked(() => props.initial));
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => current.update((d) => ({ ...d, [key]: value }));
  return (
    <View class="gap-3">
      <Text class="text-xl font-semibold text-popover-foreground">{current().id ? "编辑餐食" : "安排一餐"}</Text>
      <DateField label="日期" value={current().meal_date} onChange={(v) => set("meal_date", v)} testID="meal-date" />
      <SelectField label="餐次" value={current().slot} items={MEAL_SLOTS} onChange={(v) => set("slot", v)} testID="meal-slot" />
      <TextField label="今天吃什么" value={current().dishes} onChange={(v) => set("dishes", v)} maxLength={80} placeholder="例如：蒜蓉西兰花 · 黑椒猪排 · 杂粮饭" testID="meal-dishes" />
      <TextField label="备注（可选）" value={current().note} onChange={(v) => set("note", v)} maxLength={60} placeholder="例如：先用掉临期油麦菜，少油少盐" testID="meal-note" />
      <View class="flex-row gap-3 pt-2">
        <AppButton label="取消" variant="secondary" onPress={props.onCancel} grow />
        <AppButton label={isBusy() ? "保存中…" : "保存餐食"} onPress={() => props.onSave(current())} disabled={isBusy()} testID="save-meal" grow />
      </View>
    </View>
  );
}

export function MealsPage() {
  const draft = signal<Draft | null>(null);
  const confirmClear = signal(false);
  const meals = () => currentSnapshot()?.meals ?? [];
  const today = () => currentSnapshot()?.date ?? "";
  const save = async (current: Draft) => {
    if (await saveMeal(current.id, inputOf(current))) draft.set(null);
  };
  const doClear = async () => {
    if (await clearMeals()) confirmClear.set(false);
  };
  return (
    <View class="gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <Text class="text-sm text-muted-foreground">今天吃什么，心里有数。</Text>
        <View class="flex-row gap-2">
          <If when={meals().length > 0}>
            <AppButton label="一键清空" size="sm" variant="destructive" onPress={() => confirmClear.set(true)} disabled={isBusy()} testID="clear-meals" />
          </If>
          <AppButton label="＋ 安排一餐" size="sm" onPress={() => draft.set(blankDraft(today()))} disabled={isBusy()} testID="add-meal" />
        </View>
      </View>
      <If when={meals().length > 0} else={<EmptyState text="今天吃点什么？记下今日三餐，让每一餐都有期待。" />}>
        <Each of={meals()} key={(meal) => meal.id}>
          {(meal) => <MealRow meal={meal()} onEdit={() => draft.set({ ...meal() })} />}
        </Each>
      </If>
      <Dialog
        open={draft() !== null}
        onOpenChange={({ open }) => {
          if (!open) draft.set(null);
        }}
        accessibilityLabel="编辑餐食"
        presentation="pageSheet"
        class="w-full max-w-lg self-center rounded-(--radius) bg-popover"
        backdropClass="bg-foreground/30"
      >
        <Scroll style={{ maxHeight: windowSize().height * 0.8 }} contentClass="p-5 pb-[calc(1.25rem+env(keyboard-inset-height))]">
          <If when={draft() !== null}>
            <MealEditor initial={draft()!} onSave={save} onCancel={() => draft.set(null)} />
          </If>
        </Scroll>
      </Dialog>
      <ConfirmDialog
        open={confirmClear()}
        title="一键清空朴素一餐"
        message={`确定清空全部 ${meals().length} 条餐食计划吗？此操作无法撤销。`}
        onConfirm={doClear}
        onCancel={() => confirmClear.set(false)}
        disabled={isBusy()}
        confirmTestID="confirm-clear-meals"
      />
    </View>
  );
}
