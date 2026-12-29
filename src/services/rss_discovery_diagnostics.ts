const failures = {
    RSS_URL_NOT_CONFIGURED: ['No feed URL is configured.', 'Set the channel RSS or Atom URL and save the channel.', false],
    UNSAFE_PUBLIC_URL: ['The feed URL or DNS destination is not allowed.', 'Use a public HTTPS hostname with only public addresses, no credentials and the default port.', false],
    RSS_DNS_FAILED: ['The feed hostname could not be resolved.', 'Verify the hostname and DNS records. Check resolver availability.', true],
    RSS_TIMEOUT: ['The feed read exceeded its deadline.', 'Check feed availability and response time.', true],
    RSS_NETWORK_FAILED: ['The secure feed request failed.', 'Check connectivity and the certificate for the configured hostname.', true],
    RSS_FETCH_FAILED: ['The feed server returned a temporary HTTP error.', 'Check upstream status and rate limits.', true],
    RSS_HTTP_REJECTED: ['The feed server did not return a successful response.', 'Set the direct, public feed URL. Redirects are disabled.', false],
    RSS_TOO_LARGE: ['The feed exceeds the 512 KiB read limit.', 'Use a smaller feed or reduce the number of entries.', false],
    RSS_INVALID_FEED: ['The response has no recognizable RSS or Atom feed.', 'Check that the URL serves the feed itself and returns complete XML.', false],
    RSS_DISCOVERY_FAILED: ['Feed discovery could not be completed.', 'Ask the operator to investigate this code before trying again.', false],
} as const;

export class DiscoveryFailure extends Error {
    constructor(readonly code: keyof typeof failures) {
        super('[' + code + '] ' + failures[code][0]);
    }
}

export function rssDiscoveryDiagnostic(error: unknown) {
    const code = error instanceof DiscoveryFailure ? error.code : 'RSS_DISCOVERY_FAILED';
    const [message, remediation, retryAllowed] = failures[code];
    return {
        code, error: message, message, remediation, retryAllowed,
        retryGuidance: retryAllowed
            ? 'Retry discovery only after the upstream service recovers.'
            : 'Do not retry discovery until the issue is resolved.',
    };
}
