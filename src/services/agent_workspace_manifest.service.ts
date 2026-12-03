import { VK_PUBLICATION_BOOTSTRAP_RULE } from './vk_publication_route_contract';
import { createHash } from 'crypto';
import prisma from '../db';
import type { Prisma } from '@prisma/client';

export type AgentWorkspaceChat = {
    id: string;
    name: string;
    purpose: string;
    mcp_profile: 'strategist' | 'planner' | 'writer' | 'editor' | 'art_director' | 'publisher' | 'growth_analyst';
    responsibilities: string[];
    permissions: string[];
    startup_instructions: string[];
};

export type AgentWorkspaceManifest = {
    schema_version: '1.1';
    revision: string;
    checksum: string;
    project: { id: number; name: string; slug: string };
    chats: AgentWorkspaceChat[];
    handoffs: Array<{ from: string; to: string; when: string; artifact: string }>;
    channels: Array<{ id: number; name: string; type: string }>;
    model_assignments: Array<{ role: string; model: string }>;
    configuration_fingerprints: Array<{ key: string; checksum: string }>;
};

type ManifestInput = {
    project: { id: number; name: string; slug: string; updatedAt: Date };
    channels: Array<{ id: number; name: string; type: string; updatedAt: Date }>;
    settings: Array<{ key: string; value: string; updatedAt: Date }>;
};

const chats: AgentWorkspaceChat[] = [
    {
        id: 'strategist',
        name: 'Strategist',
        purpose: 'Turn project goals and evidence into initiatives, themes and planning constraints.',
        mcp_profile: 'strategist',
        responsibilities: ['Maintain strategic initiatives', 'Set measurable priorities and constraints', 'Hand an accepted direction to planning'],
        permissions: ['read_workspace', 'manage_initiatives', 'propose_week_theme', 'search_public_vk_posts'],
        startup_instructions: ['Load the latest workspace manifest', 'Ground recommendations in project evidence', 'Use ba_vk_search_relevant_posts for public VK discovery; evidence_limited does not verify owned activity', 'Never publish or use deployment-owner provider keys', 'For Dzen radar, search with ba_dzen_search_relevant_posts, read each candidate with ba_dzen_read_post, and monitor responses with ba_dzen_find_replies. Use ba_dzen_read_inbound and ba_dzen_read_thread for native comments/replies/Activity; preserve pagination and scoped gaps. UNKNOWN is not zero; search relevance does not prove freshness or quality']
    },
    {
        id: 'planning_hq',
        name: 'Planning HQ',
        purpose: 'Own the operating plan, publication slots, themes, dates, dependencies and approvals.',
        mcp_profile: 'planner',
        responsibilities: ['Create and maintain publication slots', 'Set themes, channels and schedule', 'Resolve overdue work and blockers'],
        permissions: ['read_plan', 'change_schedule', 'change_slot_metadata', 'confirm_dependencies', 'approve_week_plan', 'search_public_vk_posts'],
        startup_instructions: ['Load the latest workspace manifest', 'Read schedule exceptions before changing the plan', 'Use ba_vk_search_relevant_posts for public VK discovery; preserve per-query blockers and UNKNOWN owned activity', 'Never write publication copy', 'For Dzen radar, search with ba_dzen_search_relevant_posts, read each candidate with ba_dzen_read_post, and monitor responses with ba_dzen_find_replies. Use ba_dzen_read_inbound plus ba_dzen_read_thread for known external replies; include knownThreadUrls to scope Activity. Preserve UNKNOWN and pagination; never mark notifications read']
    },
    {
        id: 'content_writer',
        name: 'Content Writer',
        purpose: 'Turn accepted publication slots into channel-ready copy without changing the plan.',
        mcp_profile: 'writer',
        responsibilities: ['Fill accepted publication slots with content', 'Use project sources and channel constraints', 'Submit the current revision for review'],
        permissions: ['read_plan', 'read_sources', 'write_content', 'submit_content'],
        startup_instructions: ['Load the latest workspace manifest', 'Claim only content-writing work', 'Never change dates, channels or slots']
    },
    {
        id: 'chief_editor',
        name: 'Chief Editor',
        purpose: 'Review revision-bound copy and accept or return it with actionable feedback.',
        mcp_profile: 'editor',
        responsibilities: ['Review content quality and evidence', 'Accept the exact reviewed revision', 'Return blocked copy with a reason'],
        permissions: ['read_plan', 'read_sources', 'review_content', 'decide_content'],
        startup_instructions: ['Load the latest workspace manifest', 'Verify the current content revision', 'Never accept a stale result version']
    },
    {
        id: 'art_director',
        name: 'Art Director',
        purpose: 'Decide whether a visual is required and govern the revision-bound visual brief.',
        mcp_profile: 'art_director',
        responsibilities: ['Assess visual need', 'Create placement-aware art direction', 'Review generated or supplied assets'],
        permissions: ['read_plan', 'read_content', 'decide_visual', 'review_visual'],
        startup_instructions: ['Load the latest workspace manifest', 'Use the current channel and visual placement', 'Never reuse a blocked stale art-direction input']
    },
    {
        id: 'publisher',
        name: 'Publisher / SMM',
        purpose: 'Execute an approved manual handoff or automated delivery and record the publication fact.',
        mcp_profile: 'publisher',
        responsibilities: ['Verify release readiness', 'Publish through the configured delivery mode', 'Record the live URL and outcome'],
        permissions: ['read_plan', 'read_content', 'ingest_owner_video_candidate', 'execute_delivery', 'record_publication_fact'],
        startup_instructions: ['Load the latest workspace manifest', 'Require accepted content and visual readiness', 'For owner-supplied VK Clips use ba_media_upload_begin/part/status/complete/abort with MP4 up to50MiB and1MiB chunks; never assume MCP can access a chat attachment unless bytes are actually exposed. Ingestion requires an existing accepted Clip task and active source-request Art decision, and creates a candidate for normal Art review. Publisher must not automatically approve. After the current human owner explicitly approves the exact uploaded video and accepted description, ba_approve_owner_video records owner attestation through canonical review; this grants no broad Art authority and never releases or sends. Separate Art review remains available. Use ba_get_vk_remote_capabilities for registered-service code metadata only; it does not prove VK login or rights. After visual approval, ba_release_approved_vk_remote_task authorizes the exact feed-image or Clip package; ba_publish_publication_task performs the separate explicit send. Do not silently convert feed video to Clips. UNKNOWN requires original-attempt reconciliation, never resend.', 'Use ba_get_publication_trace for scoped retained phase/timing/failure metadata. A missing old trace is NOT_RECORDED, not proof of no publication; the trace never grants retry or opens VK.', 'Never infer publication from an attempted delivery']
    },
    {
        id: 'growth_analyst',
        name: 'Growth Analyst',
        purpose: 'Collect channel and campaign checkpoints after confirmed publication.',
        mcp_profile: 'growth_analyst',
        responsibilities: ['Collect scheduled metric checkpoints', 'Roll up campaign performance', 'Surface missing or late measurements'],
        permissions: ['read_publication_facts', 'record_metrics', 'read_campaigns'],
        startup_instructions: ['Load the latest workspace manifest', 'Measure only confirmed publication facts', 'Preserve source and collection mode']
    }
];

const handoffs = [
    { from: 'strategist', to: 'planning_hq', when: 'direction_accepted', artifact: 'initiative_brief' },
    { from: 'planning_hq', to: 'content_writer', when: 'slot_ready', artifact: 'publication_slot' },
    { from: 'content_writer', to: 'chief_editor', when: 'content_submitted', artifact: 'content_revision' },
    { from: 'chief_editor', to: 'art_director', when: 'content_accepted', artifact: 'accepted_revision' },
    { from: 'art_director', to: 'publisher', when: 'visual_ready_or_waived', artifact: 'release_bundle' },
    { from: 'publisher', to: 'growth_analyst', when: 'publication_confirmed', artifact: 'publication_fact' }
];

function stableJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.entries(value as Record<string, unknown>)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, child]) => `${JSON.stringify(key)}:${stableJson(child)}`)
            .join(',')}}`;
    }
    return JSON.stringify(value);
}

export function buildAgentWorkspaceManifest(input: ManifestInput): AgentWorkspaceManifest {
    const timestamps = [input.project.updatedAt, ...input.channels.map((channel) => channel.updatedAt), ...input.settings.map((setting) => setting.updatedAt)];
    const revision = new Date(Math.max(...timestamps.map((value) => value.getTime()))).toISOString();
    const unsigned = {
        schema_version: '1.1' as const,
        revision,
        project: { id: input.project.id, name: input.project.name, slug: input.project.slug },
        chats: input.channels.some(channel => ['vk', 'dzen', 'zen', 'zen_article'].includes(channel.type.trim().toLowerCase()))
            ? chats.map(chat => ({ ...chat, startup_instructions: [...chat.startup_instructions, VK_PUBLICATION_BOOTSTRAP_RULE] }))
            : chats,
        handoffs,
        channels: input.channels
            .map(({ id, name, type }) => ({ id, name, type }))
            .sort((a, b) => a.id - b.id),
        model_assignments: input.settings
            .filter((setting) => setting.key.endsWith('_model') && setting.value.trim())
            .map((setting) => ({ role: setting.key.replace(/^multi_agent_/, '').replace(/_model$/, ''), model: setting.value }))
            .sort((a, b) => a.role.localeCompare(b.role)),
        configuration_fingerprints: input.settings
            .filter((setting) => setting.key.endsWith('_prompt') || setting.key.endsWith('_model') || [
                'content_dictionary', 'content_policy_matrix', 'atoma_files_description', 'art_direction_pipeline_enabled'
            ].includes(setting.key))
            .map((setting) => ({
                key: setting.key,
                checksum: `sha256:${createHash('sha256').update(setting.value).digest('hex')}`
            }))
            .sort((a, b) => a.key.localeCompare(b.key))
    };
    const checksum = `sha256:${createHash('sha256').update(stableJson(unsigned)).digest('hex')}`;
    return { ...unsigned, checksum };
}

export function getAgentWorkspaceUpdate(manifest: AgentWorkspaceManifest, knownChecksum?: string) {
    if (knownChecksum && knownChecksum === manifest.checksum) {
        return { changed: false as const, checksum: manifest.checksum, revision: manifest.revision };
    }
    return { changed: true as const, checksum: manifest.checksum, revision: manifest.revision, manifest };
}

/** Supply the transaction reader when manifest equality fences a mutation. */
export async function loadAgentWorkspaceManifest(projectId: number, userId: number,
    reader: Pick<Prisma.TransactionClient, 'project' | 'projectMember'> = prisma) {
    const project = await reader.project.findUnique({
        where: { id: projectId },
        include: {
            channels: { where: { is_active: true }, orderBy: { id: 'asc' }, select: { id: true, name: true, type: true, updated_at: true } },
            settings: {
                where: {
                    OR: [
                        { key: { endsWith: '_model' } },
                        { key: { endsWith: '_prompt' } },
                        { key: { in: ['content_dictionary', 'content_policy_matrix', 'atoma_files_description', 'art_direction_pipeline_enabled'] } }
                    ]
                },
                orderBy: { key: 'asc' }
            }
        }
    });
    if (!project) throw new Error(`Project ${projectId} not found`);
    const membership = await reader.projectMember.findUnique({
        where: { project_id_user_id: { project_id: projectId, user_id: userId } },
        select: { id: true }
    });
    if (!membership) throw new Error('[SECURITY] Project access denied');
    return buildAgentWorkspaceManifest({
        project: { id: project.id, name: project.name, slug: project.slug, updatedAt: project.updated_at },
        channels: project.channels.map((channel) => ({ id: channel.id, name: channel.name, type: channel.type, updatedAt: channel.updated_at })),
        settings: project.settings.map((setting) => ({ key: setting.key, value: setting.value, updatedAt: setting.updated_at }))
    });
}

export async function getAgentChatBootstrap(projectId: number, userId: number, chatId: string) {
    const manifest = await loadAgentWorkspaceManifest(projectId, userId);
    const chat = manifest.chats.find((entry) => entry.id === chatId);
    if (!chat) throw new Error(`[CHAT_NOT_FOUND] Unknown agent chat '${chatId}'`);
    return {
        project: manifest.project,
        schema_version: manifest.schema_version,
        revision: manifest.revision,
        checksum: manifest.checksum,
        chat,
        upstream: manifest.handoffs.filter((edge) => edge.to === chatId),
        downstream: manifest.handoffs.filter((edge) => edge.from === chatId),
        sync_instruction: 'Call ba_get_agent_workspace_updates with this checksum at the start of every session and after a planner configuration change.'
    };
}
