/** WI Chat Binder 2.1 — native world-info switch memory. Karl / Klaus. */
import * as wi from '../../../world-info.js';
import { chatIdentity, ensureProfile, enabledFor, captureDefault, setEnabled, applyToLoadedEntries, activeBookNames, isManaged } from './core.js';

const MODULE = 'wi_chat_binder', PANEL = 'wi-chat-binder-panel';
const LIST = '#world_popup_entries_list', SELECT = '#world_editor_select';
const ROW = '.world_entry[uid]', SWITCH = '[name="entryKillSwitch"]';
const getContext = () => SillyTavern.getContext();
const ctx = getContext(), events = ctx.eventTypes ?? ctx.event_types ?? {};
const supported = Boolean(events.WORLDINFO_ENTRIES_LOADED && ctx.eventSource?.on && typeof ctx.loadWorldInfo === 'function' && typeof ctx.saveSettingsDebounced === 'function');
let epoch = 0, books = [], shownKey = null, filter = '';
const collapsed = new Set(), rowBindings = new WeakMap(), fallbackBooks = new Map(), pendingLoads = new Map();
let scheduled = false;
const identity = () => chatIdentity(getContext());
function settings() {
    const s = getContext().extensionSettings[MODULE] ??= {};
    if (typeof s.enabled !== 'boolean') s.enabled = true;
    if (!s.profilesV2 || typeof s.profilesV2 !== 'object' || Array.isArray(s.profilesV2)) s.profilesV2 = {};
    if (!Array.isArray(s.excludedPrefixes)) s.excludedPrefixes = ['TavernDB-ACU-'];
    return s;
}
const save = () => getContext().saveSettingsDebounced();
const existing = id => id ? settings().profilesV2[id.key] : undefined;
const profile = id => ensureProfile(settings().profilesV2,id);
const managed = (entry,book) => isManaged(entry,book,settings().excludedPrefixes);
const notify = (msg) => globalThis.toastr?.info?.(msg);
const esc = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const currentPanel = () => document.getElementById(PANEL);
const enabledNow = () => supported && settings().enabled;
function activeNames() { return activeBookNames(getContext(),wi); }
function snapshot(p,list) {
    let changed = false;
    for (const b of list) for (const e of b.entries) if (managed(e,b.name) && captureDefault(p,b.name,e.uid,e.disabled)) changed=true;
    return changed;
}
function onEntriesLoaded(payload) {
    const id = identity();
    if (!enabledNow() || !id) return;
    if (applyToLoadedEntries(profile(id),payload,managed)) save();
}

// Native editor integration. The DOM is an overlay of the saved per-chat state.
// Only real native switch clicks are intercepted. No synthetic native clicks,
// no saveWorldInfo, and no mutation of the book object or editor's data closure.
function selectedBook() {
    const select = document.querySelector(SELECT);
    if (!select || select.value === '' || !/^\d+$/.test(select.value)) return null;
    const name = wi.world_names?.[Number(select.value)];
    return typeof name === 'string' && name ? name : null;
}
function rawBook(name) {
    try {
        if (wi.worldInfoCache?.has?.(name)) return wi.worldInfoCache.get(name);
    } catch(e) { console.debug('[WCB] cache read failed',e); }
    return fallbackBooks.get(name);
}
function loadBook(name) {
    if (pendingLoads.has(name)) return pendingLoads.get(name);
    const promise = Promise.resolve().then(()=>getContext().loadWorldInfo(name)).then(data=>{
        if (data?.entries) fallbackBooks.set(name,data);
        return data;
    }).finally(()=>pendingLoads.delete(name));
    pendingLoads.set(name,promise);
    return promise;
}
function getRawEntry(data,uid) {
    const entry = data?.entries?.[uid];
    return entry && typeof entry === 'object' ? entry : null;
}
function rowMatches(row,entry) {
    // Native editor stores actual comment in textarea; guards against stale rows
    // after a book selection change, where different books may reuse the same UID.
    const input = row.querySelector('textarea[name="comment"]');
    return !input || String(input.value ?? '') === String(entry.comment ?? '');
}
function markRow(row,control,on) {
    const toggle = (el,cls,value) => { if (el.classList.contains(cls)!==value) el.classList.toggle(cls,value); };
    toggle(row,'disabledWIEntry',!on);
    toggle(control,'fa-toggle-on',on);
    toggle(control,'fa-toggle-off',!on);
    if(control.getAttribute('aria-pressed')!==String(on))control.setAttribute('aria-pressed',String(on));
}
function syncNative() {
    const list=document.querySelector(LIST), name=selectedBook();
    if (!list || !name) return;
    const rows=[...list.querySelectorAll(ROW)];
    if (!rows.length) return;
    const data=rawBook(name);
    if (!data?.entries) {
        if(!pendingLoads.has(name))loadBook(name).then(d=>{if(d?.entries)scheduleNative();}).catch(e=>console.warn('[WCB] editor read failed',e));
        return;
    }
    const id=identity(), applies=enabledNow() && id && activeNames().includes(name);
    let p=applies?profile(id):null, changed=false;
    for(const row of rows) {
        const control=row.querySelector(SWITCH), uid=row.getAttribute('uid');
        if(!control||uid===null)continue;
        const prev=rowBindings.get(row);
        // A surviving row from a previously selected book must never be rebound.
        if(prev && prev.name!==name)continue;
        const entry=getRawEntry(data,uid);
        if(!entry || (!prev && !rowMatches(row,entry)))continue;
        rowBindings.set(row,{name,uid});
        const use=Boolean(p && managed(entry,name));
        if(use && captureDefault(p,name,uid,entry.disable===true))changed=true;
        const on=use?enabledFor(p,name,uid,entry.disable===true):entry.disable!==true;
        // Leave unowned native rows untouched. Restore only rows previously overlaid.
        if(use || prev?.overlaid)markRow(row,control,on);
        rowBindings.set(row,{name,uid,overlaid:use});
    }
    if(changed)save();
}
function scheduleNative() {
    if(scheduled)return;
    scheduled=true;
    requestAnimationFrame(()=>{scheduled=false;syncNative();});
}
function nativeClick(e) {
    if (!enabledNow())return;
    const control=e.target?.closest?.(SWITCH), row=control?.closest(ROW);
    if(!row || !row.closest(LIST))return;
    const id=identity(), name=selectedBook();
    if(!id||!name||!activeNames().includes(name))return;
    // Resolve immediately in case of a click before the next animation frame.
    syncNative();
    const binding=rowBindings.get(row), entry=getRawEntry(rawBook(name),row.getAttribute('uid'));
    if(binding?.name!==name||!entry){
        e.preventDefault();e.stopImmediatePropagation();notify('世界书正在刷新，请稍后再点开关。');scheduleNative();return;
    }
    if(!managed(entry,name))return;
    e.preventDefault();e.stopImmediatePropagation();
    const p=profile(id), next=!enabledFor(p,name,binding.uid,entry.disable===true);
    setEnabled(p,name,binding.uid,next);
    save();
    markRow(row,control,next);
    syncNative();
    if(shownKey===id.key)paint();
}

async function refresh() {
    scheduleNative();
    const panel=currentPanel(), ticket=++epoch, c=getContext(), id=chatIdentity(c);
    if(shownKey!==id?.key){filter='';collapsed.clear();}
    shownKey=id?.key??null;books=[];
    if(panel)panel.innerHTML='<div class="wcb-empty">正在读取当前聊天的世界书…</div>';
    if(!supported||!id){paint();return;}
    const names=activeBookNames(c,wi);
    const results=await Promise.all(names.map(async name=>{
        try{
            const data=await loadBook(name);
            if(!data?.entries)return {name,error:true,entries:[]};
            return {name,entries:Object.entries(data.entries).map(([key,e])=>({uid:e.uid??key,comment:e.comment||e.title||`#${key}`,keys:Array.isArray(e.key)?e.key.map(String):[],disabled:e.disable===true}))};
        }catch(e){console.warn('[WCB] book read failed',name,e);return {name,error:true,entries:[]};}
    }));
    if(ticket!==epoch||identity()?.key!==id.key)return;
    books=results;
    if(enabledNow()&&snapshot(profile(id),books))save();
    paint();scheduleNative();
}
function paint() {
    const panel=currentPanel();if(!panel)return;
    const id=identity(),s=settings(),active=enabledNow(),p=active?existing(id):undefined;
    const on=(b,e)=>managed(e,b.name)?enabledFor(p,b.name,e.uid,e.disabled):!e.disabled;
    const all=books.flatMap(b=>b.entries.map(e=>[b,e])).filter(([b,e])=>managed(e,b.name));
    const count=all.filter(([b,e])=>on(b,e)).length, disabled=active?'':' disabled';
    let html=`<div class="wcb-header"><b>WI Chat Binder 2.1</b><label><input type="checkbox" id="wcb-enabled" ${s.enabled?'checked':''} ${supported?'':'disabled'}> 自动记忆</label></div>`;
    if(!supported)html+='<div class="wcb-note">当前酒馆版本缺少所需扫描接口；插件未接管。</div>';
    else if(!id)html+='<div class="wcb-empty">请先打开一个聊天存档。</div>';
    else{
        html+=`<div class="wcb-note">当前存档：${esc(id.label)}</div><div class="wcb-info-bar">${active?'自动记忆 · 原生世界书同步':'插件停用 · 原书状态'} · 开启 ${count} / ${all.length}</div><div class="wcb-note">直接在酒馆原生世界书点开关即可，自动保存并随聊天切换。下面的列表是可选快捷入口。</div>`;
        html+=`<div class="wcb-toolbar"><button type="button" data-act="refresh">刷新</button><button type="button" data-act="on"${disabled}>全部开启</button><button type="button" data-act="off"${disabled}>全部关闭</button><button type="button" data-act="reset"${disabled}>恢复原书默认</button></div>`;
        const copies=Object.entries(s.profilesV2).filter(([key,val])=>key!==id.key&&val?.scope===id.scope);
        if(copies.length)html+=`<div class="wcb-toolbar"><select id="wcb-copy-source" aria-label="复制来源"${disabled}><option value="">从同角色/群组存档复制…</option>${copies.map(([key,val])=>`<option value="${esc(key)}">${esc(val.label)}</option>`).join('')}</select><button type="button" data-act="copy"${disabled}>复制</button></div>`;
        html+=`<details class="wcb-range"><summary>管理范围（防止与记忆插件冲突）</summary><div class="wcb-note">仅管理当前聊天关联的世界书。排除书名/条目名称前缀，每行一个；留空则不排除。</div><textarea id="wcb-excluded" rows="2">${esc(s.excludedPrefixes.join('\n'))}</textarea><button type="button" data-act="exclude">保存排除规则</button></details><details class="wcb-list" ${s.listOpen?'open':''}><summary>查看 / 调整当前存档条目</summary><input type="search" id="wcb-search" placeholder="搜索书名、条目、关键词" value="${esc(filter)}">`;
        if(!books.length)html+='<div class="wcb-empty">未找到当前聊天关联的世界书。</div>';
        for(let bi=0;bi<books.length;bi++){
            const b=books[bi],n=b.entries.filter(e=>on(b,e)).length;
            html+=`<section class="wcb-book-section"><button type="button" class="wcb-book-header" data-act="fold" data-bi="${bi}"><span>📖 ${esc(b.name)} (${n}/${b.entries.length})</span><span>${collapsed.has(b.name)?'▶':'▼'}</span></button><div class="wcb-book-entries" ${collapsed.has(b.name)?'hidden':''}>`;
            if(b.error)html+='<div class="wcb-note">读取失败，请刷新。</div>';
            else{
                html+=`<div class="wcb-toolbar wcb-book-tools"><button type="button" data-act="book-on" data-bi="${bi}"${disabled}>全开</button><button type="button" data-act="book-off" data-bi="${bi}"${disabled}>全关</button></div>`;
                for(let ei=0;ei<b.entries.length;ei++){
                    const e=b.entries[ei],m=managed(e,b.name);
                    html+=`<button type="button" class="wcb-entry-row wcb-entry-button" data-act="entry" data-bi="${bi}" data-ei="${ei}" data-search="${esc([b.name,e.comment,...e.keys].join(' ').toLowerCase())}" aria-pressed="${on(b,e)}" ${active&&m?'':'disabled'}><span class="wcb-switch-icon">${on(b,e)?'●':'○'}</span><span class="wcb-entry-name">${esc(e.comment)}</span><span class="wcb-entry-keys">${m?esc(e.keys.slice(0,3).join(', ')):'不接管'}</span></button>`;
                }
            }
            html+='</div></section>';
        }
        html+='</details><div class="wcb-note">开启表示允许正常扫描；关键词、常驻、概率等原生规则仍有效。原书默认数据不被改写。</div>';
    }
    panel.innerHTML=html;
    panel.querySelector('#wcb-enabled')?.addEventListener('change',e=>{if(supported){s.enabled=e.target.checked;save();syncNative();refresh();}});
    panel.querySelector('.wcb-list')?.addEventListener('toggle',e=>{s.listOpen=e.target.open;});
    const valid=()=>id&&identity()?.key===id.key&&shownKey===id.key;
    const edit=fn=>{if(!valid()||!enabledNow())return;const pr=profile(id);snapshot(pr,books);fn(pr);save();syncNative();paint();};
    panel.querySelectorAll('[data-act]').forEach(el=>el.addEventListener('click',()=>{
        if(!valid())return;const act=el.dataset.act,b=books[Number(el.dataset.bi)];
        if(act==='refresh')return refresh();
        if(act==='exclude'){s.excludedPrefixes=(panel.querySelector('#wcb-excluded')?.value??'').split('\n').map(v=>v.trim()).filter(Boolean);save();syncNative();refresh();return;}
        if(act==='fold'&&b){if(collapsed.has(b.name))collapsed.delete(b.name);else collapsed.add(b.name);paint();return;}
        if(!enabledNow())return;
        if(act==='reset'){if(confirm('恢复当前存档为原书默认开关？')){delete s.profilesV2[id.key];save();syncNative();refresh();}return;}
        if(act==='copy'){const src=s.profilesV2[panel.querySelector('#wcb-copy-source')?.value];if(src?.scope===id.scope&&confirm('替换当前存档配置？')){s.profilesV2[id.key]={scope:id.scope,label:id.label,states:{...src.states}};snapshot(profile(id),books);save();syncNative();paint();}return;}
        if(act==='entry'){const e=b?.entries[Number(el.dataset.ei)];if(e&&managed(e,b.name))edit(pr=>setEnabled(pr,b.name,e.uid,!enabledFor(pr,b.name,e.uid,e.disabled)));return;}
        if(['on','off','book-on','book-off'].includes(act)){const targets=act.startsWith('book-')?(b?[b]:[]):books;edit(pr=>{for(const book of targets)for(const e of book.entries)if(managed(e,book.name))setEnabled(pr,book.name,e.uid,act.endsWith('on'));});}
    }));
    const search=panel.querySelector('#wcb-search');
    function applyFilter(){const q=filter.trim().toLowerCase();panel.querySelectorAll('.wcb-book-section').forEach(section=>{const rows=[...section.querySelectorAll('[data-search]')];rows.forEach(row=>row.hidden=Boolean(q&&!row.dataset.search.includes(q)));section.hidden=Boolean(q&&rows.length&&rows.every(row=>row.hidden));});}
    search?.addEventListener('input',()=>{filter=search.value;applyFilter();});applyFilter();
}
function mount(){if(currentPanel())return true;const root=document.getElementById('extensions_settings');if(!root)return false;root.insertAdjacentHTML('beforeend',`<div class="wi_chat_binder-settings"><div class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><b>WI Chat Binder</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div><div class="inline-drawer-content"><div id="${PANEL}"></div></div></div></div>`);refresh();return true;}
if(supported){
    ctx.eventSource.on(events.WORLDINFO_ENTRIES_LOADED,onEntriesLoaded);
    document.addEventListener('click',nativeClick,true);
    // Observe only actual editor changes. Pagination, filtering and book changes
    // can rebuild rows asynchronously; every rebuild reapplies the active snapshot.
    const observer=new MutationObserver(records=>{if(records.some(r=>{
        const t=r.target;return t.nodeType===1&&(t.closest?.(LIST)||t.closest?.(SELECT)||[...r.addedNodes].some(n=>n.nodeType===1&&(n.matches?.(LIST)||n.querySelector?.(LIST))));
    }))scheduleNative();});
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class']});
    document.addEventListener('change',e=>{if(e.target?.matches?.(SELECT))scheduleNative();},true);
    // jQuery-triggered selection changes are not native DOM events.
    if(globalThis.jQuery)globalThis.jQuery(document).on('change.wcb21',SELECT,scheduleNative);
}
if(events.CHAT_CHANGED)ctx.eventSource.on(events.CHAT_CHANGED,()=>{syncNative();refresh();});
if(events.WORLDINFO_UPDATED)ctx.eventSource.on(events.WORLDINFO_UPDATED,(name,data)=>{if(typeof name==='string'){if(data?.entries)fallbackBooks.set(name,data);else fallbackBooks.delete(name);}refresh();});
if(events.WORLDINFO_SETTINGS_UPDATED)ctx.eventSource.on(events.WORLDINFO_SETTINGS_UPDATED,()=>refresh());
document.addEventListener('click',e=>{if(e.target?.closest?.('.wi_chat_binder-settings .inline-drawer-toggle'))refresh();});
if(!mount()){const ob=new MutationObserver(()=>{if(mount())ob.disconnect();});ob.observe(document.body,{childList:true,subtree:true});}
if(ctx.SlashCommandParser&&ctx.SlashCommand){try{
    ctx.SlashCommandParser.addCommandObject(ctx.SlashCommand.fromProps({name:'wcb-list',helpString:'列出当前存档已保存开关',callback:()=>{const p=existing(identity());return p?Object.entries(p.states).map(([k,v])=>{const [book,uid]=JSON.parse(k);return `${book} #${uid}: ${v?'开启':'关闭'}`;}).join('\n'):'当前存档无配置';}}));
    ctx.SlashCommandParser.addCommandObject(ctx.SlashCommand.fromProps({name:'wcb-apply',helpString:'刷新当前存档及原生世界书显示',callback:async()=>{await refresh();syncNative();return '已刷新；生成时自动应用存档开关';}}));
}catch(e){console.warn('[WCB] Slash commands unavailable',e);}}
console.info(`[WI Chat Binder] v2.1.0-beta.1 ${supported?'已注册原生同步':'缺少兼容接口'}`);
