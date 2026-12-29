import { getPlatformSpec, normalizePlatformType } from './platform_catalog';

export type DeliveryTransport = 'api' | 'remote_browser' | 'manual_handoff';
export type TransportResolutionSource = 'policy_enforced' | 'channel_override' | 'catalog_default';

export interface ResolvedDeliveryTransport {
    platform: string;
    transport: DeliveryTransport;
    source: TransportResolutionSource;
    reason: string;
}

const API_CAPABLE_PLATFORMS = new Set([
    'telegram',
    'devto',
    'linkedin',
    'threads',
    'ok',
    'reddit',
    'habr',
    'vc',
]);

const REMOTE_BROWSER_CAPABLE_PLATFORMS = new Set([
    'setka',
    'threads',
    'x',
    'linkedin',
]);

const MANDATORY_ADAPTER_PLATFORMS = new Set(['vk', 'dzen']);
const MANUAL_WORKFLOW_MODES = new Set(['manual', 'manual_handoff', 'prepare_only']);

function asRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

function isValidTransport(value: unknown): value is DeliveryTransport {
    return value === 'api' || value === 'remote_browser' || value === 'manual_handoff';
}

function hasManualOnlyWorkflow(config: Record<string, unknown>): boolean {
    const workflowMode = String(config.workflow_mode ?? '').trim().toLowerCase();
    if (MANUAL_WORKFLOW_MODES.has(workflowMode)) {
        return true;
    }
    const modes = config.execution_modes;
    return Array.isArray(modes) && modes.length > 0
        && modes.every((mode) => typeof mode === 'string' && mode.trim().toLowerCase() === 'manual');
}

/**
 * Resolves the effective delivery transport independently of the platform profile.
 * Mandatory VK/Dzen registered-adapter policy cannot be overridden by channel config.
 */
export function resolveEffectiveTransport(channel: { type: string; config?: unknown }): ResolvedDeliveryTransport {
    const platform = normalizePlatformType(channel.type);
    const config = asRecord(channel.config);
    const rawAccount = asRecord(config.raw_account);
    const effective = { ...rawAccount, ...config };

    if (MANDATORY_ADAPTER_PLATFORMS.has(platform)) {
        return {
            platform,
            transport: 'remote_browser',
            source: 'policy_enforced',
            reason: 'mandatory_registered_adapter_route',
        };
    }

    if (platform === 'custom_manual') {
        return {
            platform,
            transport: 'manual_handoff',
            source: 'policy_enforced',
            reason: 'custom_manual_platform',
        };
    }

    const explicitTransport = effective.delivery_transport;
    if (isValidTransport(explicitTransport)) {
        if (explicitTransport === 'manual_handoff') {
            return {
                platform,
                transport: 'manual_handoff',
                source: 'channel_override',
                reason: 'explicit_manual_handoff_override',
            };
        }
        if (explicitTransport === 'api' && API_CAPABLE_PLATFORMS.has(platform)) {
            return {
                platform,
                transport: 'api',
                source: 'channel_override',
                reason: 'explicit_api_override',
            };
        }
        if (explicitTransport === 'remote_browser' && REMOTE_BROWSER_CAPABLE_PLATFORMS.has(platform)) {
            return {
                platform,
                transport: 'remote_browser',
                source: 'channel_override',
                reason: 'explicit_remote_browser_override',
            };
        }
    }

    if (hasManualOnlyWorkflow(effective)) {
        return {
            platform,
            transport: 'manual_handoff',
            source: 'channel_override',
            reason: 'manual_workflow_mode',
        };
    }

    if (platform === 'habr' && Boolean(effective.cookies || effective.cookies_encrypted || effective.webhook_url)) {
        return {
            platform,
            transport: 'api',
            source: 'channel_override',
            reason: 'configured_webhook_or_session',
        };
    }
    if (platform === 'vc' && Boolean(((effective.access_token || effective.api_key) && effective.subsite_id) || effective.webhook_url)) {
        return {
            platform,
            transport: 'api',
            source: 'channel_override',
            reason: 'configured_api_or_webhook',
        };
    }

    const spec = getPlatformSpec(platform);
    if (!spec || spec.deliveryClass === 'manual_only') {
        return {
            platform,
            transport: 'manual_handoff',
            source: 'catalog_default',
            reason: spec ? 'catalog_manual_only' : 'unknown_platform_fail_closed',
        };
    }

    if (spec.deliveryClass === 'direct_api') {
        return {
            platform,
            transport: 'api',
            source: 'catalog_default',
            reason: 'catalog_direct_api',
        };
    }

    return {
        platform,
        transport: 'remote_browser',
        source: 'catalog_default',
        reason: 'catalog_browser_route',
    };
}
