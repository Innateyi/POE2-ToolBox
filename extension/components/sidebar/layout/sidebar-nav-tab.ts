import type { Component } from 'vue';

export interface SidebarNavTab {
  id: string;
  readonly name: string;
  icon: Component;
}

export type LiveSearchPrimaryTab = 'connections' | 'pinned-items' | 'console-settings';
