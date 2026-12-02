import type { MavenProjectResult } from "./contract.js";

export const parentCoordinatesExample: MavenProjectResult = {
  project: {
    coordinates: "org.example:inventory:1.0",
    packaging: "jar",
    compiler: [{ name: "maven.compiler.target", value: "1.8" }],
    modules: { total: 0, items: [] },
    dependencies: { total: 0, items: [] },
  },
};
