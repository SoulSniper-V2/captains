/*
 * Every T3 Code contract Captains uses, from one place. T3 Code 0.1.18 split its contracts into
 * modules. For older versions, install.sh replaces this file with one that reads the old entry.
 */
export type { McpServerConfig, ThreadToolOverrides } from "@t3tools/contracts/agentTools";
export { EnvironmentId, type ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
export type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts/environment";
export type { ContextMenuItem } from "@t3tools/contracts/ipc";
export { clampManagedRuntimeMode } from "@t3tools/contracts/managedPolicy";
export type { ModelSelection } from "@t3tools/contracts/modelSelection";
export {
  isListedThreadLineage,
  type OrchestrationV2TurnItem,
  ThreadGroup,
} from "@t3tools/contracts/orchestrationV2";
export { ProjectIconColor } from "@t3tools/contracts/project";
export type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
export {
  type ScheduledTask,
  type ScheduledTaskSchedule,
  type ScheduledTaskUpsertSchedule,
  scheduledTaskThreadMode,
} from "@t3tools/contracts/scheduledTask";
export { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
export type { ServerSettings } from "@t3tools/contracts/settings";
