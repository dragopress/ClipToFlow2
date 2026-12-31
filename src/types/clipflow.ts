export type AppScreen = 'dashboard' | 'pipeline' | 'sources' | 'settings';

export type TopicId = 'cosmos' | 'evolution' | 'morality' | 'miracles' | 'other';
export type ThemePreference = 'any' | Exclude<TopicId, 'other'>;
export type UiLanguage = 'bilingual' | 'en' | 'ar';

export type SourceStatus = 'new' | 'used' | 'review';

export type CampaignRuleStatus = 'pass' | 'warn' | 'fail';

export interface CampaignRuleCheck {
  label: string;
  status: CampaignRuleStatus;
  detail: string;
}

export interface CustomTopic {
  id: string;
  label: string;
  labelAr: string;
  tag: string;
  sourceId?: string;
  campaignName?: string;
  requiredHashtags?: string[];
  createdAt: string;
}

export type ReferenceMaterialKind = 'doc' | 'video' | 'image';

export interface CampaignReferenceMaterial {
  url: string;
  kind: ReferenceMaterialKind;
  title: string;
  source?: 'page' | 'rules' | 'ai';
  isSourceFootage?: boolean;
}

export type CampaignKind = 'clipping' | 'ugc';

export interface CampaignInspection {
  title: string;
  url: string;
  license: string;
  permission: boolean;
  campaignKind?: CampaignKind;
  cpmUsd?: number;
  submissionWindowMin?: number;
  requiredHashtags: string[];
  bannedContentRules: string[];
  rulesSummary: string;
  urlAccessible: boolean;
  checkedAt: string;
  checks: CampaignRuleCheck[];
  suggestedTopics?: Array<{
    label: string;
    labelAr?: string;
    tag?: string;
  }>;
  referenceMaterials?: CampaignReferenceMaterial[];
}

export interface SourceItem {
  id: string;
  title: string;
  url: string;
  license: string;
  permission: boolean;
  status: SourceStatus;
  category?: 'debate' | 'campaign';
  campaignKind?: CampaignKind;
  createdAt: string;
  campaignRules?: CampaignInspection;
}

export type ClipStatus = 'review' | 'scheduled' | 'published' | 'rejected' | 'blocked';

export type SubmissionStatus =
  | 'not_submitted'
  | 'submitted'
  | 'approved'
  | 'paid'
  | 'rejected';

export type PublishPlatform = 'instagram' | 'tiktok' | 'youtube';

export type PlatformPublishState =
  | 'queued'
  | 'uploading'
  | 'processing'
  | 'sent_to_inbox'
  | 'published'
  | 'error';

export interface PlatformPublishRecord {
  state: PlatformPublishState;
  remoteId?: string;
  permalink?: string;
  message?: string;
  updatedAt: string;
}

export type PlatformCategory =
  | 'youtube_shorts'
  | 'instagram_reels'
  | 'tiktok'
  | 'linkedin'
  | 'x_video';

export type ComplianceBadgeId =
  | 'brand_safe'
  | 'neutral_balanced'
  | 'disclosure_required'
  | 'age_appropriate'
  | 'copyright_check'
  | 'sensitive_topic'
  | 'needs_review';

export interface ClipPlatformCategoryTag {
  platform: PlatformCategory;
  category: string;
  fitScore: number; // 0..100
}

export interface ClipComplianceBadge {
  id: ComplianceBadgeId;
  label: string;
  tone: 'emerald' | 'amber' | 'red';
  reason: string;
}

export interface ClipAutoTagResult {
  campaignTags: string[];
  platformCategories: ClipPlatformCategoryTag[];
  complianceBadges: ClipComplianceBadge[];
  summary: string;
  analyzedAt: string;
  model: string;
}

export interface ClipItem {
  id: string;
  sourceId: string;
  sourceTitle: string;
  topic: TopicId;
  timeRange: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  hook: string;
  caption: string;
  transcriptSnippet: string;
  scheduleSlot: string;
  status: ClipStatus;
  views: number;
  comments: number;
  likes: number;
  hashtags: string[];
  createdAt: string;
  publishedAt?: string;
  permalink?: string;
  campaignName?: string;
  cpmUsd?: number;
  submissionDeadlineAt?: string;
  submissionStatus?: SubmissionStatus;
  payoutAmountUsd?: number;
  episodeTranscript?: string;
  storyboardScenes?: ReelScene[];
  customTopicId?: string;
  customTopicLabel?: string;
  customTopicTag?: string;
  publishStatus?: Partial<Record<PublishPlatform, PlatformPublishRecord>>;
  autoTags?: ClipAutoTagResult;
}

export interface MomentCandidate {
  startSec: number;
  endSec: number;
  durationSec: number;
  topic: TopicId;
  hook: string;
  caption: string;
  transcriptSnippet: string;
  balanceScore: number;
  reason: string;
}

export interface CampaignPublishPayload {
  permalink?: string;
  campaignName?: string;
  cpmUsd?: number;
  startTimer?: boolean;
}

export type ReelVisualStyle = 'cosmos' | 'soundwave' | 'minimal' | 'debate_split';

export interface ReelScene {
  role: 'hook' | 'side_a' | 'side_b' | 'ending';
  startSec: number;
  endSec: number;
  label: string;
  caption: string;
  visualPrompt: string;
}

export interface ReelVideoScript {
  title: string;
  hook: string;
  durationSec: number;
  style: ReelVisualStyle;
  accentHex: string;
  bgHex: string;
  scenes: ReelScene[];
  neutralityNote: string;
}

export type VisualBgMotif =
  | 'nebula_drift'
  | 'aurora_columns'
  | 'kinetic_grid'
  | 'harmonic_waves'
  | 'golden_particles'
  | 'prism_beams';

export interface VisualBgSceneBeat {
  role: ReelScene['role'];
  label: string;
  colorHex: string;
  accentHex: string;
  intensity: number;
  motionNote: string;
}

export interface VisualBackgroundPlan {
  title: string;
  mood: string;
  motif: VisualBgMotif;
  primaryHex: string;
  secondaryHex: string;
  accentHex: string;
  bgHex: string;
  speed: number;
  density: number;
  source: 'ai' | 'offline';
  sceneBeats: VisualBgSceneBeat[];
}

export interface ContentPack {
  topic: TopicId;
  episodeTranscript: string;
  captionTranscript: string;
  hooks: string[];
  instagramCaption: string;
  hashtags: string[];
  storyboardScenes: ReelScene[];
  neutralityNote: string;
}

export type TopicPlanMode = 'double_down' | 'balanced';

export interface PlannedTopicItem {
  id: string;
  dayLabel: string;
  scheduleSlot: string;
  topic: Exclude<TopicId, 'other'>;
  angle: string;
  hook: string;
  caption: string;
  sideA: string;
  sideB: string;
  hashtags: string[];
  topicLabel?: string;
  topicTag?: string;
  campaignName?: string;
  campaignSourceId?: string;
}

export type NodeStatus = 'idle' | 'running' | 'success' | 'blocked' | 'skipped';

export type PipelineNodeKind =
  | 'schedule'
  | 'sources'
  | 'transcribe'
  | 'topic_finder'
  | 'moment'
  | 'hook'
  | 'duplicate_check'
  | 'cut'
  | 'captions'
  | 'neutrality'
  | 'campaign_check'
  | 'approval_gate'
  | 'publish'
  | 'cross_publish'
  | 'submission_tracker'
  | 'comments'
  | 'doubledown'
  | 'error_handler'
  | 'custom';

export interface PipelineNode {
  id: string;
  order: number;
  kind: PipelineNodeKind;
  title: string;
  titleAr: string;
  subtitle: string;
  description: string;
  config: Record<string, string | number | boolean>;
  x: number;
  y: number;
  status: NodeStatus;
  lastMessage?: string;
}

export interface FlowLogEntry {
  id: string;
  timestamp: string;
  nodeTitle: string;
  level: 'info' | 'success' | 'error' | 'warn';
  message: string;
}

export type SocialPlatformId = 'facebook' | 'instagram' | 'tiktok' | 'youtube';
export type AiPlatformId = 'aistudio' | 'chatgpt' | 'claude' | 'manus';

export interface LocalApiKeysConfig {
  anthropicKey: string;
  openaiKey: string;
  instagramToken: string;
  facebookToken: string;
  tiktokToken: string;
  youtubeApiKey: string;
}

export interface McpConfig {
  enabled: boolean;
  serverLabel: string;
  serverUrl: string;
  authToken: string;
  notes: string;
}

export interface PlatformLoginState {
  signedIn: boolean;
  signedInAt?: string;
}

export interface AutomationConfig {
  autoScoreDecision: boolean;
  autoTranscribeSource: boolean;
  autoFixNeutralityAndTags: boolean;
  autoPickBestSlot: boolean;
  autoApproveEnabled: boolean;
  autoApproveThreshold: number;
  webhookEnabled: boolean;
  webhookUrl: string;
  alertOnDeadline: boolean;
  alertOnPublishFailure: boolean;
}

export interface ClipFlowSettings {
  theme: ThemePreference;
  autoTopicLock: boolean;
  topicWindowDays: number;
  weeklyThemeSourceId?: string;
  uiLanguage: UiLanguage;
  bannedWords: string[];
  neutralReplacements: Record<string, string>;
  instagramUserId: string;
  publishTimes: string[];
  colorMode: 'light' | 'dark';
  apiKeys?: LocalApiKeysConfig;
  mcp?: McpConfig;
  socialLinks?: Record<SocialPlatformId, string>;
  aiLinks?: Record<AiPlatformId, string>;
  connectedLogins?: Partial<Record<SocialPlatformId | AiPlatformId, PlatformLoginState>>;
  automation?: AutomationConfig;
}

export interface NeutralityMatch {
  word: string;
  suggestion?: string;
  source: 'hook' | 'caption';
}

export interface NeutralityResult {
  ok: boolean;
  matches: NeutralityMatch[];
  matchedWords: string[];
  logMessage: string;
}

export interface HookValidation {
  length: number;
  maxLength: number;
  lengthOk: boolean;
  startsWithQuestion: boolean;
  neutralityOk: boolean;
  valid: boolean;
  issues: string[];
}

export interface WinningTopicResult {
  theme: ThemePreference;
  label: string;
  comments: number;
  totals: Record<Exclude<TopicId, 'other'>, number>;
  updated: string;
  windowDays?: number;
  usedWindowFallback?: boolean;
}

export interface PayoutSummary {
  submittedCount: number;
  pendingDeadlineCount: number;
  estimatedUsd: number;
  paidUsd: number;
}

export interface ClipFlowState {
  sources: SourceItem[];
  clips: ClipItem[];
  nodes: PipelineNode[];
  settings: ClipFlowSettings;
  logs: FlowLogEntry[];
  lastRunAt: string | null;
  campaignTopics?: CustomTopic[];
}
