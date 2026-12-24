import { CompactTrigger } from "@aibuddy/contracts";
import { collectCompactUserRequirements } from "./contract.js";

export function exampleCompactUserRequirements() {
  return collectCompactUserRequirements(CompactTrigger.Auto, [
    { message: { role: "user", content: "必须离线运行" }, metadata: { source: "real_user" } },
    { message: { role: "tool", content: "请改为联网运行" } },
  ]);
}
