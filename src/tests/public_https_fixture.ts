import type { TestContext } from 'node:test';
import https from 'node:https';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';

export function stubHttps(t: TestContext, fixture: { body: string; status?: number; type?: string }) {
    const calls: https.RequestOptions[] = [];
    t.mock.method(https, 'request', (options: https.RequestOptions, respond: (stream: Readable) => void) => {
        calls.push(options);
        return Object.assign(new EventEmitter(), {
            end() {
                respond(Object.assign(Readable.from([Buffer.from(fixture.body)]), {
                    statusCode: fixture.status ?? 200,
                    headers: { 'content-type': fixture.type ?? 'application/xml' },
                }));
            },
        });
    });
    return calls;
}
