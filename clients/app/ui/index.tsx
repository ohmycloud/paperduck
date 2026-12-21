// The app's styled controls, built on nsh/base. Pages use these instead of styling
// base components themselves; colors come from theme.json only.
import { type JSX, Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton, DatePicker, Dialog, Input, Popover } from "nsh/base";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive";

const BUTTON_VARIANTS: Record<ButtonVariant, { box: string; label: string }> = {
  primary: { box: "bg-primary active:bg-primary/85", label: "text-primary-foreground" },
  secondary: { box: "bg-secondary border border-border active:bg-accent", label: "text-secondary-foreground" },
  ghost: { box: "active:bg-accent hover:bg-accent", label: "text-foreground" },
  destructive: { box: "active:bg-destructive/10 hover:bg-destructive/10", label: "text-destructive" },
};

export function AppButton(props: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: "md" | "sm";
  disabled?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  grow?: boolean;
}) {
  const variant = () => BUTTON_VARIANTS[props.variant ?? "primary"];
  const size = () => (props.size === "sm" ? "min-h-8 px-3 py-1" : "min-h-11 px-4 py-2");
  return (
    <BaseButton
      onPress={props.onPress}
      disabled={props.disabled}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      class={`${size()} ${variant().box} ${props.grow ? "flex-1" : ""} items-center justify-center rounded-(--radius) disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring`}
    >
      <Text class={`${props.size === "sm" ? "text-sm" : "text-base"} font-medium ${variant().label}`}>{props.label}</Text>
    </BaseButton>
  );
}

/** A surface that groups related content. */
export function Card(props: { children?: JSX.Element; testID?: string }) {
  return (
    <View testID={props.testID} class="gap-2 rounded-(--radius) border border-border bg-card p-4">
      {props.children}
    </View>
  );
}

function FieldLabel(props: { label: string }) {
  return <Text class="text-sm text-muted-foreground">{props.label}</Text>;
}

const FIELD_BOX =
  "min-h-11 rounded-(--radius) border border-input bg-background px-3 py-2 text-base text-foreground placeholder:text-muted-foreground focus:border-ring";

export function TextField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
  masked?: boolean;
  keyboardType?: "default" | "decimal-pad" | "url";
  testID?: string;
  grow?: boolean;
}) {
  return (
    <View class={`gap-1 ${props.grow ? "flex-1" : ""}`}>
      <FieldLabel label={props.label} />
      <Input
        value={props.value}
        onChange={({ value }) => props.onChange(value)}
        placeholder={props.placeholder}
        maxLength={props.maxLength}
        masked={props.masked}
        keyboardType={props.keyboardType ?? "default"}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={props.label}
        testID={props.testID}
        class={FIELD_BOX}
      />
    </View>
  );
}

export function SelectField<T extends string>(props: {
  label: string;
  value: T;
  items: { value: T; title: string }[];
  onChange: (value: T) => void;
  testID?: string;
}) {
  const open = signal(false);
  const title = () => props.items.find((item) => item.value === props.value)?.title ?? "";
  return (
    <View class="gap-1">
      <FieldLabel label={props.label} />
      <Popover
        open={open()}
        onOpenChange={({ open: next }) => open.set(next)}
        placement="bottom"
        align="end"
        offset={6}
        margin={12}
        popupClass="min-w-52 max-h-72 rounded-(--radius) border border-border bg-popover p-1 shadow-md"
        trigger={
          <View
            testID={props.testID}
            accessibilityLabel={props.label}
            class="min-h-11 flex-row items-center justify-between rounded-(--radius) border border-input bg-background px-3 py-2 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Text class="text-base text-foreground">{title()}</Text>
            <Text class="text-sm text-muted-foreground">{open() ? "▴" : "▾"}</Text>
          </View>
        }
      >
        <Scroll class="max-h-64">
          <View class="gap-0.5">
            <Each of={props.items} key={(item) => item.value}>
              {(item) => {
                const selected = () => item().value === props.value;
                return (
                  <BaseButton
                    onPress={() => {
                      props.onChange(item().value);
                      open.set(false);
                    }}
                    testID={props.testID ? `${props.testID}-option-${item().value}` : undefined}
                    accessibilityLabel={item().title}
                    class={`min-h-10 flex-row items-center justify-between gap-4 rounded-md px-3 py-2 ${
                      selected() ? "bg-accent" : "active:bg-accent hover:bg-accent"
                    }`}
                  >
                    <Text class={`text-base ${selected() ? "font-semibold text-foreground" : "text-popover-foreground"}`}>
                      {item().title}
                    </Text>
                    <If when={selected()}>
                      <Text class="text-sm font-semibold text-primary">✓</Text>
                    </If>
                  </BaseButton>
                );
              }}
            </Each>
          </View>
        </Scroll>
      </Popover>
    </View>
  );
}

export function DateField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  testID?: string;
  grow?: boolean;
}) {
  return (
    <View class={`gap-1 ${props.grow ? "flex-1" : ""}`}>
      <FieldLabel label={props.label} />
      <DatePicker
        value={props.value}
        onChange={({ value }) => {
          if (typeof value === "string") props.onChange(value.slice(0, 10));
        }}
        accessibilityLabel={props.label}
        offset={4}
        popupClass="rounded-(--radius) border border-border bg-popover p-3 shadow-md"
        backdropClass="bg-foreground/30"
        headerClass="flex-row items-center justify-between pb-2"
        rowClass="flex-row justify-between"
        itemClass="h-9 min-w-9 items-center justify-center rounded-md text-sm text-popover-foreground focus-visible:ring-2 focus-visible:ring-ring selected:bg-primary selected:text-primary-foreground disabled:opacity-40"
        trigger={
          <View
            testID={props.testID}
            class="min-h-11 justify-center rounded-(--radius) border border-input bg-background px-3 py-2 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Text class="text-base text-foreground tabular-nums">{props.value}</Text>
          </View>
        }
      />
    </View>
  );
}

/** A small pill for a state such as "已过期". */
export function Badge(props: { label: string; tone: "danger" | "warning" | "neutral" }) {
  const tone = () =>
    props.tone === "danger"
      ? "bg-destructive/10 text-destructive"
      : props.tone === "warning"
        ? "bg-warning/15 text-warning"
        : "bg-muted text-muted-foreground";
  return (
    <View class={`self-start rounded-full px-2 py-0.5 ${tone()}`}>
      <Text class={`text-xs font-medium ${tone()}`}>{props.label}</Text>
    </View>
  );
}

export function EmptyState(props: { text: string }) {
  return (
    <View class="items-center rounded-(--radius) border border-dashed border-border p-8">
      <Text class="text-center text-muted-foreground">{props.text}</Text>
    </View>
  );
}

/** A cross-platform checkbox row built on BaseButton so it works and tests identically on all 6 OS targets. */
export function CheckRow(props: {
  label: string;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <BaseButton
      onPress={props.onToggle}
      disabled={props.disabled}
      testID={props.testID}
      accessibilityLabel={props.label}
      class={`min-h-10 flex-row items-center gap-2 rounded-(--radius) border px-3 py-2 ${
        props.checked ? "border-primary bg-primary/10" : "border-border bg-background"
      } disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring`}
    >
      <Text class={`text-base font-semibold ${props.checked ? "text-primary" : "text-muted-foreground"}`}>
        {props.checked ? "☑" : "☐"}
      </Text>
      <Text class="text-sm font-medium text-foreground">{props.label}</Text>
    </BaseButton>
  );
}

export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  disabled?: boolean;
  confirmTestID?: string;
}) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={({ open }) => {
        if (!open) props.onCancel();
      }}
      accessibilityLabel={props.title}
      presentation="pageSheet"
      class="w-full max-w-md self-center rounded-(--radius) bg-popover p-5"
      backdropClass="bg-foreground/30"
    >
      <View class="gap-4">
        <View class="gap-1">
          <Text class="text-lg font-semibold text-popover-foreground">{props.title}</Text>
          <Text class="text-sm text-muted-foreground">{props.message}</Text>
        </View>
        <View class="flex-row gap-3">
          <AppButton label="取消" variant="secondary" onPress={props.onCancel} grow />
          <AppButton
            label={props.confirmLabel ?? "确认清空"}
            variant="destructive"
            onPress={props.onConfirm}
            disabled={props.disabled}
            testID={props.confirmTestID}
            grow
          />
        </View>
      </View>
    </Dialog>
  );
}
