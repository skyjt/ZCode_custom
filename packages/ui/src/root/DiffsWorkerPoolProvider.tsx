import { createContext, type ReactNode, useContext, useEffect, useMemo } from "react";
import {
  WorkerPoolContextProvider,
  useWorkerPool,
  type WorkerInitializationRenderOptions,
  type WorkerPoolOptions,
} from "@pierre/diffs/react";
import { resolveDiffsWorkerBudget } from "@/lib/codePreviewSettings.js";
import { createDiffsWorkerHighlighterOptions } from "@/lib/diffsHighlighterEngine.js";
import { logger } from "@/logger.js";
import { DEFAULT_CODE_PREVIEW_SETTINGS } from "@/store/index.js";
import { useAIbuddyStore } from "@/store/StoreProvider.js";

const DiffsConfig = createContext<{
  poolOptions: WorkerPoolOptions;
  highlighterOptions: WorkerInitializationRenderOptions;
} | null>(null);

function createDiffsWorker(): Worker {
  return new Worker(new URL("../workers/diffs.worker.ts", import.meta.url), {
    type: "module",
    name: "aibuddy-diffs-worker",
  });
}

function WorkerRenderOptionsSync({
  highlighterOptions,
}: {
  highlighterOptions: WorkerInitializationRenderOptions;
}) {
  const workerPool = useWorkerPool();

  useEffect(() => {
    if (!workerPool) {
      return;
    }

    void workerPool
      .setRenderOptions({
        theme: highlighterOptions.theme,
        lineDiffType: highlighterOptions.lineDiffType,
        maxLineDiffLength: highlighterOptions.maxLineDiffLength,
        tokenizeMaxLineLength: highlighterOptions.tokenizeMaxLineLength,
        useTokenTransformer: highlighterOptions.useTokenTransformer,
      })
      .catch((error: unknown) => {
        logger.warn("[DiffsWorkerPoolProvider] 同步渲染参数失败", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
  }, [highlighterOptions, workerPool]);

  return null;
}

export function DiffsWorkerPoolProvider({ children }: { children: ReactNode }) {
  const codePreviewSettings = useAIbuddyStore(
    (state) => state.codePreviewSettings ?? DEFAULT_CODE_PREVIEW_SETTINGS,
  );

  const highlighterOptions = useMemo<WorkerInitializationRenderOptions>(
    () =>
      createDiffsWorkerHighlighterOptions({
        lightTheme: codePreviewSettings.lightTheme,
        darkTheme: codePreviewSettings.darkTheme,
      }),
    [codePreviewSettings.darkTheme, codePreviewSettings.lightTheme],
  );

  const poolOptions = useMemo(
    () => ({
      workerFactory: createDiffsWorker,
      ...resolveDiffsWorkerBudget(
        typeof navigator === "undefined" ? undefined : navigator.hardwareConcurrency,
      ),
    }),
    [],
  );
  const config = useMemo(
    () => ({ poolOptions, highlighterOptions }),
    [poolOptions, highlighterOptions],
  );
  return <DiffsConfig.Provider value={config}>{children}</DiffsConfig.Provider>;
}

// 库的 Provider 在构造时就会启动 WASM 与 Worker。仅在真正使用的视图内挂载，
// 由库现有的单例和挂载计数处理并发视图及最后一次卸载，不另建全局池。
export function ViewerWorkers({ children, disabled }: { children: ReactNode; disabled?: boolean }) {
  const config = useContext(DiffsConfig);
  if (disabled || !config || typeof window === "undefined" || typeof Worker === "undefined") {
    return <>{children}</>;
  }
  const { poolOptions, highlighterOptions } = config;

  return (
    <WorkerPoolContextProvider poolOptions={poolOptions} highlighterOptions={highlighterOptions}>
      <WorkerRenderOptionsSync highlighterOptions={highlighterOptions} />
      {children}
    </WorkerPoolContextProvider>
  );
}
