declare module '*.vue' {
  import type { DefineComponent, HTMLAttributes } from 'vue';
  import type { CheckboxRootProps, RadioGroupItemProps } from 'reka-ui';
  import type { ValuedSale } from '@/components/market-analytics/sales-workspace/sales-projections';

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const component: DefineComponent<Record<string, any>, Record<string, any>, any>;
  export default component;

  export interface CheckboxProps extends CheckboxRootProps {
    class?: HTMLAttributes['class'];
  }
  export type DialogLayer = 'base' | 'nested' | 'system';
  export interface RadioItemProps extends RadioGroupItemProps {
    class?: HTMLAttributes['class'];
  }
  export interface TypeSelectorOption {
    key: string;
    label: string;
    fullLabel: string;
  }
  export interface TypeSelectorRow {
    rowLabel?: string;
    mainOption?: TypeSelectorOption;
    subOptions?: TypeSelectorOption[];
  }
  export interface TypeSelectorGroup {
    groupLabel: string;
    rows?: TypeSelectorRow[];
    singleOptions?: TypeSelectorOption[];
  }
  export interface SalesTableRow extends ValuedSale {
    readonly name: string;
  }
}
