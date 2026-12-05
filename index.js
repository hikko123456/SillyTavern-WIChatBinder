/**
 * WI Chat Binder - 世界书条目与聊天记录绑定插件
 *
 * 功能：将世界书（World Info）条目绑定到特定聊天记录，
 * 切换聊天时自动启用/禁用对应条目。
 *
 * @author Karl
 * @version 1.0.0
 */

(async function () {
    const MODULE_NAME = 'wi_chat_binder';

    // ─── 初始化 Context ───
    const context = SillyTavern.getContext();
    const {
        eventSource,
        event_types,
        saveSettingsDebounced,
        saveMetadataDebounced,
        renderExtensionTemplateAsync,
        getRequestHeaders,
    } = context;

    // ─── 默认设置 ───
    const DEFAULT_SETTINGS = Object.freeze({
        enabled: true,
        // 全局绑定表: { [chatId]: [ { bookName, entryUid, entryComment } ] }
        bindings: {},
    });

    function getSettings() {
        const es = SillyTavern.getContext().extensionSettings;
        if (!es[MODULE_NAME]) {
            es[MODULE_NAME] = structuredClone(DEFAULT_SETTINGS);
        }
        const s = es[MODULE_NAME];
        if (!s.bindings) s.bindings = {};
        if (s.enabled === undefined) s.enabled = true;
        return s;
    }

    // ─── 工具函数 ───

    /** 获取当前聊天的唯一标识 */
    function getChatId() {
        const ctx = SillyTavern.getContext();
        return ctx.chatId || null;
    }

    /** 获取当前聊天的友好显示名 */
    function getChatDisplayName() {
        const ctx = SillyTavern.getContext();
        const chatId = getChatId();
        if (!chatId) return '(无聊天)';

        // 尝试从角色名构建
        if (ctx.characterId !== undefined && ctx.characters?.[ctx.characterId]) {
            return ctx.characters[ctx.characterId].name + ' - ' + chatId;
        }
        if (ctx.groupId) {
            const group = ctx.groups?.find(g => g.id === ctx.groupId);
            if (group) return group.name + ' - ' + chatId;
        }
        return chatId;
    }

    /** 收集所有被管理的条目（出现在任何聊天绑定中的） */
    function getAllManagedEntries(settings) {
        const managed = new Map(); // key -> { bookName, entryUid }
        for (const chatId of Object.keys(settings.bindings)) {
            for (const binding of settings.bindings[chatId]) {
                const key = `${binding.bookName}::${binding.entryUid}`;
                managed.set(key, { bookName: binding.bookName, entryUid: binding.entryUid });
            }
        }
        return managed;
    }

    // ─── 核心逻辑：应用绑定 ───

    /**
     * 切换聊天时调用：
     * 1. 找到所有被管理的条目
     * 2. 属于当前聊天的 → 启用
     * 3. 不属于当前聊天的 → 禁用
     * 4. 不在任何绑定中的条目 → 不动
     */
    async function applyBindings() {
        const settings = getSettings();
        if (!settings.enabled) return;

        const chatId = getChatId();
        if (!chatId) return;

        const currentBindings = settings.bindings[chatId] || [];
        const currentKeys = new Set(currentBindings.map(b => `${b.bookName}::${b.entryUid}`));
        const allManaged = getAllManagedEntries(settings);

        if (allManaged.size === 0) return;

        // 按书名分组
        const bookGroups = {};
        for (const [key, entry] of allManaged) {
            if (!bookGroups[entry.bookName]) bookGroups[entry.bookName] = [];
            bookGroups[entry.bookName].push({
                uid: entry.entryUid,
                shouldEnable: currentKeys.has(key),
            });
        }

        const ctx = SillyTavern.getContext();

        // 逐本处理
        for (const [bookName, entries] of Object.entries(bookGroups)) {
            try {
                const bookData = await ctx.loadWorldInfo(bookName);
                if (!bookData?.entries) {
                    console.warn(`[WI-Chat-Binder] 无法加载世界书: ${bookName}`);
                    continue;
                }

                let changed = false;
                for (const { uid, shouldEnable } of entries) {
                    const entry = bookData.entries[uid];
                    if (!entry) {
                        console.warn(`[WI-Chat-Binder] 条目未找到: ${bookName} #${uid}`);
                        continue;
                    }

                    // SillyTavern 内部用 disable 字段（true=禁用）
                    const isDisabled = entry.disable === true;

                    if (shouldEnable && isDisabled) {
                        entry.disable = false;
                        changed = true;
                    } else if (!shouldEnable && !isDisabled) {
                        entry.disable = true;
                        changed = true;
                    }
                }

                if (changed) {
                    await ctx.saveWorldInfo(bookName, bookData, true);
                    console.log(`[WI-Chat-Binder] 已更新世界书: ${bookName}`);
                }
            } catch (err) {
                console.error(`[WI-Chat-Binder] 处理世界书失败: ${bookName}`, err);
            }
        }

        console.log(`[WI-Chat-Binder] 已为聊天 ${chatId} 应用绑定 (${currentBindings.length} 条)`);
    }

    // ─── 绑定管理 ───

    /** 将条目绑定到当前聊天 */
    function bindEntry(bookName, entryUid, entryComment) {
        const settings = getSettings();
        const chatId = getChatId();
        if (!chatId) return false;

        if (!settings.bindings[chatId]) {
            settings.bindings[chatId] = [];
        }

        const key = `${bookName}::${entryUid}`;
        const exists = settings.bindings[chatId].some(
            b => `${b.bookName}::${b.entryUid}` === key,
        );
        if (exists) return false;

        settings.bindings[chatId].push({ bookName, entryUid, entryComment: entryComment || '' });
        saveSettingsDebounced();
        return true;
    }

    /** 从当前聊天解除绑定 */
    function unbindEntry(bookName, entryUid) {
        const settings = getSettings();
        const chatId = getChatId();
        if (!chatId || !settings.bindings[chatId]) return false;

        const before = settings.bindings[chatId].length;
        settings.bindings[chatId] = settings.bindings[chatId].filter(
            b => !(b.bookName === bookName && b.entryUid === entryUid),
        );

        // 清理空数组
        if (settings.bindings[chatId].length === 0) {
            delete settings.bindings[chatId];
        }

        saveSettingsDebounced();
        return settings.bindings[chatId]?.length !== before;
    }

    /** 检查条目是否绑定到当前聊天 */
    function isBoundToCurrent(bookName, entryUid) {
        const settings = getSettings();
        const chatId = getChatId();
        if (!chatId || !settings.bindings[chatId]) return false;
        return settings.bindings[chatId].some(
            b => b.bookName === bookName && b.entryUid === entryUid,
        );
    }

    /** 获取条目绑定到的所有聊天列表 */
    function getBoundChats(bookName, entryUid) {
        const settings = getSettings();
        const key = `${bookName}::${entryUid}`;
        const chats = [];
        for (const [chatId, bindings] of Object.entries(settings.bindings)) {
            if (bindings.some(b => `${b.bookName}::${b.entryUid}` === key)) {
                chats.push(chatId);
            }
        }
        return chats;
    }

    // ─── UI ───

    let panelElement = null;
    let cachedBooks = null;

    /**
     * 获取当前活跃的世界书名称（仅当前角色卡/聊天相关的）
     * 而非加载所有世界书，避免角色卡多时卡顿
     */
    function getActiveBookNames() {
        const ctx = SillyTavern.getContext();
        const activeNames = new Set();

        // 1. 角色卡绑定的世界书
        if (ctx.characterId !== undefined && ctx.characters?.[ctx.characterId]) {
            const charData = ctx.characters[ctx.characterId];
            // v2 卡片格式
            const charWorld = charData.data?.extensions?.world;
            if (charWorld) activeNames.add(charWorld);
            // 旧格式兼容
            if (charData.world) activeNames.add(charData.world);
        }

        // 2. 群组角色卡的世界书
        if (ctx.groupId && ctx.groups) {
            const group = ctx.groups.find(g => g.id === ctx.groupId);
            if (group?.members) {
                for (const memberId of group.members) {
                    const member = ctx.characters?.find?.(c => c.avatar === memberId)
                        || (Array.isArray(ctx.characters) ? null : undefined);
                    if (member?.data?.extensions?.world) {
                        activeNames.add(member.data.extensions.world);
                    }
                }
            }
        }

        // 3. 聊天元数据中绑定的世界书
        if (ctx.chatMetadata?.world_info) {
            activeNames.add(ctx.chatMetadata.world_info);
        }

        // 4. 全局选中的世界书（如果 API 暴露了的话）
        if (ctx.selected_world_info) {
            const selected = Array.isArray(ctx.selected_world_info)
                ? ctx.selected_world_info
                : [ctx.selected_world_info];
            selected.forEach(n => { if (n) activeNames.add(n); });
        }

        // 5. 已有绑定中引用的世界书（确保旧绑定仍然可见）
        const settings = getSettings();
        for (const bindings of Object.values(settings.bindings)) {
            for (const b of bindings) {
                activeNames.add(b.bookName);
            }
        }

        return activeNames;
    }

    /** 仅加载当前活跃的世界书及其条目 */
    async function loadActiveBooks() {
        const ctx = SillyTavern.getContext();
        const activeNames = getActiveBookNames();
        const books = [];

        console.log(`[WI-Chat-Binder] 加载活跃世界书: ${[...activeNames].join(', ') || '(无)'}`);

        for (const name of activeNames) {
            try {
                const data = await ctx.loadWorldInfo(name);
                if (!data?.entries) continue;

                const entries = [];
                for (const [uid, entry] of Object.entries(data.entries)) {
                    entries.push({
                        uid: parseInt(uid),
                        comment: entry.comment || entry.title || `#${uid}`,
                        keys: Array.isArray(entry.key) ? entry.key : (entry.keys || []),
                        disabled: entry.disable === true,
                        constant: entry.constant === true,
                    });
                }

                if (entries.length > 0) {
                    books.push({ name, entries });
                }
            } catch (e) {
                console.warn(`[WI-Chat-Binder] 跳过世界书: ${name}`, e);
            }
        }

        cachedBooks = books;
        return books;
    }

    /** 渲染主面板 */
    async function renderPanel() {
        const container = document.getElementById('wi-chat-binder-panel');
        if (!container) return;

        const settings = getSettings();
        const chatId = getChatId();

        // 顶部
        let html = `
            <div class="wcb-header">
                <h4>📎 WI Chat Binder</h4>
                <label style="font-size:12px; display:flex; align-items:center; gap:4px;">
                    <input type="checkbox" id="wcb-enabled" ${settings.enabled ? 'checked' : ''} />
                    启用
                </label>
            </div>
        `;

        if (!chatId) {
            html += '<div class="wcb-empty">请先打开一个聊天记录</div>';
            container.innerHTML = html;
            return;
        }

        // 信息栏
        const boundCount = settings.bindings[chatId]?.length || 0;
        html += `
            <div class="wcb-info-bar">
                <span>当前聊天已绑定 <strong>${boundCount}</strong> 个条目</span>
                <span class="wcb-refresh-btn" id="wcb-refresh" title="刷新世界书列表">🔄</span>
            </div>
        `;

        // 工具栏
        html += `
            <div class="wcb-toolbar">
                <button class="wcb-btn" id="wcb-apply-now" title="立即应用当前聊天的绑定">⚡ 立即应用</button>
                <button class="wcb-btn" id="wcb-unbind-all" title="解除当前聊天的所有绑定">🗑️ 全部解绑</button>
            </div>
        `;

        // 世界书列表
        if (!cachedBooks) {
            html += '<div class="wcb-empty">加载中...</div>';
            container.innerHTML = html;
            bindPanelEvents(container);
            // 异步加载后再渲染
            await loadActiveBooks();
            await renderPanel();
            return;
        }

        if (cachedBooks.length === 0) {
            html += '<div class="wcb-empty">未找到世界书条目</div>';
        } else {
            for (const book of cachedBooks) {
                html += renderBookSection(book, chatId);
            }
        }

        container.innerHTML = html;
        bindPanelEvents(container);
    }

    /** 渲染单个世界书的条目列表 */
    function renderBookSection(book, chatId) {
        let html = `<div class="wcb-book-section">`;
        html += `
            <div class="wcb-book-header" data-book="${escHtml(book.name)}">
                <span>📖 ${escHtml(book.name)} (${book.entries.length})</span>
                <span class="wcb-toggle-icon">▼</span>
            </div>
            <div class="wcb-book-entries">
        `;

        for (const entry of book.entries) {
            const bound = isBoundToCurrent(book.name, entry.uid);
            const otherChats = getBoundChats(book.name, entry.uid).filter(c => c !== chatId);
            const keysStr = entry.keys.slice(0, 3).join(', ');

            html += `
                <div class="wcb-entry-row">
                    <input type="checkbox"
                        class="wcb-entry-check"
                        data-book="${escHtml(book.name)}"
                        data-uid="${entry.uid}"
                        data-comment="${escHtml(entry.comment)}"
                        ${bound ? 'checked' : ''} />
                    <span class="wcb-entry-name" title="${escHtml(entry.comment)}">${escHtml(entry.comment)}</span>
                    ${keysStr ? `<span class="wcb-entry-keys" title="${escHtml(entry.keys.join(', '))}">${escHtml(keysStr)}</span>` : ''}
                    ${otherChats.length > 0 ? `<span class="wcb-entry-bound" title="也绑定到: ${escHtml(otherChats.join(', '))}">+${otherChats.length}</span>` : ''}
                </div>
            `;
        }

        html += '</div></div>';
        return html;
    }

    /** 绑定面板事件 */
    function bindPanelEvents(container) {
        // 启用/禁用开关
        container.querySelector('#wcb-enabled')?.addEventListener('change', (e) => {
            getSettings().enabled = e.target.checked;
            saveSettingsDebounced();
        });

        // 刷新按钮
        container.querySelector('#wcb-refresh')?.addEventListener('click', async () => {
            cachedBooks = null;
            await renderPanel();
        });

        // 立即应用
        container.querySelector('#wcb-apply-now')?.addEventListener('click', async () => {
            await applyBindings();
            toastr?.success?.('已应用绑定') || console.log('[WI-Chat-Binder] 已应用');
        });

        // 全部解绑
        container.querySelector('#wcb-unbind-all')?.addEventListener('click', async () => {
            const settings = getSettings();
            const chatId = getChatId();
            if (chatId && settings.bindings[chatId]) {
                delete settings.bindings[chatId];
                saveSettingsDebounced();
                await renderPanel();
                toastr?.info?.('已清除当前聊天的所有绑定') || console.log('[WI-Chat-Binder] 已清除');
            }
        });

        // 世界书折叠/展开
        container.querySelectorAll('.wcb-book-header').forEach(header => {
            header.addEventListener('click', () => {
                const entries = header.nextElementSibling;
                const icon = header.querySelector('.wcb-toggle-icon');
                entries.classList.toggle('hidden');
                icon?.classList.toggle('collapsed');
            });
        });

        // 条目绑定勾选
        container.querySelectorAll('.wcb-entry-check').forEach(checkbox => {
            checkbox.addEventListener('change', async (e) => {
                const bookName = e.target.dataset.book;
                const entryUid = parseInt(e.target.dataset.uid);
                const entryComment = e.target.dataset.comment;

                if (e.target.checked) {
                    bindEntry(bookName, entryUid, entryComment);
                } else {
                    unbindEntry(bookName, entryUid);
                }

                // 实时应用：勾选后立即启用/禁用该条目
                await applyBindings();

                // 更新计数显示
                const settings = getSettings();
                const chatId = getChatId();
                const infoBar = container.querySelector('.wcb-info-bar span');
                if (infoBar) {
                    const count = settings.bindings[chatId]?.length || 0;
                    infoBar.innerHTML = `当前聊天已绑定 <strong>${count}</strong> 个条目`;
                }
            });
        });
    }

    function escHtml(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // ─── 注册设置面板 ───

    async function initUI() {
        // 在扩展面板中添加我们的 UI
        const settingsHtml = `
            <div class="wi_chat_binder-settings">
                <div class="inline-drawer">
                    <div class="inline-drawer-toggle inline-drawer-header">
                        <b>WI Chat Binder</b>
                        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
                    </div>
                    <div class="inline-drawer-content">
                        <div id="wi-chat-binder-panel"></div>
                    </div>
                </div>
            </div>
        `;

        const extensionsPanel = document.getElementById('extensions_settings');
        if (extensionsPanel) {
            extensionsPanel.insertAdjacentHTML('beforeend', settingsHtml);
        } else {
            // 兜底：等待 DOM 就绪
            const observer = new MutationObserver((mutations, obs) => {
                const panel = document.getElementById('extensions_settings');
                if (panel) {
                    panel.insertAdjacentHTML('beforeend', settingsHtml);
                    obs.disconnect();
                }
            });
            observer.observe(document.body, { childList: true, subtree: true });
        }
    }

    // ─── 注册 Slash 命令 ───

    function registerCommands() {
        const ctx = SillyTavern.getContext();
        if (!ctx.SlashCommandParser) return;

        try {
            const { SlashCommandParser, SlashCommand, SlashCommandArgument, ARGUMENT_TYPE } = ctx;

            // /wcb-apply — 手动应用绑定
            SlashCommandParser.addCommandObject(SlashCommand.fromProps({
                name: 'wcb-apply',
                helpString: '立即应用 WI Chat Binder 的绑定',
                callback: async () => {
                    await applyBindings();
                    return '已应用 WI Chat Binder 绑定';
                },
            }));

            // /wcb-list — 列出当前聊天的绑定
            SlashCommandParser.addCommandObject(SlashCommand.fromProps({
                name: 'wcb-list',
                helpString: '列出当前聊天绑定的世界书条目',
                callback: () => {
                    const settings = getSettings();
                    const chatId = getChatId();
                    if (!chatId) return '未打开聊天';
                    const bindings = settings.bindings[chatId] || [];
                    if (bindings.length === 0) return '当前聊天无绑定条目';
                    return bindings.map(b =>
                        `📖 ${b.bookName} → ${b.entryComment || '#' + b.entryUid}`
                    ).join('\n');
                },
            }));

            console.log('[WI-Chat-Binder] 已注册 Slash 命令: /wcb-apply, /wcb-list');
        } catch (e) {
            console.warn('[WI-Chat-Binder] 注册 Slash 命令失败:', e);
        }
    }

    // ─── 清理失效绑定 ───

    function cleanupStaleBindings() {
        const settings = getSettings();
        const ctx = SillyTavern.getContext();
        const bookNames = new Set(ctx.getWorldInfoNames?.() || []);
        let cleaned = false;

        for (const chatId of Object.keys(settings.bindings)) {
            const before = settings.bindings[chatId].length;
            settings.bindings[chatId] = settings.bindings[chatId].filter(
                b => bookNames.has(b.bookName),
            );
            if (settings.bindings[chatId].length === 0) {
                delete settings.bindings[chatId];
                cleaned = true;
            } else if (settings.bindings[chatId].length !== before) {
                cleaned = true;
            }
        }

        if (cleaned) {
            saveSettingsDebounced();
            console.log('[WI-Chat-Binder] 已清理失效绑定');
        }
    }

    // ─── 事件监听 ───

    // 聊天切换时自动应用
    eventSource.on(event_types.CHAT_CHANGED, async () => {
        console.log('[WI-Chat-Binder] 检测到聊天切换');
        await applyBindings();

        // 刷新 UI
        cachedBooks = null; // 清缓存，确保条目状态最新
        if (document.getElementById('wi-chat-binder-panel')) {
            await renderPanel();
        }
    });

    // 世界书更新时刷新缓存
    eventSource.on(event_types.WORLDINFO_UPDATED, () => {
        cachedBooks = null;
    });

    // ─── 启动 ───

    await initUI();
    registerCommands();

    // 延迟清理和初始渲染
    setTimeout(async () => {
        cleanupStaleBindings();
        if (document.getElementById('wi-chat-binder-panel')) {
            await renderPanel();
        }
    }, 2000);

    console.log('[WI-Chat-Binder] 插件已加载 ✓');
})();
