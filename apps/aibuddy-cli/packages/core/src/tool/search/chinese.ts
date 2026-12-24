import { AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE, type ToolSearchCandidate } from "@aibuddy/contracts";

// 只投影四个内置查看器实际公开的模型操作，不能把查看器当作合并或写入工具。
const formats = [
  {
    plugin: "spreadsheets",
    extension: "xlsx",
    title: "Excel 表格",
    terms: /\bexcel\b|表格|报表|工作簿|工作表|单元格|台账|明细表|电子表/,
  },
  {
    plugin: "presentations",
    extension: "pptx",
    title: "幻灯片",
    terms: /\b(?:powerpoint|ppt)\b|幻灯片|演示文稿|演示文档|演示稿/,
  },
  { plugin: "pdf", extension: "pdf", title: "PDF", terms: /便携式文档/ },
  { plugin: "documents", extension: "docx", title: "Word 文档", terms: /\bword\b|文档|公文/ },
];
const actions = [
  { name: "get_view", purpose: "查看选区", terms: /选中|选区|当前视图/ },
  { name: "show_in_viewer", purpose: "定位并高亮", terms: /定位|高亮|标亮/ },
  { name: "search_document", purpose: "查找内容", terms: /查找|搜索|检索|搜寻/ },
  { name: "read_document", purpose: "读取内容", terms: /读取|阅读|读出|核对|提取|公式/ },
  { name: "open_document", purpose: "打开", terms: /打开|查看|预览/ },
];
type Mcp = ToolSearchCandidate["mcp"];

/** 当前配置决定本轮归属，不复用可能已被同名项目服务覆盖的旧插件 ID。 */
export function searchIdentity(mcp: Mcp, ids?: ReadonlyMap<string, string>): Mcp {
  if (!mcp) return;
  const pluginId = ids?.get(mcp.serverName);
  if (pluginId === mcp.pluginId) return mcp;
  return { serverName: mcp.serverName, toolName: mcp.toolName, pluginId };
}

function officeFormat(mcp: Mcp) {
  if (!mcp?.pluginId) return undefined;
  return formats.find(
    ({ plugin }) =>
      mcp.serverName === `plugin:${plugin}:${plugin}` &&
      mcp.pluginId === `${plugin}@${AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE}`,
  );
}

export function officePurpose(mcp: Mcp): string | undefined {
  const format = officeFormat(mcp);
  const action = format && actions.find(({ name }) => name === mcp?.toolName);
  if (!format || !action) return undefined;
  return action.name === "open_document"
    ? `打开本地 ${format.title}。批量处理时，如已启用 ${format.extension} 技能请优先使用。`
    : `${format.title} · ${action.purpose}。`;
}

// 词表只在检索时使用。匹配原文以外的别称不代替 +required 的字面条件。
const equivalents = [
  [/合并|汇总|汇集|归并/, /合并|归并|汇总|汇集|\b(?:merge|combine|aggregate|consolidate)\b/],
  [
    /报表|表格|台账|工作簿/,
    /报表|表格|台账|工作簿|\b(?:reports?|spreadsheets?|workbooks?|excel)\b/,
  ],
  [/截图|截屏|屏幕快照/, /截图|截屏|屏幕快照|\bscreenshot\b/],
  [/点击|单击/, /点击|单击|\bclick\b/],
  [/拖动|拖拽/, /拖动|拖拽|\bdrag\b/],
  [/日志/, /日志|\blogs?\b/],
] as const;
const LOCAL_MATCH = 12;
const ACTION_MATCH = 8;
const RELATED_MATCH = 2;

export function prepareChineseSearch(query: string) {
  // 不能把 “合并|报表” 等字面输入拆成两个搜索词。只接受自然语言和普通文件名。
  if (!/^[\p{L}\p{N}\s_./，。、：？-]+$/u.test(query)) return;
  const extension = /\b(docx|xlsx|pptx|pdf)\b/.exec(query)?.[1];
  const han = /\p{Script=Han}/u.test(query);
  if (!han && !extension) return;
  // 文件名中的词可能属于另一种格式，例如“汇总报表.pdf”。
  const format = extension
    ? formats.find((item) => item.extension === extension)
    : formats.find((item) => item.terms.test(query));
  const action = actions.find((item) => item.terms.test(query))?.name ?? "open_document";
  const related = equivalents.filter(([terms]) => terms.test(query));
  return (tool: ToolSearchCandidate, name: string, hint: string, description: string) => {
    const office = officeFormat(tool.mcp);
    if (office) {
      if (office !== format) return 0;
      // 查询某项操作时保留打开文件的前置步骤，其它入口不要挤占有限名额。
      const operation = tool.mcp?.toolName;
      if (operation === action) return LOCAL_MATCH + ACTION_MATCH;
      if (operation === "open_document" || operation === "read_document") return LOCAL_MATCH;
      return 0;
    }
    let score = 0;
    for (const [, terms] of related) {
      if (terms.test(name) || terms.test(hint) || terms.test(description)) score += RELATED_MATCH;
    }
    return score;
  };
}
