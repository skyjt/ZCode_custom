import { describe, expect, it } from "vitest";
import { parseGoalCompletionVerificationText } from "../src/tools/target.js";

describe("goal target contracts", () => {
  it("parses completion verification from fenced json responses", () => {
    expect(
      parseGoalCompletionVerificationText(
        '```json\n{"nextAction":"Run pnpm test","passed":false,"reason":"Missing evidence"}\n```',
      ),
    ).toEqual({
      nextAction: "Run pnpm test",
      passed: false,
      reason: "Missing evidence",
    });
  });

  it("parses completion verification when a fenced response is json-string encoded", () => {
    expect(
      parseGoalCompletionVerificationText(
        JSON.stringify(
          '```json\n{"nextAction":"","passed":true,"reason":"All requirements are complete."}\n```',
        ),
      ),
    ).toEqual({
      passed: true,
      reason: "All requirements are complete.",
    });
  });

  it.each([
    '{"passed":true}',
    '{"passed":true,"reason":" "}',
    '{"passed":"true","reason":"done","nextAction":"execute"}',
    '{"passed":true,"reason":"done","nextAction":"edit files"}',
    '{"passed":true,"reason":"done","nextAction":7}',
    '[{"passed":true,"reason":"done"}]',
    'invalid {"passed":true,"reason":"done"} response',
  ])("rejects incomplete or ambiguous verification %s", (text) => {
    const result = parseGoalCompletionVerificationText(text);
    expect(result.passed).toBe(false);
    expect(result.nextAction).toBeUndefined();
  });

  it("treats malformed verifier json as unverified", () => {
    expect(
      parseGoalCompletionVerificationText(
        '```json\n{"passed": true, "reason": "目标"继续修环境和做完所有开发"已全部完成。", "nextAction": ""}\n```',
      ),
    ).toEqual({
      passed: false,
      reason: "The completion verifier did not return valid JSON.",
    });
  });

  it("treats non-json verifier text as unverified", () => {
    expect(parseGoalCompletionVerificationText("done")).toEqual({
      passed: false,
      reason: "The completion verifier did not return valid JSON.",
    });
  });
});
