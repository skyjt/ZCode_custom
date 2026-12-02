export interface MavenProjectSummary {
  coordinates: string;
  packaging: string;
  compiler: { name: string; value: string }[];
  modules: { total: number; items: string[] };
  dependencies: {
    total: number;
    items: { coordinates: string; version: string; scope: string }[];
  };
}

export type MavenProjectResult =
  | { project: MavenProjectSummary }
  | { error: "tooLarge" | "invalid" | "readError" };
