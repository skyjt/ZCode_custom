export {
  prepareTasksIndexStorage,
  verifyTasksIndexStorageIntegrity,
} from "#src/project-storage/startup.js";
export { hasTasksIndexWalFrames } from "#src/project-storage/startup-integrity.js";
export { markTasksStoragePrepared } from "#src/session/tasksDatabase/prepared.js";
export { getTasksIndexDatabasePath } from "#src/paths.js";
export { resolveDefaultAIbuddyAgentCommand } from "#src/aibuddy-agent/aibuddyAgentProcessManager.js";
export { resolveAIbuddyAgentSpawnCwd } from "#src/aibuddy-agent/aibuddyAgentSpawnCwd.js";

export {
  createSettingService,
  verifyConfiguredDataDirectoryMigrationOnStartup,
} from "#src/setting/settingService.js";
