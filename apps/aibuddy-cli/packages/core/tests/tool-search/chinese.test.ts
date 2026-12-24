import { expect, it } from "vitest";
import { AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE, type ToolSearchCandidate } from "@aibuddy/contracts";
import { searchTools } from "../../src/tool/search/contract.js";

const office = (plugin: string, toolName: string): ToolSearchCandidate => ({
  name: `mcp__plugin_${plugin}_${plugin}__${toolName}`,
  deferred: true,
  mcp: {
    serverName: `plugin:${plugin}:${plugin}`,
    pluginId: `${plugin}@${AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE}`,
    toolName,
  },
});

it("matches literal Chinese in hints or descriptions without broadening select or required terms", () => {
  const catalog = [
    { name: "SheetJoin", description: "批量合并报表并生成文件。", deferred: true },
    { name: "Budget", searchHint: "检索预算金额", deferred: true },
    { name: "Resident", description: "合并报表", deferred: false },
  ];
  for (const query of ["合并", "报表", "合并报表", "+合并 +报表", "请帮我合并报表"]) {
    expect(searchTools(query, catalog)).toEqual(["SheetJoin"]);
  }
  expect(searchTools("预算", catalog)).toEqual(["Budget"]);
  expect(searchTools("+合并 +预算", catalog)).toEqual([]);
  expect(searchTools("合并|报表", catalog)).toEqual([]);
  expect(searchTools("select:合并报表", catalog)).toEqual([]);
  expect(searchTools("select:Resident", catalog)).toEqual(["Resident"]);
});

it("matches Chinese intent against English metadata and respects the scoped catalog", () => {
  const merge = { name: "JoinRows", description: "Merge reports", deferred: true };
  const shot = { name: "mcp__uos_vision__screenshot", deferred: true };
  expect(searchTools("合并报表", [shot, merge])).toEqual(["JoinRows"]);
  expect(searchTools("汇总报表", [shot, merge])).toEqual(["JoinRows"]);
  expect(searchTools("帮我截屏", [shot, merge])).toEqual([shot.name]);
  expect(searchTools("帮我截屏", [merge])).toEqual([]);
});

const tools = ["documents", "pdf", "spreadsheets", "presentations"].flatMap((plugin) =>
  ["get_view", "open_document", "search_document", "read_document", "show_in_viewer"].map((name) =>
    office(plugin, name),
  ),
);
it.each([
  ["帮我打开汇总报表.PDF", "pdf", "open_document"],
  ["预览Word文件", "documents", "open_document"],
  ["帮我查找Excel中的产品编号", "spreadsheets", "search_document"],
  ["查找合同.docx中的签署日期", "documents", "search_document"],
  ["打开便携式文档", "pdf", "open_document"],
  ["读取演示文稿", "presentations", "read_document"],
  ["选中的幻灯片", "presentations", "get_view"],
  ["高亮预算.xlsx", "spreadsheets", "show_in_viewer"],
  ["汇总这十个表格", "spreadsheets", "open_document"],
  ["会议纪要.pptx", "presentations", "open_document"],
  ["核对工作簿里的公式", "spreadsheets", "read_document"],
])("ranks relevant local office actions for %s", (query, plugin, name) => {
  expect(searchTools(query, tools, 1)).toEqual([office(plugin, name).name]);
});

it("prefers actual local office tools and leaves lookalikes unchanged", () => {
  const sheet = office("spreadsheets", "open_document");
  const other = { name: "OnlineViewer", description: "打开表格", deferred: true };
  const fake = {
    ...sheet,
    mcp: { ...sheet.mcp!, pluginId: "spreadsheets@other" },
  };
  expect(searchTools("打开表格", [other, sheet], 1)).toEqual([sheet.name]);
  expect(searchTools("打开表格", [other, fake], 1)).toEqual([other.name]);
  const merge = { name: "SheetJoin", deferred: true, description: "Merge reports" };
  // 没有合并能力的五个查看器入口不能挤掉真正的处理工具。
  expect(searchTools("合并报表", [...tools, merge])).toContain(merge.name);
  expect(searchTools("+合并 表格", [sheet])).toEqual([]);
  expect(searchTools("打开表格", [{ ...sheet, deferred: false }])).toEqual([]);
});
