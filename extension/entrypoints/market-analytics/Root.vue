<script setup lang="ts">
import MarketAnalyticsModuleOff from '@/components/market-analytics/MarketAnalyticsModuleOff.vue';
import { useMarketAnalyticsModuleSwitch } from '@/components/market-analytics/useMarketAnalyticsModuleSwitch';
import App from './App.vue';

// 兩個遊戲版本都關閉市集統計模組時，整頁換成關閉說明，不載入帳本也不提供同步
const { enabled } = useMarketAnalyticsModuleSwitch();
</script>

<template>
  <App v-if="enabled === true" />
  <MarketAnalyticsModuleOff v-else-if="enabled === false" />
</template>
