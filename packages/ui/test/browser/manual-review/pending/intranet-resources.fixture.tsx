import { createRoot } from "react-dom/client";
import { AIbuddyIntlProvider } from "@/i18n/IntlProvider.js";
import { ConversationDraftSuggestedPrompts } from "@/v4/ConversationDraftSuggestedPrompts.js";
import { getRecommendedPromptPool } from "@/v4/featureSuggestedPrompts.js";
import { ProviderLogo } from "@/settings/model-provider-section/ProviderLogo.js";
import { PluginIcon } from "@/components/PluginIcon.js";
import { isTrustedImageUrl, buildStoreItems } from "@/settings/pluginStoreListing.js";
import { mermaid } from "@/lib/lazyMermaid.js";
import { highlightCode } from "@/lib/shikiHighlighter.js";
import "@/styles.css";

const remote = "https://cdn.example.invalid/old.png";
const marketplace = "zcode-plugins-official";
const ids = [
  "image-search@" + marketplace,
  "zcode-site@" + marketplace,
  "documents@" + marketplace,
  "intranet-skills@" + marketplace,
  "image-search@personal",
];
const store = buildStoreItems({
  availablePlugins: ids.map((id) => ({
    id,
    name: id.split("@")[0]!,
    marketplace: id.split("@")[1]!,
    installed: true,
  })),
  installedPlugins: [],
  plugins: [],
  marketplaces: [],
  marketplaceAvailabilityKnown: true,
  restorableBuiltins: [],
});
const mobile = window.innerWidth < 600;
const pools = [getRecommendedPromptPool(false), getRecommendedPromptPool(true)];
createRoot(document.getElementById("root")!).render(
  <AIbuddyIntlProvider initialLocale={mobile ? "en-US" : "zh-CN"}>
    {pools.map((items, index) => (
      <section key={index}>
        <ConversationDraftSuggestedPrompts
          items={items}
          layout="list"
          onSelect={(item) => {
            document.body.dataset.selected = item.id;
          }}
        />
      </section>
    ))}
    <div id="models">
      <ProviderLogo logo={{ type: "builtin", key: "openai" }} />
    </div>
    <div id="icons">
      <PluginIcon pluginId={"documents@" + marketplace} src={remote} />
      <PluginIcon pluginId="sample@personal" src={remote} />
    </div>
  </AIbuddyIntlProvider>,
);

// 浏览器实际执行高亮和图形渲染，检查按需下载的分块同样来自本机。
async function renderOffline() {
  const { svg } = await mermaid
    .getMermaid({ startOnLoad: false })
    .render("local-flow", "graph LR\nFile-->Report");
  const code = await new Promise<boolean>((resolve) =>
    highlightCode("const sum = 2 + 3", "typescript", "github-light", (result) => {
      resolve(new Set(result.tokens.flat().map((token) => token.color)).size > 1);
    }),
  );
  const fonts = await document.fonts.load("16px KaTeX_Main");
  Object.assign(window, {
    offlineResult: {
      store: store.map((item) => item.id),
      code,
      formula: fonts.length > 0,
      diagram: svg.includes("<svg") && svg.includes("Report"),
      remote: isTrustedImageUrl(remote),
      counts: pools.map((pool) => pool.length),
    },
  });
}
void renderOffline();
