import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
import { DiscoveryFailure } from './rss_discovery_diagnostics';

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string }>>;
interface ProbeOptions {
    lookupImpl?: DnsLookupFn;
}

const excluded = new net.BlockList();
for (const [prefix, bits] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
    ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) excluded.addSubnet(prefix, bits);
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
excluded.addSubnet('2001::', 23, 'ipv6');
excluded.addSubnet('2001:db8::', 32, 'ipv6');
excluded.addSubnet('2002::', 16, 'ipv6');

function isPublic(address: string): boolean {
    if (net.isIPv4(address)) return !excluded.check(address);
    return net.isIPv6(address) && !address.includes('%')
        && globalV6.check(address, 'ipv6') && !excluded.check(address, 'ipv6');
}

async function resolvePublic(host: string, lookup: DnsLookupFn, signal: AbortSignal): Promise<string> {
    let records: Awaited<ReturnType<DnsLookupFn>>;
    try {
        records = await Promise.race([
            lookup(host),
            new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
        ]);
    } catch {
        throw new DiscoveryFailure(signal.aborted ? 'RSS_TIMEOUT' : 'RSS_DNS_FAILED');
    }
    const addresses = records.map(record => record.address);
    if (!addresses.length) throw new DiscoveryFailure('RSS_DNS_FAILED');
    if (!addresses.every(isPublic)) throw new DiscoveryFailure('UNSAFE_PUBLIC_URL');
    return addresses.find(net.isIPv4) ?? addresses[0];
}

/** No pooled socket, second hostname lookup or redirect. TLS checks the original name. */
function pinnedGet(url: URL, address: string, accept: string, signal: AbortSignal): Promise<Response> {
    return new Promise((resolve, reject) => {
        const request = https.request({
            hostname: address, servername: url.hostname, rejectUnauthorized: true, agent: false,
            method: 'GET', path: url.pathname + url.search, signal,
            headers: { Host: url.host, Accept: accept, 'Accept-Encoding': 'identity' },
        }, incoming => {
            const status = incoming.statusCode ?? 0;
            if (status < 200 || status > 599) {
                incoming.destroy();
                reject(new DiscoveryFailure('RSS_HTTP_REJECTED'));
                return;
            }
            const noBody = [204, 205, 304].includes(status);
            if (noBody) incoming.destroy();
            resolve(new Response(noBody ? null : Readable.toWeb(incoming) as ReadableStream<Uint8Array>, {
                status, headers: { 'content-type': incoming.headers['content-type'] ?? '' },
            }));
        });
        request.on('error', reject);
        request.end();
    });
}

export async function readPublicProbe<T>(
    url: URL, accept: string, options: ProbeOptions, consume: (response: Response) => Promise<T>
): Promise<T> {
    const signal = AbortSignal.timeout(8_000);
    const lookup = options.lookupImpl ?? ((host: string) => dns.lookup(host, { all: true }));
    const address = await resolvePublic(url.hostname, lookup, signal);
    try {
        const response = await pinnedGet(url, address, accept, signal);
        try {
            return await consume(response);
        } finally {
            if (response.body && !response.body.locked) await response.body.cancel();
        }
    } catch (error) {
        if (error instanceof DiscoveryFailure) throw error;
        throw new DiscoveryFailure(signal.aborted ? 'RSS_TIMEOUT' : 'RSS_NETWORK_FAILED');
    }
}
