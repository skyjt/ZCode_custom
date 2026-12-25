import { z } from "zod";

const IDENTIFIER = /^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u;
const MAX_SYMBOL_LENGTH = 128;

export const querySchema = z
  .strictObject({
    mode: z.enum(["outline", "definition", "references"]),
    symbol: z
      .string()
      .max(MAX_SYMBOL_LENGTH)
      .refine(
        (value) => IDENTIFIER.test(value),
        "Use one identifier, without punctuation or a regular expression.",
      )
      .optional()
      .describe("Exact identifier for definition or references. Omit for outline."),
    path: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Source file or directory in this project. Defaults to the working directory."),
  })
  .refine(
    (query) => (query.mode === "outline" ? !query.symbol : !!query.symbol),
    "Provide symbol for definition and references only.",
  );

export const resultSchema = z.strictObject({
  scope: z.string(),
  scannedFiles: z.number(),
  skippedFiles: z.number(),
  partial: z.boolean(),
  matches: z.array(z.string()),
});

export type Query = z.infer<typeof querySchema>;
export type Result = z.infer<typeof resultSchema>;
