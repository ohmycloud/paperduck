import { effect, signal, Text, untracked, View } from "nsh";
import { AppButton, Card, TextField } from "../ui";
import { connect, isBusy, rememberedBaseUrl } from "../store";
import { browserServer } from "../environment";

/** Server address and household admin token. The token stays in memory only. */
export function ConnectPage() {
  const baseUrl = signal("");
  const token = signal("");
  // The remembered address arrives asynchronously from Storage; take it once, unless the user typed already.
  effect(() => {
    const saved = rememberedBaseUrl();
    if (saved && !untracked(baseUrl)) baseUrl.set(saved);
  });
  const submit = () => {
    connect(baseUrl(), token()).then((ok) => {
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
          placeholder="http://192.168.1.10:3000"
          keyboardType="url"
          testID="base-url"
        />
        <If when={browserServer() !== null}>
          <Text class="text-sm text-muted-foreground">Web 版使用当前网站的服务地址，无需另填 NAS 地址。</Text>
        </If>
        <TextField
          label="家庭管理令牌"
          value={token()}
          onChange={(value) => token.set(value)}
          placeholder="PAPERDUCK_ADMIN_TOKEN"
          masked
          testID="admin-token"
        />
        <AppButton label={isBusy() ? "连接中…" : "连接我的家"} onPress={submit} disabled={isBusy()} testID="connect" />
        <Text class="text-sm text-muted-foreground">
          局域网 MVP，非账号登录。令牌只保存在本次运行的内存中，退出或关闭应用即清除；只记住服务地址。
        </Text>
      </Card>
    </View>
  );
}
