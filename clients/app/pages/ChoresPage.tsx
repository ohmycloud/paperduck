import { Scroll, signal, Text, untracked, View, windowSize } from "nsh";
import { Dialog } from "nsh/base";
import { type Chore, type ChoreInput, daysBetween } from "../api";
import { clearChores, currentSnapshot, isBusy, removeChore, saveChore, toggleChore } from "../store";
import { AppButton, Badge, Card, ConfirmDialog, DateField, EmptyState, TextField } from "../ui";

interface Draft {
  id: string | null;
  version?: number;
  title: string;
  assignee: string;
  due_on: string;
  completed: boolean;
}

function blankDraft(today: string): Draft {
  return { id: null, title: "", assignee: "大家", due_on: today, completed: false };
}

function inputOf(draft: Draft): ChoreInput {
  return {
    title: draft.title,
    assignee: draft.assignee,
    due_on: draft.due_on,
    // PUT replaces the record: keep the original completion state when editing.
    completed: draft.completed,
    ...(draft.id ? { version: draft.version } : {}),
  };
}

function ChoreRow(props: { chore: Chore; onEdit: () => void }) {
  const overdue = () => {
    const today = currentSnapshot()?.date;
    return !props.chore.completed && !!today && daysBetween(today, props.chore.due_on) < 0;
  };
  return (
    <Card testID={`chore-${props.chore.id}`}>
      <View class={`${windowSize().width < 600 ? "flex-col" : "flex-row"} items-start justify-between gap-3`}>
        <View class="flex-1 gap-1">
          <Text class={`text-lg font-semibold ${props.chore.completed ? "text-muted-foreground line-through" : "text-card-foreground"}`}>
            {props.chore.completed ? "✓ " : "○ "}
            {props.chore.title}
          </Text>
          <Text class="text-sm text-muted-foreground">
            {props.chore.assignee} · {props.chore.due_on} 截止
          </Text>
          <If when={overdue()}>
            <Badge label="逾期" tone="danger" />
          </If>
        </View>
        <View class="flex-row gap-1">
          <AppButton
            label={props.chore.completed ? "撤销" : "完成"}
            size="sm"
            variant={props.chore.completed ? "ghost" : "secondary"}
            onPress={() => toggleChore(props.chore)}
            disabled={isBusy()}
            testID={`toggle-${props.chore.id}`}
            accessibilityLabel={`${props.chore.completed ? "撤销" : "完成"}${props.chore.title}`}
          />
          <AppButton label="编辑" size="sm" variant="ghost" onPress={props.onEdit} disabled={isBusy()} testID={`edit-${props.chore.id}`} accessibilityLabel={`编辑${props.chore.title}`} />
          <AppButton
            label="删除"
            size="sm"
            variant="destructive"
            onPress={() => removeChore(props.chore)}
            disabled={isBusy()}
            testID={`remove-${props.chore.id}`}
            accessibilityLabel={`删除${props.chore.title}`}
          />
        </View>
      </View>
    </Card>
  );
}

/** The form owns the draft while it is open; the page only says which record it starts from. */
function ChoreEditor(props: { initial: Draft; onSave: (draft: Draft) => void; onCancel: () => void }) {
  const current = signal<Draft>(untracked(() => props.initial));
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => current.update((d) => ({ ...d, [key]: value }));
  return (
    <View class="gap-3">
      <Text class="text-xl font-semibold text-popover-foreground">{current().id ? "编辑待办" : "一件家庭小事"}</Text>
      <TextField label="待办事项" value={current().title} onChange={(v) => set("title", v)} maxLength={60} placeholder="例如：清理冰箱" testID="chore-title" />
      <TextField label="负责人" value={current().assignee} onChange={(v) => set("assignee", v)} maxLength={20} testID="chore-assignee" />
      <DateField label="截止日期" value={current().due_on} onChange={(v) => set("due_on", v)} testID="chore-due" />
      <View class="flex-row gap-3 pt-2">
        <AppButton label="取消" variant="secondary" onPress={props.onCancel} grow />
        <AppButton label={isBusy() ? "保存中…" : "保存待办"} onPress={() => props.onSave(current())} disabled={isBusy()} testID="save-chore" grow />
      </View>
    </View>
  );
}

export function ChoresPage() {
  const draft = signal<Draft | null>(null);
  const confirmClear = signal(false);
  const chores = () => currentSnapshot()?.chores ?? [];
  const today = () => currentSnapshot()?.date ?? "";
  const save = async (current: Draft) => {
    if (await saveChore(current.id, inputOf(current))) draft.set(null);
  };
  const doClear = async () => {
    if (await clearChores()) confirmClear.set(false);
  };
  return (
    <View class="gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <Text class="text-sm text-muted-foreground">日日是好日 · 事事有着落</Text>
        <View class="flex-row gap-2">
          <If when={chores().length > 0}>
            <AppButton label="一键清空" size="sm" variant="destructive" onPress={() => confirmClear.set(true)} disabled={isBusy()} testID="clear-chores" />
          </If>
          <AppButton label="＋ 添加待办" size="sm" onPress={() => draft.set(blankDraft(today()))} disabled={isBusy()} testID="add-chore" />
        </View>
      </View>
      <If when={chores().length > 0} else={<EmptyState text="今天，从容一点。添加家务，与她一起分担。" />}>
        <Each of={chores()} key={(chore) => chore.id}>
          {(chore) => <ChoreRow chore={chore()} onEdit={() => draft.set({ ...chore() })} />}
        </Each>
      </If>
      <Dialog
        open={draft() !== null}
        onOpenChange={({ open }) => {
          if (!open) draft.set(null);
        }}
        accessibilityLabel="编辑待办"
        presentation="pageSheet"
        class="w-full max-w-lg self-center rounded-(--radius) bg-popover"
        backdropClass="bg-foreground/30"
      >
        <Scroll style={{ maxHeight: windowSize().height * 0.8 }} contentClass="p-5 pb-[calc(1.25rem+env(keyboard-inset-height))]">
          <If when={draft() !== null}>
            <ChoreEditor initial={draft()!} onSave={save} onCancel={() => draft.set(null)} />
          </If>
        </Scroll>
      </Dialog>
      <ConfirmDialog
        open={confirmClear()}
        title="一键清空家庭待办"
        message={`确定清空全部 ${chores().length} 条家庭待办吗？此操作无法撤销。`}
        onConfirm={doClear}
        onCancel={() => confirmClear.set(false)}
        disabled={isBusy()}
        confirmTestID="confirm-clear-chores"
      />
    </View>
  );
}
