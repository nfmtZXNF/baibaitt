import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { parse } from 'espree';

async function loadModule(file, context, mocks) {
    const code = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
    const imports = parse(code, { ecmaVersion: 'latest', sourceType: 'module' }).body
        .filter(node => node.type === 'ImportDeclaration');
    const dependencies = new Map();
    const module = new vm.SourceTextModule(code, { context, identifier: file });
    await module.link(source => {
        if (!dependencies.has(source)) {
            const values = mocks[source] || {};
            const names = new Set(Object.keys(values));
            for (const entry of imports.filter(entry => entry.source.value === source)) {
                for (const specifier of entry.specifiers) {
                    if (specifier.type === 'ImportSpecifier') names.add(specifier.imported.name);
                }
            }
            dependencies.set(source, new vm.SyntheticModule([...names], function () {
                for (const name of names) this.setExport(name, values[name]);
            }, { context }));
        }
        return dependencies.get(source);
    });
    await module.evaluate();
    return module.namespace;
}

test('built-in update check targets the public TauriTavern fork manifest', async () => {
    const source = await readFile(new URL('../src/features/updateCheck.js', import.meta.url), 'utf8');
    assert.match(source, /raw\.githubusercontent\.com\/nfmtZXNF\/baibaitt\/main\/manifest\.json/);
    assert.doesNotMatch(source, /raw\.githubusercontent\.com\/baibai-git\/SillyTavern-Mobile-Resize-Guard/);
});

test('TT chat surface disables legacy chat DOM and scroll optimizations', async () => {
    const context = vm.createContext({
        __TAURITAVERN_HOST__: { platform: 'android', kind: 'mobile' },
        __TAURITAVERN__: { api: { chatSurface: { isManagedOwnershipRequired: () => true } } },
        HTMLElement: class HTMLElement {},
        console: { debug() {} },
        setTimeout,
        clearTimeout,
    });
    const ttCompat = await loadModule('features/ttCompat.js', context, {});
    assert.equal(ttCompat.isTauriTavernHost(), true);
    assert.equal(ttCompat.isTauriTavernChatSurfaceManaged(), true);

    const registrations = [];
    const extensionState = {};
    const state = { installed: false };
    const completionScroll = await loadModule('chat/completionScroll.js', context, {
        '@sillytavern/script': {
            event_types: {
                GENERATION_STARTED: 'start', GENERATION_STOPPED: 'stop', GENERATION_ENDED: 'end',
                USER_MESSAGE_RENDERED: 'user', CHARACTER_MESSAGE_RENDERED: 'char',
            },
            eventSource: { on: event => registrations.push(event), removeListener() {} },
        },
        './constants.js': {
            LONG_CHAT_DOM_RENDER_SCROLL_BOTTOM_SETTLE_MS: 900,
            LONG_CHAT_DOM_RENDER_SCROLL_BOTTOM_STABLE_FRAMES: 6,
            LONG_CHAT_DOM_RENDER_SCROLL_BOTTOM_TOLERANCE: 8,
            MESSAGE_COMPLETION_SCROLL_HANDLER_KEY: 'handler',
        },
        './longChatRender.js': {
            applyLongChatDomRenderOptimizationStyle() {},
            ensureLongChatDomRenderBottomAnchor() {},
            getLongChatDomRenderLatestMessageElement() { return null; },
            getLongChatDomRenderLatestMessageStartScrollTop() { return 0; },
            isLongChatDomRenderAtBottom() { return true; },
            removeLongChatDomRenderBottomAnchor() {},
        },
        './state.js': { extensionState, settings: { messageCompletionScrollToMiddleEnabled: true } },
        './welcomeRecent.js': { isWelcomePageDisplayed: () => false },
        '../features/ttCompat.js': ttCompat,
    });
    completionScroll.applyMessageCompletionScrollToMiddle();
    assert.equal(registrations.length, 0);
    assert.equal(extensionState.handler.installed, false);
    assert.equal(state.installed, false);
});

test('TT host leaves mobile input focus and scroll policy to the host', async () => {
    class FakeElement {
        matches() { return true; }
    }
    const context = vm.createContext({
        __TAURITAVERN_HOST__: { platform: 'android', kind: 'mobile' },
        HTMLElement: FakeElement,
        console: { debug() {} },
        setTimeout,
        clearTimeout,
    });
    const ttCompat = await loadModule('features/ttCompat.js', context, {});
    const mobileKeyboard = await loadModule('chat/mobileKeyboard.js', context, {
        '@sillytavern/scripts/RossAscends-mods': { isMobile: () => true },
        './constants.js': {
            CHAT_MESSAGE_EDIT_SELECTOR: '#chat .mes_edit',
            MOBILE_AUTO_KEYBOARD_DIRECT_FOCUS_WINDOW_MS: 1500,
            MOBILE_AUTO_KEYBOARD_FOCUS_PATCH_KEY: 'focusPatch',
            MOBILE_AUTO_KEYBOARD_HANDLER_KEY: 'keyboardHandler',
            MOBILE_AUTO_KEYBOARD_JQUERY_FOCUS_PATCH_KEY: 'jqFocusPatch',
            MOBILE_AUTO_KEYBOARD_JQUERY_TRIGGER_PATCH_KEY: 'jqTriggerPatch',
            MOBILE_AUTO_KEYBOARD_TARGET_SELECTOR: '#curEditTextarea',
            MOBILE_CHAT_ENTRY_KEYBOARD_TARGET_SELECTOR: '#send_textarea',
            MOBILE_DIRECT_KEYBOARD_TARGET_SELECTOR: '#curEditTextarea, #send_textarea',
            MOBILE_MESSAGE_EDIT_CARET_CONTEXT_LINES: 2,
            MOBILE_MESSAGE_EDIT_CARET_VISIBLE_PADDING: 24,
            MOBILE_MESSAGE_EDIT_EDITOR_SCROLL_INTENT_MS: 1200,
            MOBILE_MESSAGE_EDIT_SCROLL_RESTORE_DELAYS: [0, 50],
            MOBILE_MESSAGE_EDIT_SCROLL_RESTORE_TOLERANCE: 2,
            MOBILE_MESSAGE_EDIT_SCROLL_TOP_PATCH_KEY: 'scrollPatch',
            MOBILE_MESSAGE_EDIT_SELECTOR: '#curEditTextarea',
        },
        './state.js': {
            extensionState: {},
            settings: {
                mobileAutoKeyboardSuppressionEnabled: true,
                mobileMessageEditScrollGuardEnabled: true,
            },
            LOG_PREFIX: '[test]',
        },
        '../features/ttCompat.js': ttCompat,
    });

    assert.equal(mobileKeyboard.shouldSuppressMobileAutoKeyboardFocus(new FakeElement()), false);
    assert.equal(mobileKeyboard.isMobileMessageEditScrollGuardEnabled(), false);
});

test('TT host does not install legacy welcome recent-chat interception', async () => {
    let listeners = 0;
    const document = {
        addEventListener() { listeners += 1; },
        removeEventListener() {},
    };
    const context = vm.createContext({ document, console: { debug() {} } });
    const ttCompat = await loadModule('features/ttCompat.js', context, {
    });
    // Provide the host marker after loading the pure capability helper.
    context.__TAURITAVERN_HOST__ = { platform: 'android', kind: 'mobile' };
    const extensionState = {};
    const welcome = await loadModule('chat/welcomeRecent.js', context, {
        '@sillytavern/script': {},
        '@sillytavern/scripts/i18n': { t: value => value },
        './constants.js': {
            WELCOME_PANEL_SELECTOR: '#chat .welcomePanel',
            WELCOME_RECENT_CHAT_ACTION_SELECTOR: '.renameChat, button',
            WELCOME_RECENT_CHAT_DIRECT_OPEN_CURRENT_HANDLER_KEY: 'current',
            WELCOME_RECENT_CHAT_DIRECT_OPEN_HANDLER_KEY: 'handler',
            WELCOME_RECENT_CHAT_SELECTOR: '#chat .welcomePanel .recentChat',
        },
        './hostAliases.js': {},
        './state.js': { LOG_PREFIX: '[test]', extensionState, settings: { welcomeRecentChatDirectOpenEnabled: true } },
        '../features/ttCompat.js': ttCompat,
    });
    welcome.applyWelcomeRecentChatDirectOpenOptimization();
    assert.equal(listeners, 0);
    assert.equal(extensionState.handler, undefined);
});

test('TT host uses the native regex UI instead of the legacy replacement editor', async () => {
    let clicks = 0;
    const document = {
        addEventListener(type) { if (type === 'click') clicks += 1; },
        removeEventListener() {},
    };
    const context = vm.createContext({ document, console: { debug() {} } });
    context.__TAURITAVERN_HOST__ = { platform: 'windows', kind: 'desktop' };
    const ttCompat = await loadModule('features/ttCompat.js', context, {});
    const installs = { vue: 0, observer: 0 };
    const regexQuickOps = await loadModule('features/regexQuickOps.js', context, {
        '@sillytavern/script': { event_types: {}, eventSource: {} },
        '@sillytavern/scripts/extensions': {},
        '@sillytavern/scripts/extensions/regex/engine': {},
        '@sillytavern/scripts/i18n': { t: value => value },
        './constants.js': {
            REGEX_CONTAINER_SELECTOR: '#regex_container',
            REGEX_PENDING_CHANGES_LIFECYCLE_HANDLER_KEY: 'lifecycle',
            REGEX_PRESET_GROUP_PORTABILITY_HANDLER_KEY: 'portability',
            REGEX_QUICK_OPERATION_HANDLER_KEY: 'clickHandler',
            REGEX_QUICK_OPERATION_OBSERVER_KEY: 'observer',
            REGEX_VUE_MANAGER_CLICK_HANDLER_KEY: 'vueClick',
            REGEX_VUE_NATIVE_RENDER_GUARD_KEY: 'vueGuard',
            REGEX_VUE_PRESET_RENAME_HANDLER_KEY: 'vueRename',
            REGEX_VUE_SCOPED_CONTEXT_HANDLER_KEY: 'vueScoped',
            SETTINGS_KEY: 'baiBaiToolkit',
        },
        './regexEditor.js': {},
        './regexGroupOps.js': {},
        './regexGroups.js': {},
        './regexImport.js': {},
        './regexNative.js': {},
        './regexPending.js': {},
        './regexVue.js': {
            installRegexVueManager: () => { installs.vue += 1; },
            isRegexVueManagerActive: () => false,
        },
        './state.js': { extensionState: {}, settings: { regexQuickOperationOptimizationEnabled: true }, LOG_PREFIX: '[test]' },
        './ttCompat.js': ttCompat,
    });
    regexQuickOps.applyRegexQuickOperationOptimization();
    assert.equal(clicks, 0);
    assert.equal(installs.vue, 0);
});

test('TT prompt role metadata includes tool calls, results, definitions and attachments', async () => {
    const context = vm.createContext({});
    const vueRender = await loadModule('preset/vueRender.js', context, {
        '@sillytavern/scripts/PromptManager': { INJECTION_POSITION: { RELATIVE: 0, ABSOLUTE: 1, ATTACH_EXISTING: 2 } },
    });

    assert.equal(vueRender.getPresetPromptRoleMeta({ role: 'tool_definition' }).roleIcon, 'fa-toolbox');
    assert.equal(vueRender.getPresetPromptRoleMeta({ role: 'tool' }).roleIcon, 'fa-reply');
    assert.equal(vueRender.getPresetPromptRoleMeta({ role: 'assistant', fields: { tool_calls: [{ id: 'c1' }] } }).role, 'tool_call');
    assert.equal(vueRender.getPresetPromptRoleMeta({ role: 'user' }).roleIcon, 'fa-user');
    assert.equal(vueRender.isPresetPromptAttached({ injection_position: 2 }), true);
    assert.equal(vueRender.isPresetPromptAttached({ injection_position: 0 }), false);
    assert.equal(vueRender.formatPresetPromptAttachedLabel({ attach_side: 'start', attach_role: 'user', attach_index: 2 }), 'Prepend to user 2');
});
