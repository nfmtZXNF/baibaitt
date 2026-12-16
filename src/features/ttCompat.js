function isTauriTavernHost() {
    return Boolean(globalThis.__TAURITAVERN_HOST__ || globalThis.__TAURITAVERN__);
}

function getTauriTavernHostKind() {
    const kind = globalThis.__TAURITAVERN_HOST__?.kind;
    return typeof kind === 'string' ? kind : '';
}

function isTauriTavernMobileHost() {
    return isTauriTavernHost() && getTauriTavernHostKind() === 'mobile';
}

function isTauriTavernChatSurfaceManaged() {
    if (!isTauriTavernHost()) {
        return false;
    }

    try {
        return globalThis.__TAURITAVERN__?.api?.chatSurface?.isManagedOwnershipRequired?.() === true;
    } catch {
        return false;
    }
}

function isTauriTavernChatSurfaceActive() {
    return isTauriTavernHost() && (
        isTauriTavernChatSurfaceManaged()
        || Boolean(globalThis.__TAURITAVERN__?.api?.chatSurface)
    );
}

export {
    getTauriTavernHostKind,
    isTauriTavernChatSurfaceActive,
    isTauriTavernChatSurfaceManaged,
    isTauriTavernHost,
    isTauriTavernMobileHost,
};
