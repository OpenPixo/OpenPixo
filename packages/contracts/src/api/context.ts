/**
 * A topic of a skill (`SkillSummary.subSkills`) the user picked for one message. The daemon takes the
 * file from its own catalogue: a reference that names none of that skill's topics is dropped.
 */
export interface SkillTopicRef {
  skillId: string;
  /** `SkillSubSkill.file`, such as `references/health-bars.md`. */
  file: string;
}

export interface RunContextSelection {
  skillIds?: string[];
  /** Topics of the skills that go out in full with this message (`ChatRequest.skillId` and `skillIds`). */
  skillTopics?: SkillTopicRef[];
  pluginIds?: string[];
  mcpServerIds?: string[];
  connectorIds?: string[];
  workspaceItems?: WorkspaceContextItem[];
}

export type WorkspaceContextKind =
  | 'design-files'
  | 'design-system'
  | 'project'
  | 'local-code'
  | 'file'
  | 'folder'
  | 'project'
  | 'local-code'
  | 'browser'
  | 'terminal'
  | 'side-chat'
  | 'live-artifact';

export interface WorkspaceContextItem {
  id: string;
  kind: WorkspaceContextKind;
  label: string;
  tabId?: string;
  path?: string;
  absolutePath?: string;
  url?: string;
  title?: string;
}

export interface ProjectContextPluginRef {
  id: string;
  title: string;
  description?: string;
}

export interface ProjectContextMcpServerRef {
  id: string;
  label?: string;
  transport?: string;
  url?: string;
  command?: string;
}

export interface ProjectContextConnectorRef {
  id: string;
  name: string;
  provider?: string;
  category?: string;
  description?: string;
  status?: string;
  accountLabel?: string;
}
