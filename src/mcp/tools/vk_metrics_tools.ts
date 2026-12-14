import type {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {collectVkClipMetrics,collectVkClipMetricsSchema} from '../../services/vk_clip_metrics.service';
import {asToolResult,INTERNAL_MUTATION_ANNOTATIONS} from './common';
/** VK reads produce internal Planner snapshots; never a publication or schedule change. */
export function registerVkMetricsTools(server:McpServer):void{
    server.registerTool('ba_collect_vk_clip_metrics',{
        description:'Read one confirmed VK Clip through the registered adapter and retain an idempotent lifetime metric snapshot. Requires owner or growth_analyst. Unavailable retention remains unknown; schedules and publication facts are unchanged.',
        annotations:INTERNAL_MUTATION_ANNOTATIONS,inputSchema:collectVkClipMetricsSchema.shape,
    },async args=>asToolResult(await collectVkClipMetrics(args)));
}
