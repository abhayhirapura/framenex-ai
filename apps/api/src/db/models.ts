import mongoose, { Schema, Types } from 'mongoose';

const UserSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    onboarding: {
      completed: { type: Boolean, default: false },
      skipped: { type: Boolean, default: false },
      videoTypes: { type: [String], default: [] },
      experienceLevel: { type: String, enum: ['beginner', 'intermediate', 'pro'], default: 'beginner' },
      platforms: { type: [String], default: [] },
      preferredLanguage: { type: String, enum: ['en', 'hi', 'hinglish'], default: 'en' },
      preferredStyle: { type: String, default: 'cinematic' },
    },
    aiMemory: {
      preferredFont: { type: String, default: 'Inter' },
      preferredCaptionColor: { type: String, default: '#FFFFFF' },
      preferredMusicStyle: { type: String, default: 'cinematic' },
      preferredPacing: { type: String, default: 'balanced' },
      customNotes: { type: [String], default: [] },
    },
    storageQuotaBytes: { type: Number, default: 5 * 1024 * 1024 * 1024 },
    storageUsedBytes: { type: Number, default: 0 },
  },
  { timestamps: true }
);

const WorkspaceSchema = new Schema(
  {
    name: { type: String, required: true },
    slug: { type: String, required: true, unique: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    members: [
      {
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        role: { type: String, enum: ['owner', 'editor', 'viewer'], default: 'owner' },
        joinedAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);

const ProjectSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    mode: { type: String, default: 'manual_editor' },
    aspectRatio: { type: String, default: '16:9' },
    fps: { type: Number, default: 30 },
    width: { type: Number, default: 1920 },
    height: { type: Number, default: 1080 },
    folder: { type: String, default: 'General' },
    tags: { type: [String], default: [] },
    isFavorite: { type: Boolean, default: false },
    trashedAt: { type: Date, default: null },
    thumbnailMediaId: { type: Schema.Types.ObjectId, ref: 'MediaAsset', default: null },
    activeVersionNumber: { type: Number, default: 1 },
    timeline: { type: Schema.Types.Mixed, required: true },
    reviewPlayback: { type: Schema.Types.Mixed, default: null, select: false },
    reviewerIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    editorIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    editWorkflow: { type: Schema.Types.Mixed, select: false },
  },
  { timestamps: true, optimisticConcurrency: true }
);
ProjectSchema.index({ ownerId: 1, trashedAt: 1, updatedAt: -1 });
ProjectSchema.index({ editorIds: 1, trashedAt: 1 });

const MediaAssetSchema = new Schema(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', default: null, index: true },
    originalFilename: { type: String, required: true },
    storageKey: { type: String, required: true },
    sourceStorageBackend: { type: String, enum: ['local', 's3'], default: 'local' },
    proxyStorageKey: { type: String, default: null },
    thumbnailStorageKey: { type: String, default: null },
    proxyCloudBytes: { type: Number, default: null },
    thumbnailCloudBytes: { type: Number, default: null },
    kind: { type: String, enum: ['video', 'audio', 'image', 'font', 'lut'], required: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    sha256: { type: String, required: true, index: true },
    license: {
      source: { type: String, default: 'user_upload' },
      attribution: { type: String, default: '' },
      sourceUrl: { type: String, default: '' },
      commercialUseAllowed: { type: Boolean, default: true },
    },
    metadata: {
      durationMs: { type: Number, default: 0 },
      width: { type: Number, default: 0 },
      height: { type: Number, default: 0 },
      fps: { type: Number, default: 30 },
      videoCodec: { type: String, default: null },
      audioCodec: { type: String, default: null },
      hasVideo: { type: Boolean, default: false },
      hasAudio: { type: Boolean, default: false },
      bitrate: { type: Number, default: 0 },
    },
    waveformPeaks: { type: [Number], default: [] },
    analysis: {
      status: { type: String, enum: ['pending', 'processing', 'ready', 'failed'], default: 'pending' },
      silences: { type: [Schema.Types.Mixed], default: [] },
      scenes: { type: [Schema.Types.Mixed], default: [] },
      visualSamples: { type: [Schema.Types.Mixed], default: [] },
      visualLabels: { type: [Schema.Types.Mixed], default: [] },
      visualLabelStatus: { type: String, default: 'not_configured' },
    },
    status: { type: String, enum: ['uploading', 'processing', 'ready', 'failed'], default: 'processing' },
    errorMessage: { type: String, default: null },
  },
  { timestamps: true }
);

const TranscriptSchema = new Schema(
  {
    mediaAssetId: { type: Schema.Types.ObjectId, ref: 'MediaAsset', required: true, unique: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    language: { type: String, default: 'auto' },
    provider: { type: String, default: 'speech_activity_fallback' },
    segments: { type: [Schema.Types.Mixed], default: [] },
    manuallyEdited: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const TimelineVersionSchema = new Schema(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    versionNumber: { type: Number, required: true },
    label: { type: String, required: true },
    source: { type: String, enum: ['manual', 'ai', 'autosave', 'restore', 'initial'], default: 'manual' },
    operationSummary: { type: String, default: '' },
    timelineSnapshot: { type: Schema.Types.Mixed, required: true },
    aiUndoSnapshot: { type: Schema.Types.Mixed, select: false },
    aiUndoTool: { type: String },
    aiAppliedRevision: { type: Number },
  },
  { timestamps: true }
);
TimelineVersionSchema.index({ projectId: 1, versionNumber: 1 }, { unique: true });

const AIConversationSchema = new Schema(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, default: 'AI Director Session' },
    mode: { type: String, enum: ['suggest', 'review', 'autopilot'], default: 'autopilot' },
    messages: { type: [Schema.Types.Mixed], default: [] },
  },
  { timestamps: true }
);

const ProcessingJobSchema = new Schema(
  {
    bullJobId: { type: String, default: null },
    queueName: { type: String, required: true },
    type: { type: String, required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', default: null, index: true },
    mediaAssetId: { type: Schema.Types.ObjectId, ref: 'MediaAsset', default: null },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    status: { type: String, enum: ['queued', 'active', 'completed', 'failed', 'cancelled'], default: 'queued' },
    progress: { type: Number, default: 0 },
    stage: { type: String, default: 'Queued' },
    errorMessage: { type: String, default: null },
    attempts: { type: Number, default: 0 },
    payload: { type: Schema.Types.Mixed, default: {} },
    result: { type: Schema.Types.Mixed, default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const RenderOutputSchema = new Schema(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    jobId: { type: Schema.Types.ObjectId, ref: 'ProcessingJob', required: true },
    format: { type: String, required: true },
    preset: { type: String, default: 'youtube' },
    resolution: { type: String, default: '1080p' },
    aspectRatio: { type: String, default: '16:9' },
    storageKey: { type: String, required: true },
    storageBackend: { type: String, enum: ['local', 's3'], default: 'local' },
    sizeBytes: { type: Number, default: 0 },
    durationMs: { type: Number, default: 0 },
    encoderUsed: { type: String, default: '' },
    qaReport: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

const BrandKitSchema = new Schema(
  {
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true },
    primaryColor: { type: String, default: '#6366F1' },
    accentColor: { type: String, default: '#FACC15' },
    fontFamily: { type: String, default: 'Inter' },
    watermarkText: { type: String, default: '' },
  },
  { timestamps: true }
);

const AuditLogSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    action: { type: String, required: true },
    resourceType: { type: String, default: '' },
    resourceId: { type: String, default: '' },
    ip: { type: String, default: '' },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

const ProjectReviewSchema = new Schema({
  projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
  ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  tick: { type: Number, required: true },
  text: { type: String, required: true, maxlength: 1000 },
  resolved: { type: Boolean, default: false },
}, { timestamps: true });
ProjectReviewSchema.index({ projectId: 1, createdAt: -1 });

const NotificationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    read: { type: Boolean, default: false },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', default: null },
  },
  { timestamps: true }
);

const AIRequestBudgetSchema = new Schema({
  _id: { type: String, required: true },
  used: { type: Number, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});
export const AIRequestBudgetModel = mongoose.models.AIRequestBudget || mongoose.model('AIRequestBudget', AIRequestBudgetSchema);

export const UserModel = mongoose.models.User || mongoose.model('User', UserSchema);
export const WorkspaceModel = mongoose.models.Workspace || mongoose.model('Workspace', WorkspaceSchema);
export const ProjectModel = mongoose.models.Project || mongoose.model('Project', ProjectSchema);
export const MediaAssetModel = mongoose.models.MediaAsset || mongoose.model('MediaAsset', MediaAssetSchema);
export const TranscriptModel = mongoose.models.Transcript || mongoose.model('Transcript', TranscriptSchema);
export const TimelineVersionModel = mongoose.models.TimelineVersion || mongoose.model('TimelineVersion', TimelineVersionSchema);
export const AIConversationModel = mongoose.models.AIConversation || mongoose.model('AIConversation', AIConversationSchema);
export const ProcessingJobModel = mongoose.models.ProcessingJob || mongoose.model('ProcessingJob', ProcessingJobSchema);
export const RenderOutputModel = mongoose.models.RenderOutput || mongoose.model('RenderOutput', RenderOutputSchema);
export const BrandKitModel = mongoose.models.BrandKit || mongoose.model('BrandKit', BrandKitSchema);
export const AuditLogModel = mongoose.models.AuditLog || mongoose.model('AuditLog', AuditLogSchema);
export const ProjectReviewModel = mongoose.models.ProjectReview || mongoose.model('ProjectReview', ProjectReviewSchema);
export const NotificationModel = mongoose.models.Notification || mongoose.model('Notification', NotificationSchema);

export async function connectDatabase(uri: string): Promise<void> {
  if (mongoose.connection.readyState === 1) return;
  await mongoose.connect(uri);
}

export function isValidObjectId(id: string): boolean {
  return Types.ObjectId.isValid(id);
}
