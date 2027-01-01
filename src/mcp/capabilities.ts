import { BROWSER_PUBLICATION_TOOLS } from './browser_publication_capabilities';
import { X_NATIVE_CONTROL_TOOLS } from './x_native_capabilities';
export type McpCapabilityProfile = 'owner' | 'strategist' | 'planner' | 'writer' | 'editor' | 'art_director' | 'publisher' | 'growth_analyst' | 'organization_researcher';

const ORGANIZATION_RESEARCHER_TOOLS = new Set([
    'ba_get_organization_intelligence_context',
    'ba_search_organization_intelligence',
    'ba_get_organization_research_run',
    'ba_route_organization_signal',
    'ba_promote_project_signal'
]);

const WRITER_TOOLS = new Set([
    'ba_get_agent_workspace_manifest',
    'ba_get_agent_workspace_updates',
    'ba_get_agent_chat_bootstrap',
    'ba_list_project_channels',
    'ba_list_publication_tasks',
    'ba_get_publication_task',
    'ba_get_publication_task_resources',
    'ba_get_publication_fact',
    'ba_list_publication_plan_assets',
    'ba_read_publication_plan_asset',
    'ba_read_publication_plan_ref',
    'ba_update_publication_content',
    'ba_configure_vk_story_poll',
    'ba_list_image_assets',
    'ba_list_work_items',
    'ba_claim_work_item',
    'ba_get_work_item_context',
    'ba_complete_work_item',
    'ba_block_work_item',
    'ba_release_work_item',
    'ba_get_week_pipeline',
    'ba_get_week_autogeneration'
]);

const PLANNER_TOOLS = new Set([
    'ba_preview_vk_connector_dispatch',
    'ba_get_vk_connector_health',
    'ba_get_vk_connector_job',
    'ba_get_agent_workspace_manifest',
    'ba_get_agent_workspace_updates',
    'ba_get_agent_chat_bootstrap',
    'ba_list_project_channels',
    'ba_list_publication_tasks',
    'ba_get_publication_task',
    'ba_get_publication_task_resources',
    'ba_get_publication_fact',
    'ba_dzen_collect_post_metrics',
    'ba_dzen_search_relevant_posts',
    'ba_vk_search_relevant_posts',
    'ba_dzen_get_radar_coverage',
    'ba_dzen_read_inbound',
    'ba_dzen_read_thread',
    'ba_dzen_read_post',
    'ba_dzen_find_replies',
    'ba_dzen_comment',
    'ba_threads_search_posts',
    'ba_threads_get_replies',
    'ba_threads_comment',
    'ba_list_metric_checkpoints',
    'ba_get_week_execution_summary',
    'ba_list_work_items',
    'ba_get_work_item',
    'ba_get_work_item_context',
    'ba_list_schedule_exceptions',
    'ba_reschedule_work_item',
    'ba_repair_publication_placement',
    'ba_repair_personal_publication_language',
    'ba_upsert_initiative',
    'ba_link_initiatives',
    'ba_confirm_initiative_dependencies',
    'ba_import_operational_plan',
    'ba_materialize_publication_task',
    'ba_publish_publication_task',
    'ba_get_initiative',
    'ba_list_initiatives',
    'ba_audit_plan_coverage',
    'ba_get_release_readiness',
    'ba_list_release_blockers',
    'ba_get_operational_calendar',
    'ba_upsert_week_theme',
    'ba_start_week_autogeneration',
    'ba_generate_week_topic_preview',
    'ba_decide_week_plan',
    'ba_get_week_pipeline',
    'ba_get_week_autogeneration'
]);

const ART_DIRECTOR_TOOLS = new Set([
    'ba_get_agent_workspace_manifest',
    'ba_get_agent_workspace_updates',
    'ba_get_agent_chat_bootstrap',
    'ba_list_project_channels',
    'ba_list_publication_tasks',
    'ba_get_publication_task',
    'ba_get_publication_task_resources',
    'ba_list_work_items',
    'ba_claim_work_item',
    'ba_block_work_item',
    'ba_release_work_item',
    'ba_get_art_direction_context',
    'ba_submit_art_direction_decision',
    'ba_get_visual_readiness',
    'ba_attach_visual_source',
    'ba_generate_image_asset',
    'ba_review_image_asset',
    'ba_list_image_assets',
    'ba_get_week_pipeline',
    'ba_get_week_autogeneration'
]);

const EDITOR_TOOLS = new Set([
    'ba_get_content_review_repair_snapshot',
    'ba_repair_content_review_handoff',
    'ba_get_agent_workspace_manifest',
    'ba_get_agent_workspace_updates',
    'ba_get_agent_chat_bootstrap',
    'ba_list_project_channels',
    'ba_list_publication_tasks',
    'ba_get_publication_task',
    'ba_get_publication_task_resources',
    'ba_get_publication_fact',
    'ba_list_publication_plan_assets',
    'ba_read_publication_plan_asset',
    'ba_read_publication_plan_ref',
    'ba_list_work_items',
    'ba_get_work_item_context',
    'ba_claim_content_review',
    'ba_submit_content_review',
    'ba_decide_approval',
    'ba_get_week_pipeline',
    'ba_get_week_autogeneration'
]);

const PUBLISHER_TOOLS = new Set([
    'ba_release_approved_threads_task',
    'ba_get_agent_workspace_manifest',
    'ba_get_agent_workspace_updates',
    'ba_get_agent_chat_bootstrap',
    'ba_list_project_channels',
    'ba_list_publication_tasks',
    'ba_get_publication_task',
    'ba_get_publication_task_resources',
    'ba_get_publication_fact',
    'ba_list_publication_plan_assets',
    'ba_read_publication_plan_asset',
    'ba_read_publication_plan_ref',
    'ba_list_image_assets',
    'ba_get_visual_readiness',
    'ba_get_release_readiness',
    'ba_list_release_blockers',
    'ba_prepare_publication_task',
    'ba_release_approved_vk_browser_task',
    'ba_claim_linkedin_browser_publication',
    'ba_repair_personal_publication_language',
    'ba_claim_x_browser_publication',
    'ba_preview_vk_connector_dispatch',
    'ba_get_vk_connector_health',
    'ba_get_vk_connector_job',
    'ba_dispatch_vk_connector_job',
    'ba_poll_vk_connector_jobs',
    'ba_ack_vk_connector_job',
    'ba_report_vk_connector_job',
    'ba_reconcile_vk_connector_job',
    'ba_resume_vk_connector_job',
    'ba_get_vk_connector_execution_package',
    'ba_claim_vk_connector_execution',
    'ba_reconcile_vk_connector_execution',
    'ba_check_vk_connector_execution',
    'ba_start_vk_connector_submission',
    'ba_confirm_vk_connector_submission',
    'ba_mark_vk_connector_submission_uncertain',
    'ba_renew_vk_connector_heartbeat',
    'ba_rebind_vk_connector_reconciliation',
    'ba_issue_vk_connector_challenge',
    'ba_claim_vk_browser_publication',
    'ba_start_vk_browser_submission',
    'ba_confirm_vk_browser_submission',
    'ba_mark_vk_browser_submission_uncertain',
    'ba_preview_vk_browser_pre_provider_recovery',
    'ba_apply_vk_browser_pre_provider_recovery',
    'ba_preview_vk_browser_pre_submit_recovery',
    'ba_apply_vk_browser_pre_submit_recovery',
    'ba_publish_publication_task',
    'ba_publish_threads_task',
    'ba_threads_search_posts',
    'ba_threads_get_replies',
    'ba_threads_comment',
    'ba_release_approved_telegram_task',
    'ba_correct_owner_released_task_schedule',
    'ba_execute_delivery',
    'ba_confirm_publication',
    'ba_record_publication_fact',
    'ba_list_browser_publication_tasks',
    'ba_get_week_execution_summary'
]);

const GROWTH_ANALYST_TOOLS = new Set([
    'ba_get_agent_workspace_manifest',
    'ba_get_agent_workspace_updates',
    'ba_get_agent_chat_bootstrap',
    'ba_list_project_channels',
    'ba_list_publication_tasks',
    'ba_get_publication_task',
    'ba_get_publication_task_resources',
    'ba_get_publication_fact',
    'ba_list_metric_checkpoints',
    'ba_get_content_metrics',
    'ba_record_metric_snapshot',
    'ba_rollup_campaign_metrics',
    'ba_get_week_execution_summary',
    'ba_get_initiative',
    'ba_list_initiatives'
]);

// Pilot/self-serve profile. Same read and planning surface as `planner`, minus the two
// tools that either reach a live channel or spend the deployment owner's provider key:
//   - ba_publish_publication_task      publishes to a connected channel
//   - ba_generate_week_topic_preview   falls back to process.env.OPENAI_API_KEY when the
//                                      project has no ProviderKey of its own
// Everything a strategist agent needs to read state, plan initiatives and lay out a week
// stays available. The agent does the generating on its own side.
const STRATEGIST_EXCLUDED = new Set([
    'ba_publish_publication_task',
    'ba_generate_week_topic_preview',
    'ba_dzen_comment',
    'ba_threads_comment',
    'ba_confirm_initiative_dependencies',
]);

const STRATEGIST_TOOLS = new Set(
    [...PLANNER_TOOLS].filter(toolName => !STRATEGIST_EXCLUDED.has(toolName))
);

export function isToolAllowedForProfile(profile: McpCapabilityProfile, toolName: string) {
    if(['ba_prepare_publication','ba_approve_publication','ba_publish_publication','ba_reconcile_publication'].includes(toolName))return profile==='owner'||profile==='publisher';
    if(['ba_media_upload_begin','ba_media_upload_part','ba_media_upload_status','ba_media_upload_complete','ba_media_upload_abort'].includes(toolName))return profile==='owner'||profile==='publisher';
    if(toolName==='ba_approve_owner_video')return profile==='owner'||profile==='publisher';
    if(toolName==='ba_get_vk_remote_capabilities'||toolName==='ba_get_dzen_remote_capabilities'||toolName==='ba_get_publication_trace')return profile==='owner'||profile==='publisher';
    if(toolName==='ba_release_approved_vk_remote_task')return profile==='owner'||profile==='publisher';
    if(toolName==='ba_heartbeat_browser_preparation')return profile==='publisher';
    if (['ba_preview_owner_manual_publication_confirmation', 'ba_confirm_owner_manual_publication'].includes(toolName)) return profile === 'owner';
    if(toolName==='ba_release_linkedin_api_publication')return profile==='owner';
    if(['ba_get_linkedin_api_readiness','ba_publish_linkedin_api_publication','ba_reconcile_linkedin_api_publication'].includes(toolName))return profile==='owner'||profile==='publisher';
    if(toolName==='ba_reconcile_threads_publication')return profile==='owner'||profile==='publisher';
    if (profile === 'owner') return true;
    if (profile === 'writer') return WRITER_TOOLS.has(toolName);
    if (profile === 'editor') return EDITOR_TOOLS.has(toolName);
    if (profile === 'art_director') return ART_DIRECTOR_TOOLS.has(toolName);
    if (profile === 'publisher') return toolName === 'ba_preview_publication_task' || PUBLISHER_TOOLS.has(toolName) || BROWSER_PUBLICATION_TOOLS.has(toolName) || X_NATIVE_CONTROL_TOOLS.has(toolName);
    if (profile === 'growth_analyst') return GROWTH_ANALYST_TOOLS.has(toolName);
    if (profile === 'strategist') return STRATEGIST_TOOLS.has(toolName);
    if (profile === 'organization_researcher') return ORGANIZATION_RESEARCHER_TOOLS.has(toolName);
    return PLANNER_TOOLS.has(toolName);
}

export function filterMcpServerTools(server: any, profile: McpCapabilityProfile) {
    if (profile === 'owner') return server;

    const registeredTools = server?._registeredTools || {};
    for (const toolName of Object.keys(registeredTools)) {
        if (!isToolAllowedForProfile(profile, toolName)) {
            delete registeredTools[toolName];
        }
    }
    return server;
}
