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

const t = (strings, ...values) => strings.reduce((text, part, index) => text + part + (index < values.length ? values[index] : ''), '');
const flatIds = model => (model?.items ?? []).flatMap(item => {
    if (item?.type === 'prompt') return [item.id];
    if (item?.type === 'group') return (item.children ?? []).filter(child => child?.type === 'prompt').map(child => child.id);
    return [];
});

test('semver comparison handles local TT prereleases without false updates', async () => {
    const context = vm.createContext({});
    const updateCheck = await loadModule('features/updateCheck.js', context, {
        './constants.js': { CURRENT_VERSION: '1.2.1-tt.4' },
    });

    assert.equal(updateCheck.isVersionGreater('1.2.1-tt.4', '1.2.1-tt.4'), false);
    assert.equal(updateCheck.isVersionGreater('1.2.1-tt.3', '1.2.1-tt.4'), false);
    assert.equal(updateCheck.isVersionGreater('1.2.1-tt.5', '1.2.1-tt.4'), true);
    assert.equal(updateCheck.isVersionGreater('1.2.1-tt.10', '1.2.1-tt.4'), true);
    assert.equal(updateCheck.isVersionGreater('1.2.1', '1.2.1-tt.4'), true);
    assert.equal(updateCheck.isVersionGreater('1.2.2', '1.2.1-tt.4'), true);
    assert.equal(updateCheck.isVersionGreater('1.2.0', '1.2.1-tt.4'), false);
});

async function presetHarness() {
    const saved = [];
    const oaiSettings = {
        preset_settings_openai: 'A',
        prompts: [{ identifier: 'old' }, { identifier: 'new' }],
        prompt_order: [{ character_id: 100001, order: [{ identifier: 'old', enabled: true }, { identifier: 'new', enabled: true }] }],
        extensions: {},
    };
    const openaiSettings = [structuredClone(oaiSettings)];
    const groupState = {
        groups: [{ id: 'group-1', name: '分组', order: 0, collapsed: false, enabled: true }],
        prompts: { old: { groupId: 'group-1' } },
    };
    const manager = {
        state: {
            items: [
                { type: 'header' },
                {
                    type: 'group', groupId: 'group-1',
                    children: [
                        { type: 'prompt', id: 'old', groupId: 'group-1' },
                        { type: 'prompt', id: 'new', groupId: 'group-1' },
                    ],
                },
            ],
        },
    };
    const promptManager = {
        serviceSettings: oaiSettings,
        activeCharacter: { id: 100001 },
        getPromptOrderForCharacter: () => oaiSettings.prompt_order[0].order,
        removePromptOrderForCharacter() {},
        addPromptOrderForCharacter() {},
    };
    let pending;
    const applyGroupToMemory = payload => {
        if (oaiSettings.preset_settings_openai !== payload.presetName) return;
        oaiSettings.extensions.baibaiToolkit = { presetPromptGroups: structuredClone(payload.groupState) };
        promptManager.serviceSettings.extensions = oaiSettings.extensions;
    };
    const context = vm.createContext({
        console: { debug() {}, error() {} },
        structuredClone,
        setTimeout: () => 1,
        clearTimeout: () => {},
        window: { addEventListener() {} },
        document: { addEventListener() {}, querySelector: () => null, visibilityState: 'visible' },
        toastr: { success() {}, error() {} },
    });
    pending = await loadModule('preset/pendingChanges.js', context, {
        '@sillytavern/script': { saveSettings: async () => {}, getRequestHeaders: () => ({}) },
        '@sillytavern/scripts/i18n': { t },
        '@sillytavern/scripts/openai': {
            oai_settings: oaiSettings,
            openai_settings: openaiSettings,
            openai_setting_names: { A: 0 },
            promptManager,
            settingsToUpdate: {
                prompts: ['#prompts', 'prompts'],
                prompt_order: ['#order', 'prompt_order'],
                extensions: ['#extensions', 'extensions'],
            },
        },
        '@sillytavern/scripts/preset-manager': {
            getPresetManager: () => ({
                savePreset: async (name, snapshot) => { saved.push({ name, snapshot: structuredClone(snapshot) }); },
            }),
        },
        './autoBackup.js': {
            getOpenAiPresetSaveStateName: name => name,
            isOpenAiPresetRenameSaveGateActive: () => false,
            isPresetRenameInProgress: () => false,
            getOpenAiPresetRenameSaveGate: () => null,
        },
        './constants.js': {
            PRESET_PENDING_CHANGES_FOCUSOUT_CHECK_DELAY_MS: 60,
            PRESET_PENDING_CHANGES_VISIBILITY_CHECK_DELAY_MS: 120,
            PRESET_PENDING_CHANGES_VISIBILITY_FALLBACK_DELAY_MS: 1000,
        },
        './dragCustom.js': { isPromptManagerReadyForCustomDrag: () => true },
        './groupState.js': {
            getPresetPromptGroupState: () => groupState,
            getPresetPromptGroupRuntimePresetName: () => oaiSettings.preset_settings_openai,
            normalizePresetPromptGroupState: () => {},
            applyPresetPromptGroupExtensionPayloadToMemory: applyGroupToMemory,
            savePresetPromptGroupSettings: () => {
                pending.markPresetPromptGroupSettingsSavePending({
                    presetName: 'A',
                    groupState: structuredClone(groupState),
                    syncKey: JSON.stringify(groupState),
                });
            },
        },
        './saveToggle.js': {},
        './state.js': { extensionState: {}, settings: {}, LOG_PREFIX: '[test]' },
        './util.js': { areStringArraysEqual: (a, b) => a.length === b.length && a.every((value, index) => value === b[index]) },
        './vueList.js': { getPresetVuePromptListManagerState: () => manager },
        './vueModel.js': {
            getPresetVuePromptFlatIds: model => flatIds(model ?? manager.state),
            sanitizePresetVuePromptListModel: () => false,
        },
    });
    return { pending, manager, groupState, oaiSettings, openaiSettings, saved };
}

test('manual preset save commits a newly grouped Vue entry into the saved preset and cache', async () => {
    const h = await presetHarness();

    assert.equal(h.pending.syncPresetVuePromptGroupsForPresetSave(), true);
    assert.equal(h.groupState.prompts.new.groupId, 'group-1');
    await h.pending.saveOpenAiPresetAfterPendingRuntimeCommit();

    assert.equal(h.saved.length, 1);
    const persisted = h.saved[0].snapshot.extensions.baibaiToolkit.presetPromptGroups;
    assert.equal(persisted.prompts.new.groupId, 'group-1');
    assert.equal(h.openaiSettings[0].extensions.baibaiToolkit.presetPromptGroups.prompts.new.groupId, 'group-1');
    const reloaded = JSON.parse(JSON.stringify(persisted));
    assert.equal(reloaded.prompts.new.groupId, 'group-1');
});

test('manual group commit refuses a stale Vue model that does not contain the new host entry', async () => {
    const h = await presetHarness();
    h.manager.state.items[1].children.pop();

    assert.equal(h.pending.syncPresetVuePromptGroupsForPresetSave(), false);
    assert.equal(h.groupState.prompts.new, undefined);
    assert.equal(h.saved.length, 0);
});
