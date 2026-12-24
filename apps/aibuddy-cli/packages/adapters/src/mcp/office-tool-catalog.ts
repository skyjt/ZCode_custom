import { AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE, type McpServerConfig } from "@aibuddy/contracts";
import { AIBUDDY_PLUGIN_ID_ENV_KEY } from "@aibuddy/shared";

// 离线发现只携带 tools/list 的展示字段。四个插件共享 schema，措辞与定位示例随格式变化。
// 调整 office-runtime 的工具时运行 mcp-office-on-demand.test.ts，与四个实际 stdio 服务逐项比较。
const profiles = {
  documents: {
    at: "Optional location to show, e.g. p:12.",
    anchor:
      "Document anchor: <workspace-relative path>#<location>, e.g. report.docx#p:12. Omit #<location> for the whole document.",
    open_document:
      "Open a .docx file from the workspace in the Documents viewer panel, which the user sees. Optionally jump to a location. Returns the document's outline and how to address locations in it. Use this when the user wants to view, review or discuss a Word file.",
    read_document:
      "Read a document you are discussing with the user in the Documents panel, or one location in it, as text: Word paragraphs and tables (markdown). Use it to answer about the open document or anchors the user referenced. Open the document with open_document first. Each block is prefixed with its location, an anchor the panel understands: cite it or pass it to show_in_viewer, with an exact `quote` copied from the text to highlight a phrase. Long results are paged: call again with the returned cursor. To extract or process Word files outside the panel, use the `docx` skill instead.",
    search_document:
      "Find text (case-insensitive) in a document you are discussing with the user in the Documents panel. Open the document with open_document first. Returns matching locations as anchors with a snippet each; pass them to read_document or show_in_viewer. To search or extract Word files outside the panel, use the `docx` skill instead.",
    show_in_viewer:
      "Point the user at specific places in a document: the Documents panel opens the document, scrolls to the first target and highlights all targets. Use it whenever your answer refers to a particular paragraph. All anchors must be in the same document. `quote` highlights that exact text inside the location (best for long paragraphs).",
    get_view:
      'See what the user is looking at in the Documents panel: the open document, the visible location and the user\'s current selection with its text. Call this when the user says "this", "here" or "the selected …" about a document.',
    list_documents: "List Word files in the workspace for the viewer's file picker.",
  },
  pdf: {
    at: "Optional location to show, e.g. page:5.",
    anchor:
      "Document anchor: <workspace-relative path>#<location>, e.g. paper.pdf#page:5. Omit #<location> for the whole document.",
    open_document:
      "Open a .pdf file from the workspace in the PDF viewer panel, which the user sees. Optionally jump to a location. Returns the document's outline and how to address locations in it. Use this when the user wants to view, review or discuss a PDF file.",
    read_document:
      "Read a document you are discussing with the user in the PDF panel, or one location in it, as text: PDF page text. Use it to answer about the open document or anchors the user referenced. Open the document with open_document first. Each block is prefixed with its location, an anchor the panel understands: cite it or pass it to show_in_viewer, with an exact `quote` copied from the text to highlight a phrase. Long results are paged: call again with the returned cursor. To extract or process PDF files outside the panel, use the `pdf` skill instead.",
    search_document:
      "Find text (case-insensitive) in a document you are discussing with the user in the PDF panel. Open the document with open_document first. Returns matching locations as anchors with a snippet each; pass them to read_document or show_in_viewer. To search or extract PDF files outside the panel, use the `pdf` skill instead.",
    show_in_viewer:
      "Point the user at specific places in a document: the PDF panel opens the document, scrolls to the first target and highlights all targets. Use it whenever your answer refers to a particular page. All anchors must be in the same document. `quote` highlights that exact text inside the location (best for PDF pages).",
    get_view:
      'See what the user is looking at in the PDF panel: the open document, the visible location and the user\'s current selection with its text. Call this when the user says "this", "here" or "the selected …" about a document.',
    list_documents: "List PDF files in the workspace for the viewer's file picker.",
  },
  presentations: {
    at: "Optional location to show, e.g. slide:3.",
    anchor:
      "Document anchor: <workspace-relative path>#<location>, e.g. deck.pptx#slide:3. Omit #<location> for the whole document.",
    open_document:
      "Open a .pptx file from the workspace in the Presentations viewer panel, which the user sees. Optionally jump to a location. Returns the document's outline and how to address locations in it. Use this when the user wants to view, review or discuss a PowerPoint file.",
    read_document:
      "Read a document you are discussing with the user in the Presentations panel, or one location in it, as text: slides with their shapes and speaker notes. Use it to answer about the open document or anchors the user referenced. Open the document with open_document first. Each block is prefixed with its location, an anchor the panel understands: cite it or pass it to show_in_viewer, with an exact `quote` copied from the text to highlight a phrase. Long results are paged: call again with the returned cursor. To extract or process PowerPoint files outside the panel, use the `pptx` skill instead.",
    search_document:
      "Find text (case-insensitive) in a document you are discussing with the user in the Presentations panel. Open the document with open_document first. Returns matching locations as anchors with a snippet each; pass them to read_document or show_in_viewer. To search or extract PowerPoint files outside the panel, use the `pptx` skill instead.",
    show_in_viewer:
      "Point the user at specific places in a document: the Presentations panel opens the document, scrolls to the first target and highlights all targets. Use it whenever your answer refers to a particular slide or shape. All anchors must be in the same document. `quote` highlights that exact text inside the location (best for long passages).",
    get_view:
      'See what the user is looking at in the Presentations panel: the open document, the visible location and the user\'s current selection with its text. Call this when the user says "this", "here" or "the selected …" about a document.',
    list_documents: "List PowerPoint files in the workspace for the viewer's file picker.",
  },
  spreadsheets: {
    at: "Optional location to show, e.g. Revenue!B2:F9.",
    anchor:
      "Document anchor: <workspace-relative path>#<location>, e.g. model.xlsx#Revenue!B2:F9. Omit #<location> for the whole document.",
    open_document:
      "Open a .xlsx file from the workspace in the Spreadsheets viewer panel, which the user sees. Optionally jump to a location. Returns the document's outline and how to address locations in it. Use this when the user wants to view, review or discuss an Excel file.",
    read_document:
      "Read a document you are discussing with the user in the Spreadsheets panel, or one location in it, as text: spreadsheet cells as a grid with formulas. Use it to answer about the open document or anchors the user referenced. Open the document with open_document first. Each block is prefixed with its location, an anchor the panel understands: cite it or pass it to show_in_viewer, with an exact `quote` copied from the text to highlight a phrase. Long results are paged: call again with the returned cursor. To extract or process Excel files outside the panel, use the `xlsx` skill instead.",
    search_document:
      "Find text (case-insensitive) in a document you are discussing with the user in the Spreadsheets panel. Open the document with open_document first. Returns matching locations as anchors with a snippet each; pass them to read_document or show_in_viewer. To search or extract Excel files outside the panel, use the `xlsx` skill instead.",
    show_in_viewer:
      "Point the user at specific places in a document: the Spreadsheets panel opens the document, scrolls to the first target and highlights all targets. Use it whenever your answer refers to a particular cell range. All anchors must be in the same document. `quote` highlights that exact text inside the location (best for long passages).",
    get_view:
      'See what the user is looking at in the Spreadsheets panel: the open document, the visible location and the user\'s current selection with its text. Call this when the user says "this", "here" or "the selected …" about a document.',
    list_documents: "List Excel files in the workspace for the viewer's file picker.",
  },
};

export function officeToolDefinitions(serverName: string, config: McpServerConfig) {
  if (
    config.type !== "stdio" ||
    config.enabled === false ||
    config.source?.kind !== "builtin" ||
    config.isolation !== "workspace" ||
    config.auth
  )
    return undefined;
  // 服务名本身不能证明来源。插件 ID 由插件解析器在展开 manifest 后写入。
  const plugin = serverName.split(":")[1];
  if (
    !plugin ||
    !Object.hasOwn(profiles, plugin) ||
    serverName !== `plugin:${plugin}:${plugin}` ||
    config.env?.[AIBUDDY_PLUGIN_ID_ENV_KEY] !== `${plugin}@${AIBUDDY_OFFICIAL_PLUGIN_MARKETPLACE}`
  )
    return undefined;
  const profile = profiles[plugin as keyof typeof profiles];
  const path = {
    type: "string",
    minLength: 1,
    maxLength: 1000,
    description: "Workspace-relative path of the file.",
  };
  const anchor = { type: "string", minLength: 1, maxLength: 1200, description: profile.anchor };
  const id = {
    type: "string",
    format: "uuid",
    pattern:
      "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$",
  };
  const file = { type: "string", minLength: 1, maxLength: 1000 };
  const viewId = { type: "string", minLength: 1, maxLength: 300 };
  return [
    tool(
      "open_document",
      profile.open_document,
      ["model", "app"],
      { path, at: { description: profile.at, type: "string", maxLength: 300 } },
      ["path"],
    ),
    tool(
      "read_document",
      profile.read_document,
      ["model"],
      {
        anchor,
        cursor: {
          description: "Cursor from a previous result to continue reading.",
          type: "integer",
          minimum: 0,
          maximum: Number.MAX_SAFE_INTEGER,
        },
      },
      ["anchor"],
    ),
    tool(
      "search_document",
      profile.search_document,
      ["model"],
      {
        path,
        query: { type: "string", minLength: 1, maxLength: 200 },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
      ["path", "query"],
    ),
    tool(
      "show_in_viewer",
      profile.show_in_viewer,
      ["model"],
      {
        targets: {
          minItems: 1,
          maxItems: 20,
          type: "array",
          items: {
            type: "object",
            properties: { anchor, quote: { type: "string", maxLength: 500 } },
            required: ["anchor"],
          },
        },
        note: {
          description:
            "Optional short caption shown in the dedicated Agent panel next to the highlight; manual document windows are not retargeted.",
          type: "string",
          maxLength: 500,
        },
      },
      ["targets"],
    ),
    tool("get_view", profile.get_view, ["model"], {
      viewId: {
        description: "Viewer ID from a previous ambiguous get_view result.",
        type: "string",
        maxLength: 300,
      },
    }),
    tool(
      "begin_file_import",
      "Begin importing a file explicitly selected by the user into a workspace copy.",
      ["app"],
      {
        name: { type: "string", minLength: 1, maxLength: 255 },
        size: { type: "integer", minimum: 1, maximum: 104857600 },
      },
      ["name", "size"],
    ),
    tool(
      "write_file_import",
      "Append a selected file chunk at its expected offset.",
      ["app"],
      {
        id,
        offset: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
        data: { type: "string", maxLength: 5592408, pattern: "^[A-Za-z0-9+/]*={0,2}$" },
      },
      ["id", "offset", "data"],
    ),
    tool(
      "finish_file_import",
      "Finish a selected file import and return the workspace copy path.",
      ["app"],
      { id },
      ["id"],
    ),
    tool("cancel_file_import", "Remove an incomplete file import.", ["app"], { id }, ["id"]),
    tool("list_documents", profile.list_documents, ["app"], {
      limit: { type: "integer", minimum: 1, maximum: 1000 },
    }),
    tool(
      "load_document",
      "Load a document for rendering in the viewer: returns its info and a handle to read the bytes.",
      ["app"],
      { path: file },
      ["path"],
    ),
    tool(
      "check_document",
      "Return a document's current revision so the viewer can tell when the file changed on disk.",
      ["app"],
      { path: file },
      ["path"],
    ),
    tool(
      "get_viewer",
      "Return the document the viewer should show (set by the agent or the user).",
      ["app"],
      {},
    ),
    tool(
      "report_view",
      "Record the user's current location and selection in the viewer.",
      ["app"],
      {
        viewId,
        path: file,
        at: { anyOf: [{ type: "string", maxLength: 300 }, { type: "null" }] },
        selection: {
          anyOf: [
            {
              type: "object",
              properties: { at: viewId, text: { type: "string", maxLength: 20000 } },
              required: ["at", "text"],
            },
            { type: "null" },
          ],
        },
      },
      ["path"],
    ),
    tool("release_view", "Release a viewer report when its page leaves.", ["app"], { viewId }, [
      "viewId",
    ]),
  ];
}

function tool(
  name: string,
  description: string,
  visibility: ("app" | "model")[],
  properties: Record<string, unknown>,
  required?: string[],
) {
  return {
    name,
    description,
    _meta: { ui: { visibility } },
    inputSchema: {
      type: "object",
      properties,
      ...(required ? { required } : {}),
      $schema: "http://json-schema.org/draft-07/schema#",
    },
  };
}
