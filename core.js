/** WI Chat Binder 2.1 — pure state helpers (Karl / Klaus). */
export const LORE_SOURCES = ['globalLore', 'characterLore', 'chatLore', 'personaLore'];
const own = (o, k) => Object.prototype.hasOwnProperty.call(o ?? {}, k);

export function chatIdentity(ctx) {
    if (ctx.chatId == null || ctx.chatId === '') return null;
    const group = ctx.groupId;
    if (group != null && group !== '') {
        const name = ctx.groups?.find(g => String(g.id) === String(group))?.name ?? String(group);
        return { key: JSON.stringify(['group', String(group), String(ctx.chatId)]), scope: JSON.stringify(['group', String(group)]), label: `${name} / ${ctx.chatId}` };
    }
    const character = ctx.characters?.[ctx.characterId];
    if (!character?.avatar) return null; // never use an unstable array index as a persistent ID
    return { key: JSON.stringify(['character', character.avatar, String(ctx.chatId)]), scope: JSON.stringify(['character', character.avatar]), label: `${character.name ?? character.avatar} / ${ctx.chatId}` };
}

export function entryKey(world, uid) {
    return JSON.stringify([String(world), String(uid)]);
}

export function ensureProfile(profiles, identity) {
    if (!own(profiles, identity.key)) profiles[identity.key] = { scope: identity.scope, label: identity.label, states: {} };
    return profiles[identity.key];
}

export function enabledFor(profile, world, uid, defaultDisabled) {
    const key = entryKey(world, uid);
    return own(profile?.states, key) && typeof profile.states[key] === 'boolean' ? profile.states[key] : defaultDisabled !== true;
}

export function captureDefault(profile, world, uid, defaultDisabled) {
    const key = entryKey(world, uid);
    if (own(profile.states, key) && typeof profile.states[key] === 'boolean') return false;
    profile.states[key] = defaultDisabled !== true;
    return true;
}

export function setEnabled(profile, world, uid, enabled) {
    profile.states[entryKey(world, uid)] = Boolean(enabled);
}

export function isManaged(entry, world, excludedPrefixes = ['TavernDB-ACU-']) {
    const name = String(entry?.comment || entry?.title || '');
    return !excludedPrefixes.some(prefix => prefix && (name.startsWith(prefix) || String(world).startsWith(prefix)));
}

export function applyToLoadedEntries(profile, payload, shouldManage = () => true) {
    let changed = false;
    for (const source of LORE_SOURCES) {
        if (!Array.isArray(payload?.[source])) continue;
        for (const entry of payload[source]) {
            if (typeof entry?.world !== 'string' || entry.uid == null || !shouldManage(entry, entry.world)) continue;
            if (captureDefault(profile, entry.world, entry.uid, entry.disable)) changed = true;
            // Only mutate the transient scanner entry, never the source world book.
            entry.disable = !enabledFor(profile, entry.world, entry.uid, entry.disable);
        }
    }
    return changed;
}

export function activeBookNames(ctx, wi) {
    const names = new Set();
    const add = name => { if (typeof name === 'string' && name) names.add(name); };
    const addCharacter = c => {
        if (!c) return;
        add(c.data?.extensions?.world);
        const filename = c.avatar?.replace(/\.[^/.]+$/, '');
        const extra = wi.world_info?.charLore?.find(e => e.name === filename);
        if (Array.isArray(extra?.extraBooks)) extra.extraBooks.forEach(add);
    };
    if (Array.isArray(wi.selected_world_info)) wi.selected_world_info.forEach(add);
    add(ctx.chatMetadata?.[wi.METADATA_KEY ?? 'world_info']);
    add(ctx.powerUserSettings?.persona_description_lorebook);
    if (ctx.groupId != null && ctx.groupId !== '') {
        const group = ctx.groups?.find(g => String(g.id) === String(ctx.groupId));
        for (const avatar of group?.members ?? []) addCharacter(ctx.characters?.find?.(c => c.avatar === avatar));
    } else addCharacter(ctx.characters?.[ctx.characterId]);
    return [...names];
}
