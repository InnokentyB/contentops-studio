import {withRecoveryFactTransactions} from './browser_recovery_fact_transaction';
import {prisma as canonicalPrisma} from '../db';
import { ownedTransaction, ownedCheck } from './owned_publication_invocation';
import prisma from '../db';
import { guardManualPublicationFact } from './publication_manual_fact_guard';
import { Prisma } from '@prisma/client';
import { guardVkClipFactWrite, type VkClipFactGuard } from './vk_clip_fact_guard';
import { requireProjectActorAccess } from './project_access.service';
import { ownerManualFactPolicy, type OwnerManualFactPolicy } from './owner_manual_fact_policy';
import { isOwnerManualFact, OWNER_MANUAL_EVIDENCE_PREFIX } from './owner_manual_publication_fence';
import { ownerManualFactReadback } from './owner_manual_publication_readback';
import { assertOwnerManualObjectAvailable } from './owner_manual_publication_identity';
import {verifiedDzenFactReadback} from './dzen_publication_readback';

export type ArtifactKind = 'post' | 'article' | 'video' | 'story' | 'email' | 'comment' | 'other';
export type PublicationOutcome = 'published' | 'blocked' | 'removed' | 'restricted';

export interface RecordPublicationFactArgs {
    /** Unforgeable internal Owner policy; never accepted as RPC input. */
    ownerManualPolicy?: OwnerManualFactPolicy;
    /** Internal exact lifecycle completion scope; never exposed by generic fact tools. */
    browserWorkItemId?: number;
    /** Internal atomic transport guard; never exposed by generic fact MCP arguments. */
    beforeWrite?: (tx: Prisma.TransactionClient) => Promise<void>;
    /** Internal last transactional cancellation/fencing check; never exposed as RPC data. */
    beforeCommit?: (tx: Prisma.TransactionClient) => Promise<void>;
    /** Internal canonical identity link, committed in the same guarded transaction. */
    afterWrite?: (tx: Prisma.TransactionClient, factId: number) => Promise<void>;
    /** Internal exact browser proof, rechecked atomically before writing a clip fact. */
    clipConfirmation?: VkClipFactGuard;
    projectId: number;
    taskId: number;
    actorId: string;
    artifactKind: ArtifactKind;
    outcome: PublicationOutcome;
    publishedAt?: string | null;
    publicUrl?: string | null;
    providerObjectId?: string | null;
    confirmationMode: 'automatic' | 'manual' | 'imported' | 'reconciled';
    evidence?: { type: 'public_url' | 'provider_id' | 'screenshot' | 'manual_note' | 'api'; ref: string } | null;
    targetUrl?: string | null;
    utmStatus?: 'pass' | 'not_applicable' | 'missing' | 'invalid' | 'unknown';
    note?: string | null;
    correctionReason?: string | null;
}

const PERMALINK_KINDS = new Set<ArtifactKind>(['post', 'article', 'video', 'comment']);

export function publicationFactChannelPolicy(item: {
    channel_id?: number | null; content_revision?: number | null; accepted_revision?: number | null;
    text_state?: string | null; status?: string | null;
} & Record<string, unknown>) {
    if (item.channel_id) return { channel_id: item.channel_id, create_metric_checkpoints: true };
    const accepted = item.content_revision !== null
        && item.content_revision === item.accepted_revision && item.text_state === 'accepted';
    if (!accepted || ['published', 'removed', 'cancelled'].includes(String(item.status || ''))) {
        throw new Error('PUBLICATION_FACT_TASK_NOT_ELIGIBLE');
    }
    return { channel_id: null, create_metric_checkpoints: false };
}

/** Clips have no verified provider metric API; create the standard manual capture work. */
export function publicationMetricCollectionPolicy(item: {
    channel?: { type: string } | null; visual_placement?: string | null;
}): { automatic: boolean; collection_mode: 'automatic' | 'manual'; source: 'provider_api' | 'manual' } {
    const automatic = item.channel?.type === 'vk' && item.visual_placement !== 'clip';
    return { automatic, collection_mode: automatic ? 'automatic' : 'manual', source: automatic ? 'provider_api' : 'manual' };
}

function validDate(value?: string | null) {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new Error('INVALID_PUBLISHED_AT');
    return date;
}

function resolveUtmStatus(targetUrl?: string | null, explicit?: RecordPublicationFactArgs['utmStatus']) {
    if (explicit) return explicit;
    if (!targetUrl) return 'not_applicable';
    try {
        const url = new URL(targetUrl);
        return url.searchParams.has('utm_source') ? 'pass' : 'missing';
    } catch {
        return 'invalid';
    }
}

export function isActuallyPublished(fact: any) {
    if (!fact || fact.outcome !== 'published' || !fact.published_at) return false;
    if (PERMALINK_KINDS.has(fact.artifact_kind)) return Boolean(fact.public_url);
    if (fact.artifact_kind === 'story') {
        return Boolean(fact.provider_object_id && fact.evidence_ref);
    }
    if (fact.artifact_kind === 'email') return Boolean(fact.provider_object_id);
    return Boolean(fact.public_url || fact.provider_object_id || fact.evidence_ref);
}

function factsEqual(existing: any, next: any) {
    const fields = [
        'artifact_kind', 'outcome', 'public_url', 'provider_object_id', 'confirmation_mode',
        'evidence_type', 'evidence_ref', 'target_url', 'utm_status'
    ];
    return fields.every((field) => (existing[field] ?? null) === (next[field] ?? null))
        && (existing.published_at?.toISOString?.() || null) === (next.published_at?.toISOString?.() || null);
}

function serializeFact(fact: any) {
    return {
        id: fact.id,
        project_id: fact.project_id,
        content_item_id: fact.content_item_id,
        channel_id: fact.channel_id,
        artifact_kind: fact.artifact_kind,
        outcome: fact.outcome,
        published_at: fact.published_at?.toISOString?.() || null,
        public_url: fact.public_url,
        provider_object_id: fact.provider_object_id,
        confirmation_mode: fact.confirmation_mode,
        evidence: fact.evidence_type ? { type: fact.evidence_type, ref: fact.evidence_ref } : null,
        target_url: fact.target_url,
        utm_status: fact.utm_status,
        confirmed_by: fact.confirmed_by,
        confirmed_at: fact.confirmed_at?.toISOString?.() || null,
        created_at: fact.created_at?.toISOString?.() || null,
        updated_at: fact.updated_at?.toISOString?.() || null
    };
}

export class PublicationFactService {
    async record(args: RecordPublicationFactArgs) {
        if(args.evidence?.ref.startsWith('dzen-registered-native:')&&(args.confirmationMode!=='automatic'||!args.beforeWrite||!args.afterWrite))throw Error('[DZEN_NATIVE_FACT_POLICY_REQUIRED] Verified Dzen provenance requires the registered sender/reconciler; use the original-attempt Planner workflow.');
        const manual = ownerManualFactPolicy(args.ownerManualPolicy);
        if (manual && (args.confirmationMode !== 'manual' || args.beforeWrite || args.afterWrite
            || args.browserWorkItemId !== undefined || args.clipConfirmation)) {
            throw new Error('[MANUAL_PUBLICATION_POLICY_INVALID] Use only the authenticated Owner confirmation lifecycle.');
        }
        if (!manual && args.evidence?.ref.startsWith(OWNER_MANUAL_EVIDENCE_PREFIX)) {
            throw new Error('[MANUAL_PUBLICATION_POLICY_REQUIRED] Reserved manual provenance requires the Owner confirmation command.');
        }
        const prisma=withRecoveryFactTransactions(canonicalPrisma,args);
        if (args.afterWrite && !args.beforeWrite) throw new Error('SCOPED_COMPLETION_REQUIRES_GUARD');
        if (args.browserWorkItemId !== undefined && (!Number.isSafeInteger(args.browserWorkItemId)
            || args.browserWorkItemId < 1 || typeof args.beforeWrite !== 'function')) throw new Error('SCOPED_BROWSER_COMPLETION_REQUIRES_GUARD');
        const publishedAt = validDate(args.publishedAt);
        if (args.outcome === 'published' && !publishedAt) throw new Error('PUBLISHED_AT_REQUIRED');
        if (args.outcome === 'published' && PERMALINK_KINDS.has(args.artifactKind) && !args.publicUrl) {
            throw new Error('PUBLIC_URL_REQUIRED');
        }
        if (args.outcome === 'published' && args.artifactKind === 'story'
            && (!args.providerObjectId || !args.evidence?.ref)) {
            throw new Error('STORY_EVIDENCE_REQUIRED');
        }
        if (args.outcome === 'published' && args.artifactKind === 'email' && !args.providerObjectId) {
            throw new Error('EMAIL_PROVIDER_ID_REQUIRED');
        }

        return ownedTransaction(prisma, async (tx) => {
            await requireProjectActorAccess(args.projectId, args.actorId, tx);
            ownedCheck();
            const readItem = () => tx.contentItem.findFirst({
                where: { id: args.taskId, project_id: args.projectId },
                include: { channel: { select: { id: true, type: true } }, publication_fact: true }
            });
            let item = await readItem();
            if (!manual && isOwnerManualFact(item?.publication_fact)) {
                throw new Error('[MANUAL_PUBLICATION_TRANSPORT_PRESERVED] Read the Owner-confirmed fact; corrections require a fresh Owner preview. Previous transport remains unresolved.');
            }
            if (!manual && item?.channel) await assertOwnerManualObjectAvailable(tx, {
                projectId: args.projectId, taskId: args.taskId, channelType: item.channel.type,
                publicUrl: args.publicUrl, providerObjectId: args.providerObjectId
            });
            if (manual) await manual.beforeWrite(tx);
            await guardManualPublicationFact(tx, { projectId: args.projectId, taskId: args.taskId,
                internalConfirmation: Boolean(manual) || typeof args.beforeWrite === 'function' });
            if (args.beforeWrite) await args.beforeWrite(tx);
            if (args.clipConfirmation) await guardVkClipFactWrite(tx, args, args.clipConfirmation);
            if (args.beforeWrite) item = await readItem();
            if (!item) throw new Error('PUBLICATION_TASK_NOT_FOUND');
            const channelPolicy = publicationFactChannelPolicy(item);
            const metricPolicy = publicationMetricCollectionPolicy(item);

            const nextData = {
                project_id: args.projectId,
                content_item_id: item.id,
                channel_id: channelPolicy.channel_id,
                artifact_kind: args.artifactKind,
                outcome: args.outcome,
                published_at: publishedAt,
                public_url: args.publicUrl || null,
                provider_object_id: args.providerObjectId || null,
                confirmation_mode: args.confirmationMode,
                evidence_type: args.evidence?.type || null,
                evidence_ref: args.evidence?.ref || null,
                target_url: args.targetUrl || null,
                utm_status: resolveUtmStatus(args.targetUrl, args.utmStatus),
                confirmed_by: args.actorId,
                confirmed_at: new Date()
            };

            if (item.publication_fact && factsEqual(item.publication_fact, nextData)) {
                if (args.afterWrite) await args.afterWrite(tx, item.publication_fact.id);
                if (manual) await manual.afterWrite(tx, item.publication_fact.id);
                return { publication_fact: { ...serializeFact(item.publication_fact), ...await ownerManualFactReadback(tx, item.publication_fact) }, created_checkpoints: 0, replayed: true };
            }
            if (item.publication_fact && !args.correctionReason?.trim()) {
                throw new Error('PUBLICATION_FACT_CORRECTION_REASON_REQUIRED');
            }

            const before = item.publication_fact ? serializeFact(item.publication_fact) : null;
            const fact = item.publication_fact
                ? await tx.publicationFact.update({ where: { id: item.publication_fact.id }, data: nextData })
                : await tx.publicationFact.create({ data: nextData });

            const quality = (item.quality_report as any) || {};
            const metrics = (item.metrics as any) || {};
            await tx.contentItem.update({
                where: { id: item.id },
                data: {
                    status: args.outcome === 'published' ? 'published' : item.status,
                    published_link: args.publicUrl || item.published_link,
                    quality_report: {
                        ...quality,
                        publication_outcome: args.outcome,
                        manual_publication_note: args.note || quality.manual_publication_note || null
                    } as any,
                    metrics: {
                        ...metrics,
                        publication_outcome: args.outcome,
                        manual_confirmation_at: fact.confirmed_at.toISOString()
                    } as any,
                    ...(manual ? { quality_report: undefined } : {})
                }
            });

            if (args.outcome === 'published' && !manual) {
                await tx.workItem.updateMany({
                    where: {
                        project_id: args.projectId,
                        content_item_id: item.id,
                        kind: 'browser_publish',
                        ...(args.browserWorkItemId === undefined ? {} : { id: args.browserWorkItemId }),
                        state: { notIn: ['completed', 'cancelled'] }
                    },
                    data: {
                        state: 'completed',
                        lease_token: null,
                        lease_expires_at: null,
                        lease_actor_id: null,
                        reason_code: null,
                        note: args.note || 'Publication confirmed with a public URL.'
                    }
                });
            }

            let createdCheckpoints = 0;
            let createdMetricWorkItems = 0;
            if (args.outcome === 'published' && publishedAt && channelPolicy.create_metric_checkpoints && item.channel_id) {
                const checkpoints = [
                    { checkpoint: 't24h', hours: args.artifactKind === 'story' ? 23 : 24 },
                    { checkpoint: 't7d', hours: 24 * 7 }
                ];
                for (const checkpoint of checkpoints) {
                    const scheduledFor = new Date(publishedAt.getTime() + checkpoint.hours * 60 * 60 * 1000);
                    const existing = await tx.metricSnapshot.findUnique({
                        where: {
                            project_id_content_item_id_channel_id_checkpoint: {
                                project_id: args.projectId,
                                content_item_id: item.id,
                                channel_id: item.channel_id,
                                checkpoint: checkpoint.checkpoint
                            }
                        }
                    });
                    if (!existing) {
                        await tx.metricSnapshot.create({
                            data: {
                                project_id: args.projectId,
                                content_item_id: item.id,
                                channel_id: item.channel_id,
                                checkpoint: checkpoint.checkpoint,
                                scheduled_for: scheduledFor,
                                collection_status: 'pending',
                                collection_mode: metricPolicy.collection_mode,
                                source: metricPolicy.source,
                                metrics: { schema_version: 1, values: {} }
                            }
                        });
                        createdCheckpoints += 1;
                    }
                    if (!metricPolicy.automatic) {
                        const itemKey = `metric:${item.id}:${checkpoint.checkpoint}`;
                        const existingWorkItem = await tx.workItem.findFirst({
                            where: { project_id: args.projectId, item_key: itemKey }
                        });
                        if (!existingWorkItem) {
                            await tx.workItem.create({
                                data: {
                                    project_id: args.projectId,
                                    week_package_id: item.week_package_id,
                                    content_item_id: item.id,
                                    item_key: itemKey,
                                    kind: 'metric_capture',
                                    state: 'available',
                                    assignee_role: 'metrics_operator',
                                    due_at: scheduledFor,
                                    result_payload: {
                                        checkpoint: checkpoint.checkpoint,
                                        channel_id: item.channel_id,
                                        collection_mode: 'manual'
                                    }
                                }
                            });
                            createdMetricWorkItems += 1;
                        }
                    }
                }
            }

            await tx.workflowEvent.create({
                data: {
                    project_id: args.projectId,
                    content_item_id: item.id,
                    actor_id: args.actorId,
                    command: item.publication_fact ? 'publication_fact.corrected' : 'publication_fact.created',
                    before_state: before as any,
                    after_state: serializeFact(fact) as any,
                    idempotency_key: item.publication_fact ? `${fact.id}:${fact.updated_at.toISOString()}` : `fact:${fact.id}`
                }
            });

            if (args.afterWrite) await args.afterWrite(tx, fact.id);
            if (manual) await manual.afterWrite(tx, fact.id);
            return {
                publication_fact: { ...serializeFact(fact), ...await ownerManualFactReadback(tx, fact) },
                created_checkpoints: createdCheckpoints,
                created_metric_work_items: createdMetricWorkItems,
                replayed: false
            };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    }

    async get(projectId: number, taskId: number, actorId: string) {
        await requireProjectActorAccess(projectId, actorId);
        const fact = await prisma.publicationFact.findFirst({
            where: { project_id: projectId, content_item_id: taskId }
        });
        if (!fact) throw new Error('PUBLICATION_FACT_NOT_FOUND');
        return { ...serializeFact(fact), ...await ownerManualFactReadback(prisma, fact), ...await verifiedDzenFactReadback(prisma,fact) };
    }

    async listCheckpoints(params: { projectId: number; actorId: string; status?: string; dueBefore?: string; channelId?: number }) {
        await requireProjectActorAccess(params.projectId, params.actorId);
        const snapshots = await prisma.metricSnapshot.findMany({
            where: {
                project_id: params.projectId,
                ...(params.status ? { collection_status: params.status } : {}),
                ...(params.channelId ? { channel_id: params.channelId } : {}),
                ...(params.dueBefore ? { scheduled_for: { lte: new Date(params.dueBefore) } } : {})
            },
            orderBy: [{ scheduled_for: 'asc' }, { id: 'asc' }]
        });
        return snapshots.map((snapshot) => ({
            id: snapshot.id,
            content_item_id: snapshot.content_item_id,
            channel_id: snapshot.channel_id,
            checkpoint: snapshot.checkpoint,
            scheduled_for: snapshot.scheduled_for?.toISOString() || null,
            captured_at: snapshot.captured_at?.toISOString() || null,
            collection_mode: snapshot.collection_mode,
            source: snapshot.source,
            collection_status: snapshot.collection_status,
            late: snapshot.late,
            metrics: snapshot.metrics
        }));
    }
}

export default new PublicationFactService();
