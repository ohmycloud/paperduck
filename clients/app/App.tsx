// Paperduck's multi-platform client: iOS, Android, macOS, Windows, Linux and the web,
// from one TSX code base on Native Shell (https://nsh.dev).
import { effect, lifecycle, mount, network, Scroll, Text, untracked, View, wakeCount } from "nsh";
import { Window } from "nsh/desktop";
import { ConnectPage } from "./pages/ConnectPage";
import { HomePage } from "./pages/HomePage";
import { connected, currentNotice, refresh, restore } from "./store";

function ConnectNotice() {
  return (
    <If when={currentNotice()}>
      {(notice) => (
        <View role="alert" testID="notice" class="w-full max-w-md self-center px-5">
          <Text class={`text-sm ${notice().kind === "error" ? "text-destructive" : "text-primary"}`}>{notice().text}</Text>
        </View>
      )}
    </If>
  );
}

function App() {
  restore();
  let previousState = untracked(lifecycle);
  let previousWake = untracked(wakeCount);
  let previouslyOnline = untracked(() => network().online);
  effect(() => {
    const state = lifecycle();
    const wake = wakeCount();
    const online = network().online;
    const resumed = previousState !== "active" || wake !== previousWake || !previouslyOnline;
    previousState = state;
    previousWake = wake;
    previouslyOnline = online;
    if (state === "active" && online && resumed) {
      untracked(() => { if (connected()) void refresh(); });
    }
  });
  return (
    <View class="flex-1 bg-background pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]">
      <If
        when={connected()}
        else={
          <Scroll class="flex-1" contentClass="pb-[env(keyboard-inset-height)]">
            <ConnectPage />
            <ConnectNotice />
          </Scroll>
        }
      >
        <HomePage />
      </If>
    </View>
  );
}

mount(() => (
  <Window id="main">
    <App />
  </Window>
));
