/**
 * 市集統計頁、Popup 與官方 history 狀態列呼叫 Background 帳本的型別化入口。
 */
import { extensionMessaging } from '../extension-protocol';
import type { MarketAnalyticsCommandMap, MarketAnalyticsCommandName } from './messaging';

export class MarketAnalyticsCommandError extends Error {}

export async function callMarketAnalytics<K extends MarketAnalyticsCommandName>(
  type: K,
  ...args: undefined extends MarketAnalyticsCommandMap[K]['request']
    ? [request?: MarketAnalyticsCommandMap[K]['request']]
    : [request: MarketAnalyticsCommandMap[K]['request']]
): Promise<MarketAnalyticsCommandMap[K]['result']> {
  const outcome = await extensionMessaging.sendMessage('marketAnalytics:command', {
    type,
    request: args[0],
  });
  if (!outcome?.ok) throw new MarketAnalyticsCommandError(outcome?.error ?? 'no-response');
  return outcome.value as MarketAnalyticsCommandMap[K]['result'];
}
