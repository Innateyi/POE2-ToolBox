"""POE Overlay II 汉化补丁单元测试与端到端 Node 钩子验证（全部在临时沙箱目录执行）。"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core import cli, config, overlay_patch, updater  # noqa: E402

SAMPLE_PLUGIN_HOST = """const path = require('node:path');

const addonPath = process.env.CLR_HOST_ADDON
    || path.join(__dirname, 'clr_host.node');
const addon = require(addonPath);

addon.setEventHandler((pluginId, event, dataJson) => {
    process.parentPort.postMessage({
        type: 'event',
        pluginId,
        event,
        data: JSON.parse(dataJson),
    });
});

process.parentPort.on('message', async event => {
    const request = event.data;

    try {
        let data;
        switch (request.type) {
            case 'load':
                data = addon.loadPlugin(request.assemblyPath, request.typeName);
                break;
            case 'call':
                data = JSON.parse(
                    await addon.callPlugin(
                        request.pluginId,
                        request.method,
                        JSON.stringify(request.arguments ?? {}),
                    ),
                );
                break;
            case 'dispose':
                addon.disposePlugin(request.pluginId);
                break;
            default:
                throw new Error(`Unknown request type: ${request.type}`);
        }

        process.parentPort.postMessage({ requestId: request.requestId, data });
    } catch (error) {
        process.parentPort.postMessage({
            requestId: request.requestId,
            error: error instanceof Error ? error.stack : String(error),
        });
    }
});
"""


class OverlayPatchTest(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.overlay_dir = self.root / "PoE Overlay II Standalone"
        self.plugins_dir = self.overlay_dir / overlay_patch.PLUGIN_DIR_REL
        self.plugins_dir.mkdir(parents=True)
        self.host_path = self.plugins_dir / overlay_patch.PLUGIN_HOST_NAME
        self.host_path.write_text(SAMPLE_PLUGIN_HOST, encoding="utf-8")
        (self.overlay_dir / overlay_patch.OVERLAY_EXE_NAME).write_bytes(b"MZ")

        self.data_dir = self.root / "data"
        self.backup_root = self.data_dir / "backups"
        self.config_path = self.data_dir / "config.json"

    def test_install_idempotent_update_detection_and_restore(self) -> None:
        orig_bytes = self.host_path.read_bytes()

        st0 = overlay_patch.inspect_overlay_status(
            overlay_dir=self.overlay_dir,
            backup_root=self.backup_root,
            config_path=self.config_path,
        )
        self.assertTrue(st0["detected"])
        self.assertEqual(st0["state"], "not_installed")

        # 首次安装（关闭在线拉取测试纯离线流程）
        res1 = overlay_patch.install_overlay_patch(
            self.overlay_dir,
            backup_root=self.backup_root,
            config_path=self.config_path,
            fetch_cdn=False,
        )
        self.assertTrue(res1["ok"])
        self.assertTrue((self.plugins_dir / overlay_patch.DICT_NAME).is_file())
        self.assertTrue((self.plugins_dir / overlay_patch.TRANSLATOR_NAME).is_file())
        self.assertEqual((self.plugins_dir / overlay_patch.BACKUP_HOST_NAME).read_bytes(), orig_bytes)
        self.assertTrue(overlay_patch.is_plugin_host_patched(self.host_path.read_text(encoding="utf-8")))

        st1 = overlay_patch.inspect_overlay_status(
            overlay_dir=self.overlay_dir,
            backup_root=self.backup_root,
            config_path=self.config_path,
        )
        self.assertEqual(st1["state"], "installed")
        self.assertEqual(st1["installed_patch_version"], overlay_patch.PATCH_VERSION)

        # 重复安装必须幂等，且不能覆盖原始备份
        patched_once = self.host_path.read_text(encoding="utf-8")
        overlay_patch.install_overlay_patch(
            self.overlay_dir,
            backup_root=self.backup_root,
            config_path=self.config_path,
            fetch_cdn=False,
        )
        self.assertEqual(self.host_path.read_text(encoding="utf-8"), patched_once)
        self.assertEqual((self.plugins_dir / overlay_patch.BACKUP_HOST_NAME).read_bytes(), orig_bytes)

        # 模拟 PoE Overlay II 自动更新覆盖 plugin-host.cjs
        self.host_path.write_bytes(orig_bytes)
        st_overwritten = overlay_patch.inspect_overlay_status(
            overlay_dir=self.overlay_dir,
            backup_root=self.backup_root,
            config_path=self.config_path,
        )
        self.assertEqual(st_overwritten["state"], "overwritten_by_update")

        # 重新安装后再还原，必须字节级一致
        overlay_patch.install_overlay_patch(
            self.overlay_dir,
            backup_root=self.backup_root,
            config_path=self.config_path,
            fetch_cdn=False,
        )
        rest = overlay_patch.restore_overlay_patch(self.overlay_dir, backup_root=self.backup_root)
        self.assertEqual(rest["restored_from"], "local_backup")
        self.assertEqual(self.host_path.read_bytes(), orig_bytes)
        self.assertFalse((self.plugins_dir / overlay_patch.DICT_NAME).exists())
        self.assertFalse((self.plugins_dir / overlay_patch.TRANSLATOR_NAME).exists())
        self.assertFalse((self.plugins_dir / overlay_patch.BACKUP_HOST_NAME).exists())

        st_final = overlay_patch.inspect_overlay_status(
            overlay_dir=self.overlay_dir,
            backup_root=self.backup_root,
            config_path=self.config_path,
        )
        self.assertEqual(st_final["state"], "not_installed")

    def test_cdn_delta_merge_only_adds_missing_and_falls_back_on_error(self) -> None:
        base_dict = {
            "stat_by_id": {"explicit.stat_3299347043": "# 生命上限（工具箱）"},
            "stat_by_hash": {"stat_3299347043": "# 生命上限（工具箱）"},
            "en_stat_patterns": {},
            "en_exact_mods": {},
            "static_ids": {"divine": "神圣石"},
        }

        def fake_cdn(rel: str):
            if rel == "trade2/cn/stats.json":
                return [
                    {
                        "id": "explicit",
                        "entries": [
                            {"id": "explicit.stat_3299347043", "text": "# 最大生命（不应覆盖）"},
                            {"id": "explicit.stat_9999999999", "text": "新增测试词缀 #%"},
                        ],
                    }
                ]
            if rel == "trade2/en/stats.json":
                return [
                    {
                        "id": "explicit",
                        "entries": [
                            {"id": "explicit.stat_9999999999", "text": "#% increased Test Power"},
                        ],
                    }
                ]
            if rel == "trade2/cn/static.json":
                return [
                    {
                        "id": "Currency",
                        "entries": [
                            {"id": "divine", "text": "不应覆盖"},
                            {"id": "new-orb", "text": "新赛季宝珠"},
                        ],
                    }
                ]
            raise RuntimeError("unexpected")

        merged, meta = overlay_patch.fetch_and_merge_cdn_delta(base_dict, fetcher=fake_cdn)
        self.assertTrue(meta["ok"])
        self.assertEqual(merged["stat_by_id"]["explicit.stat_3299347043"], "# 生命上限（工具箱）")
        self.assertEqual(merged["stat_by_id"]["explicit.stat_9999999999"], "新增测试词缀 #%")
        self.assertEqual(merged["en_stat_patterns"]["#% increased test power"], "新增测试词缀 #%")
        self.assertEqual(merged["static_ids"]["divine"], "神圣石")
        self.assertEqual(merged["static_ids"]["new-orb"], "新赛季宝珠")
        self.assertEqual(meta["added_stat_by_id"], 1)
        self.assertEqual(meta["added_static_ids"], 1)

        # 网络异常时静默降级返回原始词典
        def fail_cdn(_rel: str):
            raise ConnectionError("offline")

        fallback, fail_meta = overlay_patch.fetch_and_merge_cdn_delta(base_dict, fetcher=fail_cdn)
        self.assertFalse(fail_meta["ok"])
        self.assertIn("offline", fail_meta["error"])
        self.assertEqual(fallback, base_dict)

    def test_patched_plugin_host_end_to_end_in_node(self) -> None:
        node = shutil.which("node")
        if not node:
            self.skipTest("Node.js 未安装，跳过 plugin-host.cjs 运行时集成测试")

        overlay_patch.install_overlay_patch(
            self.overlay_dir,
            backup_root=self.backup_root,
            config_path=self.config_path,
            fetch_cdn=False,
        )

        # 构造模拟 clr_host.node，验证实际修补后的 plugin-host.cjs 完整消息往返
        mock_addon = self.root / "mock_clr_host.cjs"
        mock_addon.write_text(
            r"""
            let nextId = 100;
            const lastCalls = [];
            module.exports = {
                setEventHandler() {},
                loadPlugin(assemblyPath, typeName) { return nextId++; },
                disposePlugin() {},
                async callPlugin(pluginId, method, argsJson) {
                    const args = JSON.parse(argsJson);
                    lastCalls.push({ pluginId, method, args });
                    if (method === 'ping') {
                        return JSON.stringify({ pong: true, pluginId });
                    }
                    if (method === 'getClipboard') {
                        if (args && args.plain) {
                            return JSON.stringify({ success: true, text: '普通剪贴板文本 { 基底属性 }' });
                        }
                        return JSON.stringify({
                            success: true,
                            text: [
                                '物品类别: 匕首',
                                '稀 有 度: 魔法',
                                '五指短剑',
                                '--------',
                                '咒符栏: 2',
                                '等级: 20 (最大)',
                                '--------',
                                '{ 基底属性 — 生命 }',
                                '黑暗上限 8 — 数值不可估量',
                                '--------',
                                '{ 前缀属性 "测试" (阶级：3) }',
                                '物理伤害提高 80%',
                                '--------',
                                '未鉴定 (等阶 5)',
                                '圣化',
                                '备注: ~price 10 divine',
                            ].join('\r\n'),
                        });
                    }
                    const req = JSON.parse(args.serializedRequest);
                    if (req.url.includes('/api/trade/fetch/') || req.url.includes('/api/trade2/fetch/')) {
                        if (req.url.includes('objmods')) {
                            return JSON.stringify({
                                status: 200,
                                error: '',
                                data: JSON.stringify({
                                    result: [{
                                        id: 'objmods',
                                        listing: { price: { amount: 2, currency: 'divine' } },
                                        item: {
                                            rarity: 'Rare',
                                            frameType: 2,
                                            name: '',
                                            typeLine: 'Spectral Kris',
                                            baseType: 'Spectral Kris',
                                            properties: [
                                                { name: 'Dagger', values: [], displayMode: 0 },
                                                { name: 'Critical Hit Chance', values: [['18.90%', 1]], displayMode: 0, type: 12 },
                                            ],
                                            requirements: [
                                                { name: 'Level', values: [['76', 0]], displayMode: 0 },
                                                { name: 'Dex', values: [['72', 0]], displayMode: 1 },
                                                { name: 'Int', values: [['57', 0]], displayMode: 1 },
                                            ],
                                            implicitMods: [
                                                { description: '+7 to maximum Darkness', hash: 'implicit.stat_1675021535', mods: [] },
                                            ],
                                            explicitMods: [
                                                { description: '81% increased Physical Damage', hash: 1509134228, flags: { explicit: true }, mods: [] },
                                                { description: '25% reduced Attribute Requirements', hash: 'explicit.stat_3639275092', mods: [] },
                                                { description: 'Leeches 7.17% of Physical Damage as Mana', hash: 'explicit.stat_669069897', mods: [] },
                                                { description: '26% increased Critical Hit Chance', hash: 'explicit.stat_2375316951', mods: [] },
                                            ],
                                        },
                                    }, {
                                        id: 'magic1',
                                        listing: { price: { amount: 5, currency: 'exalted' } },
                                        item: {
                                            rarity: 'Magic',
                                            frameType: 1,
                                            name: '',
                                            typeLine: 'Shocking Honed Dagger of the Vampire',
                                            baseType: 'Honed Dagger',
                                        },
                                    }, {
                                        id: 'magic2',
                                        listing: { price: { amount: 6, currency: 'exalted' } },
                                        item: {
                                            rarity: 'Magic',
                                            frameType: 1,
                                            name: '',
                                            typeLine: 'Superior Shocking Honed Dagger of the Vampire',
                                            baseType: 'Honed Dagger',
                                        },
                                    }],
                                }),
                            });
                        }
                        return JSON.stringify({
                            status: 200,
                            error: '',
                            data: JSON.stringify({
                                result: [{
                                    id: 'hit1',
                                    listing: { price: { amount: 5, currency: 'divine' } },
                                    item: {
                                        rarity: 'Rare',
                                        frameType: 2,
                                        name: 'Doom Wing',
                                        typeLine: 'Heavy Belt',
                                        baseType: 'Heavy Belt',
                                        properties: [{ name: 'Belt', values: [], displayMode: 0 }],
                                        requirements: [{ name: 'Level', values: [['60', 0]], displayMode: 0 }],
                                        explicitMods: [
                                            '+75 to maximum Life',
                                            '12% reduced Rarity of Items found',
                                            'Allocates Overwhelming Strike',
                                            'Some Brand New Untranslated Mod 99%',
                                        ],
                                        extended: {
                                            hashes: {
                                                explicit: [
                                                    ['explicit.stat_3299347043', [0]],
                                                    ['explicit.stat_3917489142', [1]],
                                                    ['explicit.stat_2954116742', [2]],
                                                    ['explicit.stat_0000000000', [3]],
                                                ],
                                            },
                                        },
                                    },
                                }],
                            }),
                        });
                    }
                    if (req.url.includes('/trade2/en/items.json')) {
                        return JSON.stringify({
                            status: 200,
                            error: '',
                            data: JSON.stringify([{
                                id: 'accessory',
                                label: 'Accessories',
                                entries: [
                                    { type: 'Heavy Belt' },
                                    { type: 'Heavy Belt', name: 'Headhunter', text: 'Headhunter Heavy Belt', flags: { unique: true } },
                                ],
                            }]),
                        });
                    }
                    if (req.url.includes('/trade2/en/stats.json')) {
                        return JSON.stringify({
                            status: 200,
                            error: '',
                            data: JSON.stringify([{
                                id: 'explicit',
                                label: 'Explicit',
                                entries: [{ id: 'explicit.stat_3299347043', text: '# to maximum Life' }],
                            }]),
                        });
                    }
                    if (req.url.includes('/trade2/en/static.json')) {
                        return JSON.stringify({
                            status: 200,
                            error: '',
                            data: JSON.stringify([{
                                id: 'Currency',
                                label: 'Currency',
                                entries: [{ id: 'divine', text: 'Divine Orb', image: '/img/div.png' }],
                            }]),
                        });
                    }
                    if (req.url.includes('/api/trade2/search/')) {
                        return JSON.stringify({
                            status: 200,
                            error: '',
                            data: JSON.stringify({ echoedBody: JSON.parse(req.body) }),
                        });
                    }
                    return JSON.stringify({ status: 500, error: 'boom', data: 'not json' });
                },
            };
            """,
            encoding="utf-8",
        )

        harness = self.root / "run_harness.cjs"
        harness.write_text(
            f"""
            const EventEmitter = require('node:events');
            const assert = require('node:assert/strict');
            const port = new EventEmitter();
            const responses = new Map();
            port.postMessage = (msg) => {{
                if (msg.requestId) {{
                    const cb = responses.get(msg.requestId);
                    if (cb) {{ responses.delete(msg.requestId); cb(msg); }}
                }}
            }};
            process.parentPort = port;
            process.env.CLR_HOST_ADDON = {json.dumps(str(mock_addon))};
            require({json.dumps(str(self.host_path))});

            let reqId = 1;
            const send = (payload) => new Promise((resolve) => {{
                const id = reqId++;
                responses.set(id, resolve);
                port.emit('message', {{ data: {{ requestId: id, ...payload }} }});
            }});

            (async () => {{
                const httpLoad = await send({{
                    type: 'load',
                    assemblyPath: 'KyusungInteractive.Overlay.HttpProxy.dll',
                    typeName: 'KyusungInteractive.Overlay.HttpProxy.Plugin',
                }});
                const winLoad = await send({{
                    type: 'load',
                    assemblyPath: 'KyusungInteractive.Overlay.WinAPI.dll',
                    typeName: 'KyusungInteractive.Overlay.WinAPI.Plugin',
                }});

                // 1. 非 HttpProxy 插件非剪贴板方法直接透传；WinAPI.getClipboard 对齐中文 1.0.1 词条
                const winRes = await send({{ type: 'call', pluginId: winLoad.data, method: 'ping', arguments: {{}} }});
                assert.equal(winRes.data.pong, true);

                const clipRes = await send({{ type: 'call', pluginId: winLoad.data, method: 'getClipboard', arguments: {{}} }});
                assert.equal(clipRes.data.success, true);
                assert.ok(clipRes.data.text.includes('{{ 基底词缀 — 生命 }}'), clipRes.data.text);
                assert.ok(clipRes.data.text.includes(' — 数值不可调整'), clipRes.data.text);
                assert.ok(clipRes.data.text.includes('\\r\\n圣化物品\\r\\n'), clipRes.data.text);
                assert.ok(clipRes.data.text.includes('\\r\\n咒符栏位: 2\\r\\n'), clipRes.data.text);
                assert.ok(clipRes.data.text.includes('\\r\\n说明: ~price 10 divine'), clipRes.data.text);
                assert.ok(clipRes.data.text.includes('等级: 20(最高等级)'), clipRes.data.text);
                assert.ok(clipRes.data.text.includes('\\r\\n未鉴定（等阶：5）\\r\\n'), clipRes.data.text);
                assert.ok(clipRes.data.text.includes(' (等级：3)'), clipRes.data.text);

                const plainClip = await send({{ type: 'call', pluginId: winLoad.data, method: 'getClipboard', arguments: {{ plain: true }} }});
                assert.equal(plainClip.data.text, '普通剪贴板文本 {{ 基底属性 }}');

                // 2. /api/trade2/fetch 汉化验证
                const fetchRes = await send({{
                    type: 'call',
                    pluginId: httpLoad.data,
                    method: 'get',
                    arguments: {{ serializedRequest: JSON.stringify({{ url: 'https://pathofexile2.com/api/trade2/fetch/hit1?query=q1' }}) }},
                }});
                const fetchJson = JSON.parse(fetchRes.data.data);
                const item = fetchJson.result[0].item;
                assert.equal(item.rarity, 'Rare');
                assert.equal(item.name, 'Doom Wing');
                assert.equal(item.typeLine, '重革腰带');
                assert.equal(item.baseType, '重革腰带');
                assert.equal(item.properties[0].name, '腰带');
                assert.equal(item.requirements[0].name, '等级');
                assert.equal(item.explicitMods[0], '+75 生命上限');
                assert.equal(item.explicitMods[1], '物品稀有度降低 12%');
                assert.match(item.explicitMods[2], /^配置 /);
                assert.equal(item.explicitMods[3], 'Some Brand New Untranslated Mod 99%');
                assert.equal(item.extended.hashes.explicit[0][0], 'explicit.stat_3299347043');

                // 2b. pathofexile2.com 真实路径 /api/trade/fetch（无 2）+ POE2 对象型词缀数组验证
                const objFetchRes = await send({{
                    type: 'call',
                    pluginId: httpLoad.data,
                    method: 'get',
                    arguments: {{ serializedRequest: JSON.stringify({{ url: 'https://pathofexile2.com/api/trade/fetch/objmods?query=q2&realm=poe2' }}) }},
                }});
                const objRows = JSON.parse(objFetchRes.data.data).result;
                const objItem = objRows[0].item;
                assert.equal(objItem.typeLine, '灵体短剑');
                assert.equal(objItem.properties[1].name, '暴击率');
                assert.equal(objItem.requirements[1].name, '敏捷');
                assert.equal(objItem.requirements[2].name, '智慧');
                assert.equal(objItem.implicitMods[0].description, '黑暗上限 +7');
                assert.equal(objItem.explicitMods[0].description, '物理伤害提高 81%');
                assert.equal(objItem.explicitMods[0].hash, 1509134228);
                assert.equal(objItem.explicitMods[1].description, '属性需求降低 25%');
                assert.equal(objItem.explicitMods[2].description, '物理伤害的 7.17% 转化为魔力偷取');
                assert.match(objItem.explicitMods[3].description, /暴击.*26%/);
                assert.equal(objRows[1].item.typeLine, '磨砺匕首');
                assert.equal(objRows[2].item.typeLine, '精良的 磨砺匕首');

                // 3. items.json 保留英文 type/name，仅 text 中文化
                const itemsRes = await send({{
                    type: 'call',
                    pluginId: httpLoad.data,
                    method: 'get',
                    arguments: {{ serializedRequest: JSON.stringify({{ url: 'https://cdn1.poeoverlay.com/trade2/en/items.json' }}) }},
                }});
                const itemsJson = JSON.parse(itemsRes.data.data);
                assert.equal(itemsJson[0].label, '饰品');
                assert.equal(itemsJson[0].entries[0].type, 'Heavy Belt');
                assert.equal(itemsJson[0].entries[0].text, '重革腰带');
                assert.equal(itemsJson[0].entries[1].name, 'Headhunter');
                assert.equal(itemsJson[0].entries[1].text, '猎首 重革腰带');

                // 4. stats.json & static.json 汉化
                const statsRes = await send({{
                    type: 'call',
                    pluginId: httpLoad.data,
                    method: 'get',
                    arguments: {{ serializedRequest: JSON.stringify({{ url: 'https://cdn1.poeoverlay.com/trade2/en/stats.json' }}) }},
                }});
                const statsJson = JSON.parse(statsRes.data.data);
                assert.equal(statsJson[0].label, '显性词缀');
                assert.equal(statsJson[0].entries[0].id, 'explicit.stat_3299347043');
                assert.equal(statsJson[0].entries[0].text, '# 生命上限');

                // static.json 必须保持原样英文（确保 ingame-evaluate.js 的 staticGroups.byText[英文名] 通货反查不受影响）
                const staticRes = await send({{
                    type: 'call',
                    pluginId: httpLoad.data,
                    method: 'get',
                    arguments: {{ serializedRequest: JSON.stringify({{ url: 'https://cdn1.poeoverlay.com/trade2/en/static.json' }}) }},
                }});
                const staticJson = JSON.parse(staticRes.data.data);
                assert.equal(staticJson[0].entries[0].text, 'Divine Orb');

                // 5. POST /api/trade2/search 中文名称反向映射为英文
                const searchRes = await send({{
                    type: 'call',
                    pluginId: httpLoad.data,
                    method: 'post',
                    arguments: {{
                        serializedRequest: JSON.stringify({{
                            url: 'https://pathofexile2.com/api/trade2/search/poe2/Conquerors',
                            body: JSON.stringify({{ query: {{ name: '猎首', type: '重革腰带' }} }}),
                        }}),
                    }},
                }});
                const echoed = JSON.parse(searchRes.data.data).echoedBody;
                assert.equal(echoed.query.name, 'Headhunter');
                assert.equal(echoed.query.type, 'Heavy Belt');

                // 6. 异常响应 fail-open
                const errRes = await send({{
                    type: 'call',
                    pluginId: httpLoad.data,
                    method: 'get',
                    arguments: {{ serializedRequest: JSON.stringify({{ url: 'https://pathofexile2.com/api/trade2/other' }}) }},
                }});
                assert.equal(errRes.data.status, 500);
                assert.equal(errRes.data.data, 'not json');

                console.log('NODE_E2E_OK');
            }})().catch((e) => {{
                console.error(e);
                process.exit(1);
            }});
            """,
            encoding="utf-8",
        )

        proc = subprocess.run(
            [node, str(harness)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=15,
        )
        self.assertEqual(proc.returncode, 0, f"stderr={proc.stderr}\nstdout={proc.stdout}")
        self.assertIn("NODE_E2E_OK", proc.stdout)

    def test_cli_flags_and_menu_6(self) -> None:
        base_args = [
            "--data-dir",
            str(self.data_dir),
            "--overlay-dir",
            str(self.overlay_dir),
            "--overlay-no-cdn",
        ]
        with patch.object(overlay_patch, "find_overlay_processes", return_value=[]):
            # CLI 非交互安装 / 状态 / 还原
            self.assertEqual(cli.main(base_args + ["--overlay-patch"]), 0)
            self.assertEqual(cli.main(base_args + ["--overlay-status"]), 0)
            self.assertEqual(cli.main(base_args + ["--overlay-restore"]), 0)

            # 交互菜单 [6] -> [1] 安装 -> [2] y 还原 -> [0] 返回 -> [0] 退出
            with patch("builtins.input", side_effect=["6", "1", "2", "y", "0", "0"]):
                self.assertEqual(cli.main(base_args), 0)
            self.assertFalse(overlay_patch.is_plugin_host_patched(self.host_path.read_text(encoding="utf-8")))

    def test_updater_whitelist_includes_overlay_assets(self) -> None:
        for rel in (
            "assets/overlay/poe_overlay_zh_dict.json",
            "assets/overlay/poe_overlay_zh_translator.cjs",
            "core/overlay_patch.py",
        ):
            self.assertEqual(updater.normalize_allowed_update_path(rel), rel)
            self.assertTrue(updater._cli_file(rel))


if __name__ == "__main__":
    unittest.main()
