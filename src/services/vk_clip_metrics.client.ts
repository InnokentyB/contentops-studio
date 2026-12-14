import {z} from 'zod';
import type {VkRemoteDeliveryConfig} from './vk_remote_delivery.client';
import {boundedRemoteJson} from './publication_trace';
const metric=z.object({value:z.number().finite().nonnegative().nullable(),status:z.enum(['observed','unknown']),nativeLabel:z.string().max(120).nullable(),unit:z.enum(['count','seconds','percent']),precision:z.enum(['exact','rounded']).nullable(),window:z.literal('lifetime'),reason:z.enum(['native_counter','not_visible','ambiguous'])}).strict().refine(m=>m.status==='observed'?m.value!==null&&m.nativeLabel!==null&&m.precision!==null:m.value===null);
const metrics=z.object({views:metric,likes:metric,comments:metric,reposts:metric,average_watch_seconds:metric,average_watch_percent:metric,completion_rate:metric}).strict();
const scope=z.object({projectId:z.number().int().positive(),provider:z.literal('vk'),accountId:z.string(),installationId:z.string()}).strict();
const schema=z.object({protocol:z.literal('planner-vk-clip-metrics/1'),scope,requestId:z.string().max(160),objectId:z.string().max(100),capturedAt:z.iso.datetime(),source:z.string().max(200),nativeReadOnly:z.literal(true),metrics}).strict();
export type VkClipMetricResult=z.infer<typeof schema>;
/** Fixed registered adapter read, bounded response, no API or browser fallback. */
export async function fetchVkClipMetrics(config:VkRemoteDeliveryConfig,input:{objectId:string;requestId:string},fetchImpl:typeof fetch=fetch):Promise<VkClipMetricResult>{
    if(!/^clip-[1-9]\d{0,18}_[1-9]\d{0,18}$/.test(input.objectId)||!input.objectId.startsWith(`clip${config.accountId}_`)||!/^[a-zA-Z0-9._:-]{1,160}$/.test(input.requestId))throw Error('VK_METRICS_SCOPE');
    const binding={projectId:config.projectId,provider:'vk' as const,accountId:config.accountId,installationId:config.installationId},started=Date.now();
    try{
        const endpoint=new URL(config.endpoint);
        if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.search||endpoint.hash||!/(?:^|\/)deliver\/?$/.test(endpoint.pathname))throw Error('VK_METRICS_ENDPOINT');
        endpoint.pathname=endpoint.pathname.replace(/\/deliver\/?$/,'/clip-metrics');
        const response=await fetchImpl(endpoint,{method:'POST',headers:{authorization:`Bearer ${config.bearerToken}`,'content-type':'application/json'},body:JSON.stringify({scope:binding,...input}),redirect:'error',signal:AbortSignal.timeout(95000)});
        if(!response.ok){await response.body?.cancel();throw Error('VK_METRICS_UNAVAILABLE');}
        const result=schema.parse(await boundedRemoteJson(response,262144));
        if(result.scope.projectId!==binding.projectId||result.scope.accountId!==binding.accountId||result.scope.installationId!==binding.installationId||result.requestId!==input.requestId||result.objectId!==input.objectId||result.source!==`https://vk.com/${input.objectId}`||Date.parse(result.capturedAt)<started-5000||Date.parse(result.capturedAt)>Date.now()+5000)throw Error('VK_METRICS_SCOPE');
        for(const [key,value] of Object.entries(result.metrics)){
            const unit=key==='average_watch_seconds'?'seconds':key==='average_watch_percent'||key==='completion_rate'?'percent':'count';
            if(value.unit!==unit||(unit==='count'&&value.value!==null&&!Number.isSafeInteger(value.value))||(key==='completion_rate'&&value.value!==null&&value.value>100))throw Error('VK_METRICS_UNCONFIRMED');
        }
        return result;
    }catch{throw Error('VK_METRICS_UNAVAILABLE');} // Closed diagnostics; never return provider payloads or credentials.
}
