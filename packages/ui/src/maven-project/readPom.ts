import type { MavenProjectResult } from "./contract.js";

const POM_NAMESPACE = "http://maven.apache.org/POM/4.0.0";
const MAX_BYTES = 1024 * 1024;
const MAX_ROWS = 50;

function direct(parent: Element | undefined, name: string) {
  if (!parent) return [];
  return Array.from(parent.children).filter(
    (el) => el.localName === name && el.namespaceURI === parent.namespaceURI,
  );
}

function value(parent: Element | undefined, name: string) {
  const element = direct(parent, name)[0];
  return element && element.childElementCount === 0 ? element.textContent?.trim() || "" : "";
}

export async function readPom(file: File): Promise<MavenProjectResult> {
  if (file.size > MAX_BYTES) return { error: "tooLarge" };
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return { error: "readError" };
  }
  let xml: string;
  try {
    xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { error: "invalid" };
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return { error: "invalid" };
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const root = doc.documentElement;
  if (
    root.localName !== "project" ||
    (root.namespaceURI && root.namespaceURI !== POM_NAMESPACE) ||
    doc.getElementsByTagName("parsererror").length ||
    value(root, "modelVersion") !== "4.0.0" ||
    !value(root, "artifactId")
  )
    return { error: "invalid" };

  const parent = direct(root, "parent")[0];
  const fields = [
    value(root, "groupId") || value(parent, "groupId") || "—",
    value(root, "artifactId"),
    value(root, "version") || value(parent, "version") || "—",
  ];
  const properties = direct(root, "properties")[0];
  const compiler = [
    "maven.compiler.release",
    "maven.compiler.source",
    "maven.compiler.target",
    "java.version",
  ]
    .map((name) => ({ name, value: value(properties, name) }))
    .filter((entry) => entry.value);
  const modules = direct(direct(root, "modules")[0], "module");
  const dependencies = direct(direct(root, "dependencies")[0], "dependency");
  return {
    project: {
      coordinates: fields.join(":"),
      packaging: value(root, "packaging") || "jar",
      compiler,
      modules: {
        total: modules.length,
        items: modules.slice(0, MAX_ROWS).map((el) => el.textContent?.trim() || "—"),
      },
      dependencies: {
        total: dependencies.length,
        items: dependencies.slice(0, MAX_ROWS).map((dep) => ({
          coordinates: [value(dep, "groupId") || "—", value(dep, "artifactId") || "—"].join(":"),
          version: value(dep, "version"),
          scope: value(dep, "scope") || "compile",
        })),
      },
    },
  };
}
