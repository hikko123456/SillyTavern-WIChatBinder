/** WI Chat Binder — per-chat world-info snapshots. Original: Karl; v2: Klaus. */
import * as wi from '../../../world-info.js';
import { chatIdentity, ensureProfile, entryKey, enabledFor, captureDefault, setEnabled, applyToLoadedEntries, activeBookNames } from './core.js';

const MODULE = 'wi_chat_binder';
const PANEL = 'wi-chat-binder-panel';
const getContext = () => SillyTavern.getContext();
const ctx = getContext();
const events = ctx.eventTypes ?? ctx.event_types ?? {};
const supported = Boolean(events.WORLDINFO_ENTRIES_LOADED && ctx.eventSource?.on && typeof ctx.loadWorldInfo === 'function' && typeof ctx.saveSettingsDebounced === 'function');
let epoch = 0;
let books = [];
let shownKey = null;
let filter = '';
const collapsed = new Set();

function settings() {
    const all = getContext().extensionSettings;
    const s = all[MODULE] ??= {};
    if (typeof s.enabled !== 'boolean') s.enabled = true;
    // New schema. Preserve v1 bindings, but never interpret them as v2 snapshots.
    if (!s.profilesV2 || typeof s.profilesV2 !== 'object' || Array.isArray(s.profilesV2)) s.profilesV2 = {};
    return s;
}
function save() { getContext().saveSettingsDebounced(); }
function identity() { return chatIdentity(getContext()); }
function existing(id) { return id ? settings().profilesV2[id.key] : undefined; }
function profile(id) { return ensureProfile(settings().profilesV2, id); }
function snapshot(p, list) {
    let changed = false;
    for (const b of list) for (const e of b.entries) if (captureDefault(p, b.name, e.uid, e.disabled)) changed = true;
    return changed;
}
function notify(message) { globalThis.toastr?.info?.(message); }
function esc(v) { return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function currentPanel() { return document.getElementById(PANEL); }

// This hook is synchronous. ST awaits it before sorting and scanning the four lore arrays.
// It does not call saveWorldInfo or mutate the actual world book/cache objects.
function onEntriesLoaded(payload) {
    const id = identity();
    const s = settings();
    if (!supported || !s.enabled || !id) return;
    const p = profile(id);
    if (applyToLoadedEntries(p, payload)) save();
}

async function refresh() {
    const panel = currentPanel();
    if (!panel) return;
    const ticket = ++epoch;
    const c = getContext();
    const id = chatIdentity(c);
    if (shownKey !== id?.key) { filter = ''; collapsed.clear(); }
    shownKey = id?.key ?? null;
    books = [];
    panel.innerHTML = '<div class="wcb-empty">正在读取当前聊天的世界书…</div>';
    if (!supported || !id) { paint(); return; }
    const names = activeBookNames(c, wi);
    const results = await Promise.all(names.map(async name => {
        try {
            const data = await c.loadWorldInfo(name);
            if (!data?.entries) return { name, error: true, entries: [] };
            const entries = Object.entries(data.entries).map(([key, e]) => ({
                uid: e.uid ?? key, comment: e.comment || e.title || `#${key}`,
                keys: Array.isArray(e.key) ? e.key.map(String) : [], disabled: e.disable === true,
            }));
            return { name, entries };
        } catch (e) { console.warn('[WI Chat Binder] 读取失败', name, e); return { name, error: true, entries: [] }; }
    }));
    if (ticket !== epoch || identity()?.key !== id.key) return;
    books = results;
    if (settings().enabled) {
        const p = profile(id);
        if (snapshot(p, books)) save();
    }
    paint();
}

function paint() {
    const panel = currentPanel();
    if (!panel) return;
    const id = identity();
    const s = settings();
    const active = supported && s.enabled;
    const p = active ? existing(id) : undefined;
    const enabled = (b, e) => enabledFor(p, b.name, e.uid, e.disabled);
    const all = books.flatMap(b => b.entries.map(e => [b,e]));
    const count = all.filter(([b,e]) => enabled(b,e)).length;
    const disabled = !active ? ' disabled' : '';
    let html = `<div class="wcb-header"><b>WI Chat Binder 2.0</b><label><input type="checkbox" id="wcb-enabled" ${s.enabled?'checked':''} ${supported?'':'disabled'}> 启用插件</label></div>`;
    if (!supported) html += '<div class="wcb-note">当前酒馆版本缺少所需接口，插件未接管世界书。请更新 SillyTavern。</div>';
    else if (!id) html += '<div class="wcb-empty">请先打开一个聊天存档。</div>';
    else {
        const legacy = s.bindings && Object.keys(s.bindings).length;
        html += `<div class="wcb-note wcb-chat">当前存档：${esc(id.label)}</div>`;
        if (legacy) html += '<div class="wcb-note">检测到 1.x 旧绑定：已保留但不再执行。旧版曾改写的世界书默认开关需自行核对。</div>';
        html += `<div class="wcb-info-bar">${active?'当前存档独立状态':'插件停用 · 显示原书默认状态'} · 开启 ${count} / ${all.length}</div>
        <div class="wcb-toolbar"><button type="button" data-act="refresh">刷新</button><button type="button" data-act="on"${disabled}>全部开启</button><button type="button" data-act="off"${disabled}>全部关闭</button><button type="button" data-act="reset"${disabled}>恢复原书默认</button></div>`;
        const copies = Object.entries(s.profilesV2).filter(([key,val]) => key !== id.key && val?.scope === id.scope);
        if (copies.length) html += `<div class="wcb-toolbar"><select id="wcb-copy-source" aria-label="复制来源"${disabled}><option value="">从同角色/群组存档复制…</option>${copies.map(([key,val])=>`<option value="${esc(key)}">${esc(val.label)}</option>`).join('')}</select><button type="button" data-act="copy"${disabled}>复制</button></div>`;
        html += `<input type="search" id="wcb-search" placeholder="搜索书名、条目、关键词" value="${esc(filter)}" aria-label="搜索世界书条目">`;
        if (!books.length) html += '<div class="wcb-empty">当前未找到已启用的世界书。请先在酒馆中关联世界书，再刷新。</div>';
        for (let bi=0;bi<books.length;bi++) {
            const b=books[bi];
            const n=b.entries.filter(e=>enabled(b,e)).length;
            html += `<section class="wcb-book-section" data-book-index="${bi}"><button type="button" class="wcb-book-header" data-act="fold" data-bi="${bi}" aria-expanded="${!collapsed.has(b.name)}"><span>📖 ${esc(b.name)} (${n}/${b.entries.length})</span><span>${collapsed.has(b.name)?'▶':'▼'}</span></button><div class="wcb-book-entries" ${collapsed.has(b.name)?'hidden':''}>`;
            if (b.error) html += '<div class="wcb-note">读取失败，未修改该书。请刷新重试。</div>';
            else {
                html += `<div class="wcb-toolbar wcb-book-tools"><button type="button" data-act="book-on" data-bi="${bi}"${disabled}>全开</button><button type="button" data-act="book-off" data-bi="${bi}"${disabled}>全关</button></div>`;
                for(let ei=0;ei<b.entries.length;ei++) {
                    const e=b.entries[ei];
                    html += `<label class="wcb-entry-row" data-search="${esc([b.name,e.comment,...e.keys].join(' ').toLowerCase())}"><input type="checkbox" class="wcb-entry-check" data-bi="${bi}" data-ei="${ei}" ${enabled(b,e)?'checked':''}${disabled}><span class="wcb-entry-name" title="${esc(e.comment)}">${esc(e.comment)}</span><span class="wcb-entry-keys">${esc(e.keys.slice(0,3).join(', '))}</span></label>`;
                }
            }
            html += '</div></section>';
        }
        html += '<div class="wcb-note">开关自动保存；生成时生效。原生世界书编辑器仍显示原书默认状态。开启仅表示允许酒馆正常扫描，并非强制触发。</div>';
    }
    panel.innerHTML = html;
    panel.querySelector('#wcb-enabled')?.addEventListener('change', e => {
        if (!supported) return;
        settings().enabled = e.target.checked; save(); refresh();
    });
    if (!supported || !id) return;
    const valid = () => identity()?.key === id.key && shownKey === id.key;
    const edit = fn => {
        if (!valid() || !settings().enabled) return;
        const pr = profile(id);
        snapshot(pr,books); fn(pr); save(); paint();
    };
    panel.querySelectorAll('.wcb-entry-check').forEach(el => el.addEventListener('change', () => {
        const b=books[Number(el.dataset.bi)], e=b?.entries[Number(el.dataset.ei)];
        if (b && e) edit(pr=>setEnabled(pr,b.name,e.uid,el.checked));
    }));
    panel.querySelectorAll('[data-act]').forEach(el => el.addEventListener('click', () => {
        if (!valid()) return;
        const act=el.dataset.act, b=books[Number(el.dataset.bi)];
        if (act==='refresh') return refresh();
        if (act==='fold' && b) { if (collapsed.has(b.name)) collapsed.delete(b.name); else collapsed.add(b.name); paint(); return; }
        if (!settings().enabled) return;
        if (act==='reset') {
            if (!confirm('清除当前存档所有独立开关，重新读取原世界书默认状态？')) return;
            delete settings().profilesV2[id.key]; save(); refresh(); return;
        }
        if (act==='copy') {
            const key=panel.querySelector('#wcb-copy-source')?.value;
            const src=settings().profilesV2[key];
            if (!src || src.scope!==id.scope || key===id.key) return;
            if (!confirm('用选定存档的开关配置替换当前存档配置？')) return;
            settings().profilesV2[id.key]={scope:id.scope,label:id.label,states:{...src.states}};
            snapshot(profile(id),books); save(); paint(); return;
        }
        if (['on','off','book-on','book-off'].includes(act)) {
            const targets=act.startsWith('book-')?(b?[b]:[]):books;
            edit(pr=>{for(const book of targets)for(const e of book.entries)setEnabled(pr,book.name,e.uid,act.endsWith('on'));});
        }
    }));
    const search=panel.querySelector('#wcb-search');
    function applyFilter() {
        const q=filter.trim().toLowerCase();
        panel.querySelectorAll('.wcb-book-section').forEach(section=>{
            const rows=[...section.querySelectorAll('.wcb-entry-row')];
            rows.forEach(row=>{row.hidden=Boolean(q&&!row.dataset.search.includes(q));});
            section.hidden=Boolean(q&&rows.length&&rows.every(row=>row.hidden));
        });
    }
    search?.addEventListener('input',()=>{filter=search.value;applyFilter();});
    applyFilter();
}

function mount() {
    if (currentPanel()) return true;
    const root=document.getElementById('extensions_settings');
    if (!root) return false;
    root.insertAdjacentHTML('beforeend',`<div class="wi_chat_binder-settings"><div class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><b>WI Chat Binder</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div><div class="inline-drawer-content"><div id="${PANEL}"></div></div></div></div>`);
    refresh(); return true;
}
if (supported) ctx.eventSource.on(events.WORLDINFO_ENTRIES_LOADED,onEntriesLoaded);
if (events.CHAT_CHANGED) ctx.eventSource.on(events.CHAT_CHANGED,()=>{refresh();});
if (events.WORLDINFO_UPDATED) ctx.eventSource.on(events.WORLDINFO_UPDATED,()=>{refresh();});
// Refresh on panel expansion too, to catch changes to selected global books/persona.
document.addEventListener('click',e=>{if(e.target.closest?.('.wi_chat_binder-settings .inline-drawer-toggle'))refresh();});
if (!mount()) {
    const observer=new MutationObserver(()=>{if(mount())observer.disconnect();});
    observer.observe(document.body,{childList:true,subtree:true});
}
if (ctx.SlashCommandParser && ctx.SlashCommand) {
    try {
        ctx.SlashCommandParser.addCommandObject(ctx.SlashCommand.fromProps({name:'wcb-list',helpString:'列出当前存档已保存的世界书开关',callback:()=>{
            const p=existing(identity()); if(!p)return '当前存档无独立配置';
            return Object.entries(p.states).map(([key,val])=>{const [book,uid]=JSON.parse(key);return `${book} #${uid}: ${val?'开启':'关闭'}`;}).join('\n');
        }}));
        ctx.SlashCommandParser.addCommandObject(ctx.SlashCommand.fromProps({name:'wcb-apply',helpString:'刷新面板；独立开关在下一次世界书扫描时自动应用',callback:async()=>{await refresh();return '已刷新；下一次世界书扫描自动应用独立开关';}}));
    } catch(e) {console.warn('[WI Chat Binder] Slash 命令注册失败',e);}
}
console.info(`[WI Chat Binder] v2.0.0-beta.1 ${supported?'已注册扫描前事件':'缺少兼容接口，未启用'}`);
