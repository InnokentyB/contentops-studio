import { validateLinkedInNativeText, type LinkedInContentValidation } from './linkedin_content_contract';
import { getPlatformSpec } from './platform_catalog';

export type PublicationAction = {
    id: string;
    channel: string;
    action_type: string;
    human_review?: boolean;
    parameters?: Record<string, any>;
    verification?: any[];
    post_actions?: any[];
    scheduled_time_window?: {
        start?: string;
        end?: string;
        timezone?: string;
    } | null;
};

export type PublicationAccount = Record<string, unknown>;

function isPersonalLinkedIn(account: PublicationAccount) {
    return String(account.platform || '').toLowerCase() === 'linkedin'
        && String(account.type || account.account_type || '').toLowerCase() === 'personal';
}

function usesExplicitLinkedInApi(account: PublicationAccount) {
    const mode = String(account.connector_mode || account.publication_transport || '').toLowerCase();
    return ['linkedin_api', 'api'].includes(mode)
        && Boolean(account.linkedin_urn && account.access_token);
}

class PublicationAdapterService {
    /** Validates content only when a channel has a shared native-format contract. */
    validateChannelContent(channel: string, text: string): LinkedInContentValidation {
        if (channel.trim().toLowerCase() === 'linkedin') {
            return validateLinkedInNativeText(text);
        }
        return { valid: true, issues: [] };
    }

    supportsDirectExecution(account: PublicationAccount) {
        const platform = String(account.platform || '').toLowerCase();
        if (platform === 'vk') {
            return Boolean(
                account.vk_id
                && (account.publish_access_token || account.api_key)
            );
        }
        if (['zen', 'zen_article', 'dzen'].includes(platform)) {
            return Boolean(account.cookies || account.cookies_encrypted);
        }
        if (platform === 'devto') {
            return Boolean(account.api_key || account.api_key_encrypted);
        }
        if (['habr', 'habr_article'].includes(platform)) {
            return Boolean(account.cookies || account.cookies_encrypted || account.webhook_url);
        }
        if (['vc', 'vc_article'].includes(platform)) {
            return Boolean(((account.access_token || account.api_key) && account.subsite_id) || account.webhook_url);
        }
        if (platform === 'linkedin') return usesExplicitLinkedInApi(account);
        return ['telegram', 'vk', 'reddit', 'tilda', 'ok', 'odnoklassniki', 'threads'].includes(platform);
    }

    prefersAutomaticExecution(account: PublicationAccount) {
        const platform = String(account.platform || '').toLowerCase();
        if (!this.supportsDirectExecution(account)) {
            return false;
        }
        const workflowMode = String(account.workflow_mode || account.planner_generation_mode || 'standard').toLowerCase();
        if (['prepare_only', 'approval_required', 'manual', 'manual_handoff', 'browser_required'].includes(workflowMode)) {
            return false;
        }
        // Telegram feed publication is executed by the authenticated MTProto
        // adapter. Treating every generated handoff bundle as manual here used
        // to demote an otherwise executable Telegram task to browser_required.
        // Other platforms keep their existing opt-in behaviour.
        return platform === 'telegram' || ['zen', 'zen_article', 'dzen'].includes(platform);
    }

    inferExecutionMode(account: PublicationAccount, action: PublicationAction): 'manual' | 'automated' {
        if (isPersonalLinkedIn(account) && !usesExplicitLinkedInApi(account)) return 'manual';
        if (action.human_review) {
            return 'manual';
        }

        if (account.platform === 'tilda' && account.cms_api_enabled) {
            return 'automated';
        }

        if (account.platform === 'google_search_console') {
            return 'automated';
        }

        if (['reddit', 'telegram', 'vk', 'linkedin', 'ok', 'odnoklassniki', 'habr', 'habr_article', 'vc', 'vc_article', 'zen', 'zen_article', 'dzen', 'threads'].includes(String(account.platform || '').toLowerCase())) {
            return action.human_review ? 'manual' : 'automated';
        }

        return 'manual';
    }

    buildAdapterConfig(accountRef: string, account: PublicationAccount, actionSamples: PublicationAction[] = []) {
        const browserAssistedLinkedIn = isPersonalLinkedIn(account) && !usesExplicitLinkedInApi(account);
        const executionModes = browserAssistedLinkedIn
            ? ['manual' as const]
            : Array.from(new Set(actionSamples.map((action) => this.inferExecutionMode(account, action))));

        return {
            adapter_kind: 'publication_source',
            account_ref: accountRef,
            platform: account.platform,
            account_type: account.type || 'unknown',
            role: account.role || null,
            execution_modes: executionModes.length > 0 ? executionModes : ['manual'],
            allowed_content_types: account.allowed_content_types || [],
            forbidden_content_types: account.forbidden_content_types || [],
            usage_rule: account.usage_rule || null,
            capability_flags: {
                api_publish: account.cms_api_enabled === true
                    || this.supportsDirectExecution(account),
                browser_publish: browserAssistedLinkedIn,
                manual_handoff: getPlatformSpec(String(account.platform || ''))?.manualHandoffSupported === true,
                analytics_supported: account.platform === 'linkedin' || account.platform === 'reddit' || account.platform === 'google_search_console' || account.platform === 'threads',
                auto_canvas_generation: account.planner_generation_mode === 'auto_canvas'
            },
            workflow_mode: browserAssistedLinkedIn ? 'browser_required' : account.planner_generation_mode || 'standard',
            connector_mode: browserAssistedLinkedIn ? 'browser_assisted' : account.connector_mode || null,
            week_theme_source: account.week_theme_source || null,
            raw_account: account
        };
    }

    buildManualChecklist(action: PublicationAction, resolvedContext: {
        linkUrl?: string | null;
        accountRef?: string | null;
        mediaKind?: 'video';
    }) {
        const checklist = [
            `Post from account: ${resolvedContext.accountRef || 'specified account in plan'}`,
            'Use the prepared body exactly as provided unless human review explicitly approves a change.',
            resolvedContext.mediaKind === 'video'
                ? 'Upload the approved video as native feed video, not a story, clip or image.'
                : 'Attach the prepared image/carousel bundle if the action requires visuals.',
            'After posting, record the public URL back into the task.'
        ];

        if (action.parameters?.link_location === 'first_comment_only' && resolvedContext.linkUrl) {
            checklist.push(`Publish the first comment with this URL: ${resolvedContext.linkUrl}`);
        }

        if (action.channel === 'medium' && resolvedContext.linkUrl) {
            checklist.push(`Set the canonical/original publication URL to: ${resolvedContext.linkUrl}`);
        }

        if (action.channel === 'medium') {
            checklist.push('Upload the approved image into the Medium article before opening the publish menu.');
            checklist.push('Set the uploaded image as the featured image and keep its focal point inside the approved safe area.');
        }

        if (action.channel === 'linkedin') {
            checklist.push('Use plain text only: no Markdown headings, emphasis, links, code, blockquotes, or Markdown list markers.');
            checklist.push('Separate short mobile-readable paragraphs with one blank line (double newline).');
            checklist.push('Use only •, ◦, or ▪ for bullet lists.');
            checklist.push('After posting, compare the live text to the accepted revision by semantic blocks; whitespace normalization may differ, but blocks must not be merged, removed, changed, or reordered.');
        }

        return checklist;
    }

    deriveMonitoringPlan(action: PublicationAction) {
        const postActions = action.post_actions || [];
        const verification = action.verification || [];

        return {
            needs_comment_monitoring: postActions.some((item: any) => item.type === 'start_comment_monitor'),
            needs_link_comment_verification: verification.some((item: any) => item.type === 'link_comment_present'),
            needs_live_check: verification.some((item: any) => item.type === 'post_live_check'),
            needs_analytics_collection: postActions.some((item: any) => String(item.type || '').includes('gsc') || String(item.type || '').includes('analytics'))
        };
    }
}

export default new PublicationAdapterService();
