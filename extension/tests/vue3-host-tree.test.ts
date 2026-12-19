import { describe, expect, it } from 'vitest';
import {
  findTradeStaticFromHost,
  getVue3RootComponent,
  walkVue3ComponentTree,
  type Vue3ComponentLike,
  type Vue3HostLike,
  type Vue3VNodeLike,
} from '@/utils/vue3-host-tree';

describe('vue3-host-tree', () => {
  describe('getVue3RootComponent', () => {
    it('依 __vue_app__._container._vnode、_vnode、__vue_app__._instance 順序解析根元件', () => {
      const containerComp: Vue3ComponentLike = { proxy: { name: 'container' } };
      const vnodeComp: Vue3ComponentLike = { proxy: { name: 'vnode' } };
      const instanceComp: Vue3ComponentLike = { proxy: { name: 'instance' } };

      expect(
        getVue3RootComponent({
          _vnode: { component: vnodeComp },
          __vue_app__: {
            _container: { _vnode: { component: containerComp } },
            _instance: instanceComp,
          },
        }),
      ).toBe(containerComp);

      expect(
        getVue3RootComponent({
          _vnode: { component: vnodeComp },
          __vue_app__: { _instance: instanceComp },
        }),
      ).toBe(vnodeComp);

      expect(
        getVue3RootComponent({
          __vue_app__: { _instance: instanceComp },
        }),
      ).toBe(instanceComp);

      expect(getVue3RootComponent(null)).toBeNull();
      expect(getVue3RootComponent(undefined)).toBeNull();
      expect(getVue3RootComponent({})).toBeNull();
    });
  });

  describe('walkVue3ComponentTree', () => {
    it('深度優先走訪 component、suspense.activeBranch、ssContent 與 children，命中時提早停止', () => {
      const visited: string[] = [];
      const leafC: Vue3ComponentLike = { proxy: { id: 'C' } };
      const leafB: Vue3ComponentLike = { proxy: { id: 'B' } };
      const leafA: Vue3ComponentLike = { proxy: { id: 'A' } };
      const root: Vue3ComponentLike = {
        proxy: { id: 'root' },
        subTree: {
          children: [
            { suspense: { activeBranch: { component: leafA } } },
            { ssContent: { component: leafB } },
            { component: leafC },
          ],
        },
      };

      const stopped = walkVue3ComponentTree(root, (instance) => {
        const id = String(instance.proxy?.id ?? '');
        visited.push(id);
        return id === 'B';
      });

      expect(stopped).toBe(true);
      expect(visited).toEqual(['root', 'A', 'B']);
    });

    it('遇到循環參照的 component 與 vnode 時安全終止不無窮遞迴', () => {
      const cyclicVNode: Vue3VNodeLike = {};
      const root: Vue3ComponentLike = { proxy: { id: 'root' }, subTree: cyclicVNode };
      cyclicVNode.component = root;
      cyclicVNode.children = [cyclicVNode];
      cyclicVNode.ssContent = cyclicVNode;
      cyclicVNode.suspense = { activeBranch: cyclicVNode };

      const visited: Vue3ComponentLike[] = [];
      const stopped = walkVue3ComponentTree(root, (instance) => {
        visited.push(instance);
      });

      expect(stopped).toBe(false);
      expect(visited).toEqual([root]);
    });
  });

  describe('findTradeStaticFromHost', () => {
    it('優先回傳 app._context.provides.static_', () => {
      const provided = { exchangeStatus: [] };
      const proxyStatic = { exchangeStatus: [{ id: 'other' }] };
      const host: Vue3HostLike = {
        __vue_app__: {
          _context: { provides: { static_: provided } },
          _instance: { proxy: { static_: proxyStatic } },
        },
      };

      expect(findTradeStaticFromHost(host)).toBe(provided);
    });

    it('provides 缺少 static_ 時回退深層元件樹，並略過陣列與非物件值', () => {
      const realStatic = { statGroups: [{ type: 'and', title: 'And' }] };
      const host: Vue3HostLike = {
        __vue_app__: {
          _context: { provides: { static_: ['not-a-record'] } },
          _container: {
            _vnode: {
              component: {
                proxy: { static_: 'invalid' },
                subTree: {
                  children: [
                    { component: { proxy: { static_: ['also-array'] } } },
                    {
                      suspense: {
                        activeBranch: {
                          component: { proxy: { static_: realStatic } },
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        },
      };

      expect(findTradeStaticFromHost(host)).toBe(realStatic);
      expect(findTradeStaticFromHost(null)).toBeNull();
      expect(findTradeStaticFromHost({ __vue_app__: { _context: { provides: {} } } })).toBeNull();
    });
  });
});
