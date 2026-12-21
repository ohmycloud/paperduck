import { effect, signal, Text, untracked, View } from "nsh";
import { AppButton, Card, CheckRow, TextField } from "../ui";
import { connect, isBusy, rememberedBaseUrl, rememberedToken } from "../store";
import { browserServer } from "../environment";

/** Server address and household admin token with optional local persistence. */
export function ConnectPage() {
  const baseUrl = signal("");
  const token = signal("");
  const remember = signal(false);
  // The remembered address arrives asynchronously from Storage; take it once, unless the user typed already.
  effect(() => {
    const saved = rememberedBaseUrl();
    if (saved && !untracked(baseUrl)) baseUrl.set(saved);
  });
  effect(() => {
    if (rememberedToken()) remember.set(true);
  });
  const submit = () => {
    connect(baseUrl(), token(), remember()).then((ok) => {
      if (ok) token.set("");
    });
  };
  return (
    <View class="w-full max-w-md gap-6 self-center px-5 py-10">
      <View class="gap-2">
        <Text class="text-xs font-medium tracking-widest text-muted-foreground">PAPERDUCK / 家的日常</Text>
        <Text class="text-3xl font-semibold text-foreground">把家的小事，记在这里。</Text>
      </View>
      <Card>
        <TextField
          label="服务地址"
          value={baseUrl()}
          onChange={(value) => baseUrl.set(value)}
          placeholder="http://192.168.1.1:3000"
          keyboardType="url"
          testID="base-url"
        />
        <If when={browserServer() !== null}>
          <Text class="text-sm text-muted-foreground">Web 版使用当前网站的服务地址，无需另填地址。</Text>
        </If>
        <TextField
          label="家庭管理令牌"
          value={token()}
          onChange={(value) => token.set(value)}
          placeholder="输入令牌"
          masked
          testID="admin-token"
        />
        <CheckRow
          label="记住令牌（保存在本机）"
          checked={remember()}
          onToggle={() => remember.update((v) => !v)}
          disabled={isBusy()}
          testID="remember-token"
        />
        <AppButton label={isBusy() ? "连接中…" : "连接我的家"} onPress={submit} disabled={isBusy()} testID="connect" />
        <Text class="text-sm text-muted-foreground">
          首版仅用于可信局域网；未勾选“记住令牌”时，令牌只保存在本次运行内存中，点击退出会立即清除。
        </Text>
      </Card>
    </View>
  );
}
