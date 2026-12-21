import { Scroll, signal, Text, untracked, View, windowSize } from "nsh";
import { Dialog } from "nsh/base";
import {
  CATEGORIES,
  type Category,
  categoryTitle,
  freshness,
  type Ingredient,
  type IngredientInput,
} from "../api";
import { clearIngredients, currentSnapshot, isBusy, removeIngredient, saveIngredient } from "../store";
import { AppButton, Badge, Card, ConfirmDialog, DateField, EmptyState, SelectField, TextField } from "../ui";

interface Draft {
  id: string | null;
  version?: number;
  name: string;
  category: Category;
  quantity: string;
  unit: string;
  location: string;
  purchased_on: string;
  expires_on: string;
}

function blankDraft(today: string): Draft {
  return {
    id: null,
    name: "",
    category: "vegetable",
    quantity: "1",
    unit: "份",
    location: "冷藏",
    purchased_on: today,
    expires_on: today,
  };
}

function draftOf(item: Ingredient): Draft {
  return { ...item, quantity: String(item.quantity) };
}

function inputOf(draft: Draft): IngredientInput {
  return {
    name: draft.name,
    category: draft.category,
    quantity: Number(draft.quantity.trim().replace("，", ".")),
    unit: draft.unit,
    location: draft.location,
    purchased_on: draft.purchased_on,
    expires_on: draft.expires_on,
    ...(draft.id ? { version: draft.version } : {}),
  };
}

function FreshnessBadge(props: { item: Ingredient }) {
  const state = () => {
    const snap = currentSnapshot();
    return snap ? freshness(props.item, snap.date, snap.config.expiring_days) : "fresh";
  };
  return (
    <If when={state() !== "fresh"}>
      <Badge
        label={state() === "expired" ? "已过期，请勿食用" : state() === "today" ? "今日到期" : "临期"}
        tone={state() === "expired" ? "danger" : "warning"}
      />
    </If>
  );
}

function IngredientRow(props: { item: Ingredient; onEdit: () => void }) {
  return (
    <Card testID={`ingredient-${props.item.id}`}>
      <View class={`${windowSize().width < 600 ? "flex-col" : "flex-row"} items-start justify-between gap-3`}>
        <View class="flex-1 gap-1">
          <Text class="text-lg font-semibold text-card-foreground">
            {props.item.name} · {props.item.quantity}
            {props.item.unit}
          </Text>
          <Text class="text-sm text-muted-foreground">
            {categoryTitle(props.item.category)} · {props.item.location} · {props.item.expires_on} 到期
          </Text>
          <FreshnessBadge item={props.item} />
        </View>
        <View class="flex-row gap-1">
          <AppButton label="编辑" size="sm" variant="ghost" onPress={props.onEdit} disabled={isBusy()} testID={`edit-${props.item.id}`} accessibilityLabel={`编辑${props.item.name}`} />
          <AppButton
            label="移除"
            size="sm"
            variant="destructive"
            onPress={() => removeIngredient(props.item)}
            disabled={isBusy()}
            testID={`remove-${props.item.id}`}
            accessibilityLabel={`移除${props.item.name}`}
          />
        </View>
      </View>
    </Card>
  );
}

/** The form owns the draft while it is open (a page signal read inside the dialog would rebuild it on
 * every keystroke); the page only says which record it starts from. */
function IngredientEditor(props: { initial: Draft; onSave: (draft: Draft) => void; onCancel: () => void }) {
  const draft = signal<Draft>(untracked(() => props.initial));
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => draft.update((d) => ({ ...d, [key]: value }));
  return (
    <View class="gap-3">
      <Text class="text-xl font-semibold text-popover-foreground">{draft().id ? "编辑食材" : "记下一份食材"}</Text>
      <TextField label="名称" value={draft().name} onChange={(v) => set("name", v)} maxLength={40} placeholder="例如：鸡蛋" testID="ingredient-name" />
      <SelectField label="营养分类" value={draft().category} items={CATEGORIES} onChange={(v) => set("category", v)} testID="ingredient-category" />
      <View class="flex-row gap-3">
        <TextField label="数量" value={draft().quantity} onChange={(v) => set("quantity", v)} keyboardType="decimal-pad" testID="ingredient-quantity" grow />
        <TextField label="单位" value={draft().unit} onChange={(v) => set("unit", v)} maxLength={8} testID="ingredient-unit" grow />
      </View>
      <TextField label="存放位置" value={draft().location} onChange={(v) => set("location", v)} maxLength={20} testID="ingredient-location" />
      <View class="flex-row gap-3">
        <DateField label="购入日" value={draft().purchased_on} onChange={(v) => set("purchased_on", v)} testID="ingredient-purchased" grow />
        <DateField label="到期日" value={draft().expires_on} onChange={(v) => set("expires_on", v)} testID="ingredient-expires" grow />
      </View>
      <View class="flex-row gap-3 pt-2">
        <AppButton label="取消" variant="secondary" onPress={props.onCancel} grow />
        <AppButton label={isBusy() ? "保存中…" : "保存食材"} onPress={() => props.onSave(draft())} disabled={isBusy()} testID="save-ingredient" grow />
      </View>
    </View>
  );
}

export function IngredientsPage() {
  const draft = signal<Draft | null>(null);
  const confirmClear = signal(false);
  const items = () => currentSnapshot()?.ingredients ?? [];
  const today = () => currentSnapshot()?.date ?? "";
  const save = async (current: Draft) => {
    if (await saveIngredient(current.id, inputOf(current))) draft.set(null);
  };
  const doClear = async () => {
    if (await clearIngredients()) confirmClear.set(false);
  };
  return (
    <View class="gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <Text class="text-sm text-muted-foreground">先吃临期，让新鲜不被遗忘。</Text>
        <View class="flex-row gap-2">
          <If when={items().length > 0}>
            <AppButton label="一键清空" size="sm" variant="destructive" onPress={() => confirmClear.set(true)} disabled={isBusy()} testID="clear-ingredients" />
          </If>
          <AppButton label="＋ 添加食材" size="sm" onPress={() => draft.set(blankDraft(today()))} disabled={isBusy()} testID="add-ingredient" />
        </View>
      </View>
      <If when={items().length > 0} else={<EmptyState text="冰箱空空，添加一份新鲜食材吧。" />}>
        <Each of={items()} key={(item) => item.id}>
          {(item) => <IngredientRow item={item()} onEdit={() => draft.set(draftOf(item()))} />}
        </Each>
      </If>
      <Dialog
        open={draft() !== null}
        onOpenChange={({ open }) => {
          if (!open) draft.set(null);
        }}
        accessibilityLabel="编辑食材"
        presentation="pageSheet"
        class="w-full max-w-lg self-center rounded-(--radius) bg-popover"
        backdropClass="bg-foreground/30"
      >
        <Scroll style={{ maxHeight: windowSize().height * 0.8 }} contentClass="p-5 pb-[calc(1.25rem+env(keyboard-inset-height))]">
          <If when={draft() !== null}>
            <IngredientEditor initial={draft()!} onSave={save} onCancel={() => draft.set(null)} />
          </If>
        </Scroll>
      </Dialog>
      <ConfirmDialog
        open={confirmClear()}
        title="一键清空食材"
        message={`确定清空全部 ${items().length} 条食材吗？此操作无法撤销。`}
        onConfirm={doClear}
        onCancel={() => confirmClear.set(false)}
        disabled={isBusy()}
        confirmTestID="confirm-clear-ingredients"
      />
    </View>
  );
}
