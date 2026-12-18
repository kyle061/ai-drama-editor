export interface MotionAssistantConfig {
  projectId: string;
  grant: { name: string } | null;
  backupName?: string;
  sampleClientConfig: { mcpServers: { ClipForge: { command: string; args: string[] } } } | null;
}

export type MotionAssistantAction = "authorize" | "revoke" | "restore";
