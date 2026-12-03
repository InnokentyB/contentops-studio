/** Safe operator diagnostics. Values must come from reviewed static catalogs, never request/provider data. */
export type PublicationDiagnostic = {
    transport_event?:import('./publication_trace').PublicationBoundaryEvent;
    traceId?:string;
    delivery_diagnostic?:import('./publication_trace_contract').DeliveryDiagnostic;
    code: string;
    message: string;
    reasons: readonly { code: string; field: string; message: string; action: string }[];
    retry_allowed: false;
    provider?: { operation: 'read_own_posts' | 'test_connection'; stage: 'provider_history' | 'provider_identity'; http_status?: number };
};

export type PublicationDiagnosticService = 'publication' | 'telegram' | 'threads' | 'browser' | 'vk';

/** Keeps the legacy code in Error.message while carrying safe structured diagnostics to adapters. */
export class PublicationDiagnosticError extends Error {
    constructor(public readonly diagnostics: PublicationDiagnostic) {
        super(`[${diagnostics.code}] ${JSON.stringify(diagnostics)}`);
        this.name = 'PublicationDiagnosticError';
    }
}
