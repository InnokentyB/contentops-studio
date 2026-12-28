import prisma from '../db';
import workQueueService from './work_queue.service';

/** Publisher-scoped claim for an owner-released X browser publication. */
export async function claimXBrowserPublication(args: {
    projectId: number;
    actorId: string;
    workItemId: number;
    leaseSeconds?: number;
    idempotencyKey: string;
}) {
    const item = await prisma.workItem.findFirst({
        where: {
            id: args.workItemId,
            project_id: args.projectId,
            kind: 'browser_publish',
            assignee_role: 'browser_publisher',
            content_item: {
                project_id: args.projectId,
                channel: { type: 'x' },
                status: 'browser_required',
                publication_mode: 'browser_required',
                publication_fact: null,
                published_link: null,
            },
        },
        select: { id: true },
    });
    if (!item) throw new Error('[X_BROWSER_WORK_ITEM_REQUIRED]');
    return workQueueService.claimWorkItem(args);
}
