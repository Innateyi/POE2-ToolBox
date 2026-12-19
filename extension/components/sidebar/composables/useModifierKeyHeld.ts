import {
  getCurrentInstance,
  getCurrentScope,
  onMounted,
  onScopeDispose,
  onUnmounted,
  readonly,
  shallowRef,
  toRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue';

const isAltKey = (event: KeyboardEvent) => event.key === 'Alt' || event.key === 'AltGraph';

/**
 * 是否按住 Alt／AltGraph 鍵。只在 `active` 為 true 且元件已掛載（或獨立 effectScope 啟動）時監聽全域按鍵；
 * 視窗失焦或分頁隱藏時視為放開，避免卡在按住狀態。
 */
export function useModifierKeyHeld(active: MaybeRefOrGetter<boolean>): Readonly<Ref<boolean>> {
  const held = shallowRef(false);
  const activeRef = toRef(active);
  const hasComponentInstance = Boolean(getCurrentInstance());
  let attached = false;
  let ready = !hasComponentInstance;

  const handleKeyDown = (event: KeyboardEvent) => {
    if (isAltKey(event)) held.value = true;
  };
  const handleKeyUp = (event: KeyboardEvent) => {
    if (isAltKey(event)) held.value = false;
  };
  const release = () => {
    held.value = false;
  };

  const attach = () => {
    if (attached) return;
    attached = true;
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', release);
  };

  const detach = () => {
    if (!attached) return;
    attached = false;
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('keyup', handleKeyUp);
    window.removeEventListener('blur', release);
    document.removeEventListener('visibilitychange', release);
    held.value = false;
  };

  watch(
    activeRef,
    (isActive) => {
      if (!ready) return;
      if (isActive) attach();
      else detach();
    },
    { immediate: !hasComponentInstance },
  );

  if (hasComponentInstance) {
    onMounted(() => {
      ready = true;
      if (toValue(activeRef)) attach();
    });
    onUnmounted(() => {
      ready = false;
      detach();
    });
  } else if (getCurrentScope()) {
    onScopeDispose(() => {
      ready = false;
      detach();
    });
  }

  return readonly(held);
}
