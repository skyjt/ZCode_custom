import { type ComponentType, useEffect, useState } from "react";
import { useAIbuddyIntl } from "@/i18n/IntlProvider.js";

// 本地模块通常很快就绪。把加载状态限定在当前面板，避免 Suspense 在切换分类时
// 让已经可以操作的内容继续等待。只复用组件定义，每次进入都读取当下的 props 和服务。
export function lazySettingsComponent<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
) {
  type Loaded = { default: ComponentType<P> };
  let cached: Loaded | undefined;

  return function SettingsPanel(props: P) {
    const { intl } = useAIbuddyIntl();
    const [result, setResult] = useState<Loaded | { error: unknown } | undefined>(() => cached);
    useEffect(() => {
      if (result) return;
      let active = true;
      void load().then(
        (module) => {
          cached = module;
          if (active) setResult(module);
        },
        (error: unknown) => {
          if (active) setResult({ error });
        },
      );
      return () => {
        active = false;
      };
    }, [result]);

    if (!result) {
      return (
        <div
          className="flex h-full items-center justify-center bg-background text-ui-base text-foreground-subtle"
          role="status"
          aria-busy="true"
        >
          {intl.formatMessage({ id: "common.loading" })}
        </div>
      );
    }
    if ("error" in result) throw result.error;
    const Panel = result.default;
    return <Panel {...props} />;
  };
}

export const LazySettingsPage = lazySettingsComponent(async () => ({
  default: (await import("@/SettingsPage.js")).SettingsPage,
}));
