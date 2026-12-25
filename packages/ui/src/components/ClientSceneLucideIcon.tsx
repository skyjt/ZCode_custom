import { useEffect, useState, type ReactNode } from "react";
import type { LucideIcon, LucideProps } from "lucide-react";
import type { IconName } from "lucide-react/dynamic.mjs";

interface ClientSceneLucideIconProps extends Omit<LucideProps, "children"> {
  fallback: ReactNode;
  name?: string;
}

/** 按 Client Scenes 下发的 Lucide canonical 名称加载图标，未知名称保留调用方语义回退。 */
export function ClientSceneLucideIcon({
  fallback,
  name,
  ...iconProps
}: ClientSceneLucideIconProps) {
  const normalizedName = name?.trim();
  const [resolved, setResolved] = useState<{
    Icon: LucideIcon;
    name: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!normalizedName) return undefined;

    // 没有动态推荐项时无需在首屏解析整份图标名录。只接受库自身登记的名称。
    void import("lucide-react/dynamic.mjs")
      .then(({ dynamicIconImports }) => {
        if (cancelled || !Object.hasOwn(dynamicIconImports, normalizedName)) return undefined;
        return dynamicIconImports[normalizedName as IconName]();
      })
      .then((iconModule) => {
        if (!cancelled && iconModule) {
          setResolved({ Icon: iconModule.default, name: normalizedName });
        }
      })
      .catch(() => {
        if (!cancelled) setResolved(null);
      });

    return () => {
      cancelled = true;
    };
  }, [normalizedName]);

  if (!normalizedName || resolved?.name !== normalizedName) return fallback;

  const Icon = resolved.Icon;
  return <Icon {...iconProps} data-client-scene-lucide-icon={normalizedName} />;
}
