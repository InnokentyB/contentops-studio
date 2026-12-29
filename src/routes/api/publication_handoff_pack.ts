import type { FastifyInstance } from 'fastify';
import prisma from '../../db';
import { buildManualHandoffPack } from '../../services/manual_handoff_pack';
import { resolveEffectiveTransport } from '../../services/publication_transport';
import type { UnifiedTaskRecord } from '../../services/unified_publication.service';

/** Read-only Handoff Pack endpoint; exposes no credentials or raw channel config. */
export function registerPublicationHandoffPackRoute(app: FastifyInstance): void {
    app.get<{ Params: { id: string } }>('/api/publication-tasks/:id/handoff-pack', async (request, reply) => {
        const context = request as typeof request & { projectId?: number; user?: { id: number } };
        const userId = context.user?.id;
        const projectId = context.projectId;
        if (!userId || !projectId || !Number.isSafeInteger(userId) || !Number.isSafeInteger(projectId)) {
            return reply.code(401).send({ error: 'AUTH_REQUIRED' });
        }
        const taskId = Number(request.params.id);
        if (!Number.isSafeInteger(taskId) || taskId <= 0) {
            return reply.code(400).send({ error: 'INVALID_TASK_ID' });
        }
        const row = await prisma.contentItem.findFirst({
            where: { id: taskId, project_id: projectId },
            include: { channel: true, selected_asset: true, publication_fact: true },
        });
        if (!row) {
            return reply.code(404).send({ error: 'PUBLICATION_TASK_NOT_FOUND' });
        }
        const taskRecord: UnifiedTaskRecord = {
            ...row,
            selected_asset: row.selected_asset && row.selected_asset.file_url
                ? {
                    id: row.selected_asset.id,
                    status: row.selected_asset.status,
                    placement: row.selected_asset.placement,
                    file_url: row.selected_asset.file_url,
                    provenance: row.selected_asset.provenance,
                }
                : null,
            publication_fact: row.publication_fact
                ? {
                    id: row.publication_fact.id,
                    outcome: row.publication_fact.outcome,
                    permalink: row.publication_fact.public_url,
                    published_at: row.publication_fact.published_at ?? row.publication_fact.confirmed_at,
                }
                : null,
        };
        const resolved = row.channel
            ? resolveEffectiveTransport(row.channel)
            : { platform: 'unknown', transport: 'manual_handoff' as const, source: 'catalog_default' as const, reason: 'missing_channel' };
        return {
            taskId: row.id,
            projectId: row.project_id,
            transport: resolved,
            handoffPack: buildManualHandoffPack(taskRecord),
        };
    });
}
