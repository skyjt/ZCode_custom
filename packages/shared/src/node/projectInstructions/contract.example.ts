import { readProjectInstructions } from "./contract.js";

export async function exampleProjectInstructions(workspacePath: string) {
  const { content } = await readProjectInstructions(workspacePath);
  return content;
}
