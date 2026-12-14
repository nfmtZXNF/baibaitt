import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { parse } from 'espree';

async function loadSwitchFast(context, mocks) {
    const code = await readFile(new URL('../src/preset/switchFast.js', import.meta.url), 'utf8');
    const imports = parse(code, { ecmaVersion: 'latest', sourceType: 'module' }).body
        .filter(node => node.type === 'ImportDeclaration');
    const dependencies = new Map();
    const module = new vm.SourceTextModule(code, { context, identifier: 'switchFast.js' });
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

const preset = name => ({
    prompts: [{ identifier: `${name}-prompt`, name: `${name} 条目`, content: name }],
    prompt_order: [{ character_id: 100001, order: [{ identifier: `${name}-prompt`, enabled: true }] }],
    extensions: { source: name },
});

async function harness({ incremental = false } = {}) {
    const calls = {
        directPanel: 0,
        nativeRender: [],
        nativeList: 0,
        tokenRefresh: 0,
        pendingTokens: 0,
        draggableInit: 0,
    };
    const timers = [];
    const oaiSettings = { ...preset('A'), preset_settings_openai: 'A' };
    const promptManager = {
        serviceSettings: oaiSettings,
        containerElement: { closest: () => null },
        configuration: { prefix: 'completion_', toggleDisabled: [] },
        activeCharacter: { id: 100001 },
        listElement: null,
        tokenHandler: { getCounts: () => ({}) },
        renderDebounced() {},
        async renderPromptManager() { calls.directPanel += 1; },
        async renderPromptManagerListItems() {},
        sanitizeServiceSettings() {},
        getPromptOrderForCharacter() { return this.serviceSettings.prompt_order[0].order; },
    };
    if (incremental) {
        promptManager.renderNowAndRefresh = function () {};
        promptManager.render = async afterTryGenerate => {
            calls.nativeRender.push(afterTryGenerate);
            calls.nativeList += 1;
        };
    }
    const extensionState = {};
    const context = vm.createContext({
        console: { debug() {} },
        structuredClone,
        setTimeout: fn => { timers.push(fn); return timers.length; },
        clearTimeout: () => {},
    });
    const switchFast = await loadSwitchFast(context, {
        '@sillytavern/scripts/openai': { oai_settings: oaiSettings, promptManager },
        './constants.js': {
            refreshPromptManagerTokensAfterPresetSwitchDebounced: () => { calls.tokenRefresh += 1; },
        },
        './state.js': {
            settings: { presetSwitchOptimizationEnabled: true },
            extensionState,
            LOG_PREFIX: '[test]',
        },
        './pendingChanges.js': {
            clearPendingPresetPromptChangesForPreset: () => {},
        },
        './groupState.js': {
            resetPresetPromptGroupRuntimeState: () => {},
        },
        './globalLibrary.js': {
            isPresetGlobalLibraryDialogOpen: () => false,
        },
        './util.js': {
            isPresetGroupingEnabled: () => false,
            isPresetGenerationActive: () => false,
        },
        './tokenizer.js': {
            markPromptManagerTokensPending: () => { calls.pendingTokens += 1; },
            flushPromptManagerTokenRefreshIfPendingVisible: () => {},
            getPromptManagerTokenRefreshQueueState: () => ({}),
        },
        './vueList.js': {
            installPresetVuePromptListRenderPatch: () => true,
            isPresetVuePromptListManagerActive: () => false,
        },
        './dragCustom.js': {
            patchPromptManagerDraggable: () => { calls.draggableInit += 1; },
        },
    });
    return { switchFast, promptManager, oaiSettings, extensionState, calls, timers };
}

test('TauriTavern preset switch leaves preset fields and panel rendering to the host', async () => {
    const h = await harness({ incremental: true });
    const originalRenderDebounced = h.promptManager.renderDebounced;

    await h.switchFast.handleOpenAiPresetChangedBefore({ preset: preset('B'), presetNameBefore: 'A' });

    assert.equal(h.oaiSettings.prompts[0].identifier, 'A-prompt');
    assert.equal(h.extensionState.openAiPresetSwitchEarlyRendered, false);
    assert.equal(h.calls.directPanel, 0);
    assert.deepEqual(h.calls.nativeRender, []);

    Object.assign(h.oaiSettings, preset('B'), { preset_settings_openai: 'B' });
    await h.switchFast.handleOpenAiPresetChangedAfter();

    assert.equal(h.oaiSettings.prompts[0].identifier, 'B-prompt');
    assert.equal(h.promptManager.renderDebounced, originalRenderDebounced);
    assert.equal(h.calls.directPanel, 0);
    assert.deepEqual(h.calls.nativeRender, []);
    assert.equal(h.calls.tokenRefresh, 1);
});

test('TauriTavern fast refresh awaits the native incremental render pipeline', async () => {
    const h = await harness({ incremental: true });
    Object.assign(h.oaiSettings, preset('B'), { preset_settings_openai: 'B' });

    await h.switchFast.renderPromptManagerListWithoutTokenStats();

    assert.deepEqual(h.calls.nativeRender, [false]);
    assert.equal(h.calls.nativeList, 1);
    assert.equal(h.calls.directPanel, 0);
});

test('legacy SillyTavern preset switch keeps its early-render fast path', async () => {
    const h = await harness();
    const originalRenderDebounced = h.promptManager.renderDebounced;
    h.extensionState.openAiPresetSwitchEarlyRendered = true;

    await h.switchFast.handleOpenAiPresetChangedAfter();

    assert.notEqual(h.promptManager.renderDebounced, originalRenderDebounced);
    assert.equal(h.promptManager.renderDebounced.__baiBaiToolkitPresetSwitchSuppressed, true);
    assert.equal(h.calls.tokenRefresh, 1);
    h.timers.filter(Boolean).forEach(timer => timer());
    assert.equal(h.promptManager.renderDebounced, originalRenderDebounced);
});
