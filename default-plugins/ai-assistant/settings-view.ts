/**
 * settings-view.ts
 * AI 어시스턴트 프로바이더, API 연결 및 동적 모델 조회 설정 뷰
 */

import type { PluginContext } from '../../src/plugins/types.ts';
import {
  AVAILABLE_MODELS,
  PROVIDER_PRESETS,
  detectProviderPreset,
  fetchAvailableModels,
} from './api.ts';

export interface SettingsPaneOptions {
  onConfigChange?: () => void;
}

export interface SettingsPaneResult {
  pane: HTMLElement;
  renderChips: () => void;
  setModel: (modelName: string) => void;
  getKnownModels: () => string[];
}

export function createSettingsPane(
  context: PluginContext,
  options?: SettingsPaneOptions,
): SettingsPaneResult {
  const settingsPane = document.createElement('div');
  settingsPane.className = 'ai-pane ai-settings-view';
  settingsPane.hidden = true;

  const notifyChange = () => {
    options?.onConfigChange?.();
  };

  let fetchedModels: string[] = (() => {
    const saved = context.storage.get<string[]>('fetched_models', []);
    return Array.isArray(saved) ? saved : [];
  })();

  const urlInput = context.ui.createInput({
    label: 'API URL:',
    placeholder: 'https://generativelanguage.googleapis.com/v1beta/openai',
    value: context.storage.get('api_url', 'https://generativelanguage.googleapis.com/v1beta/openai'),
    onInput: (v) => {
      context.storage.set('api_url', v.trim());
      renderChips();
      updateGuide();
      notifyChange();
    },
  });

  const keyRow = document.createElement('div');
  keyRow.className = 'form-row';

  const keyLabel = document.createElement('label');
  keyLabel.textContent = 'API Key:';

  const keyWrap = document.createElement('div');
  keyWrap.className = 'ai-key-input-wrap';

  const keyInput = document.createElement('input');
  keyInput.type = 'password';
  keyInput.className = 'plugin-input ai-key-input';
  keyInput.placeholder = 'API 키 입력 (Ollama / LM Studio는 비워둠)';
  keyInput.value = context.storage.get('api_key', '');
  keyInput.oninput = () => {
    context.storage.set('api_key', keyInput.value.trim());
    notifyChange();
  };

  const eyeBtn = document.createElement('button');
  eyeBtn.type = 'button';
  eyeBtn.className = 'ai-eye-btn';
  eyeBtn.title = 'API 키 보기/숨기기';
  eyeBtn.setAttribute('aria-label', 'API 키 보기/숨기기');

  const eyeSvg = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
  const eyeOffSvg = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`;

  eyeBtn.innerHTML = eyeSvg;
  let isKeyVisible = false;
  eyeBtn.onclick = () => {
    isKeyVisible = !isKeyVisible;
    keyInput.type = isKeyVisible ? 'text' : 'password';
    eyeBtn.innerHTML = isKeyVisible ? eyeOffSvg : eyeSvg;
  };

  keyWrap.append(keyInput, eyeBtn);
  keyRow.append(keyLabel, keyWrap);

  let initialModel = (context.storage.get('model', 'gemini-4-hydrogen') as string).trim();
  if (!initialModel) {
    initialModel = 'gemini-4-hydrogen';
    context.storage.set('model', initialModel);
  }

  const modelInput = context.ui.createInput({
    label: '모델명:',
    placeholder: 'gemini-4-hydrogen, gpt-6.2-sol 등',
    value: initialModel,
    onInput: (v) => {
      context.storage.set('model', v.trim());
      renderChips();
      notifyChange();
    },
  });

  // 동적 모델 목록 조회 바 (/models)
  const fetchRow = document.createElement('div');
  fetchRow.className = 'ai-models-fetch-row';

  const fetchBtn = context.ui.createButton({
    text: '모델 목록 불러오기',
    variant: 'small',
    onClick: async () => {
      const apiUrl = ((context.storage.get('api_url') as string) || '').trim();
      const apiKey = ((context.storage.get('api_key') as string) || '').trim();
      fetchBtn.disabled = true;
      fetchBtn.textContent = '조회 중...';
      try {
        const models = await fetchAvailableModels(context, apiUrl, apiKey);
        if (models.length === 0) {
          context.ui.showToast('조회된 모델이 없습니다. API URL과 키를 확인하세요.', 'warn');
        } else {
          fetchedModels = models;
          context.storage.set('fetched_models', models);
          renderFetchedDropdown();
          renderChips();
          notifyChange();
          context.ui.showToast(`${models.length}개 모델을 불러왔습니다.`, 'info');
        }
      } catch (err: any) {
        context.ui.showToast(err?.message || '모델 목록을 불러오지 못했습니다.', 'error');
      } finally {
        fetchBtn.disabled = false;
        fetchBtn.textContent = '모델 목록 불러오기';
      }
    },
  });

  const fetchedSelect = document.createElement('select');
  fetchedSelect.className = 'ai-fetched-model-select';
  fetchedSelect.hidden = fetchedModels.length === 0;
  fetchedSelect.onchange = () => {
    const val = fetchedSelect.value;
    if (val) {
      modelInput.setValue(val);
      context.storage.set('model', val);
      renderChips();
      notifyChange();
    }
  };

  const renderFetchedDropdown = () => {
    fetchedSelect.replaceChildren();
    if (fetchedModels.length === 0) {
      fetchedSelect.hidden = true;
      return;
    }
    fetchedSelect.hidden = false;
    const placeholderOpt = document.createElement('option');
    placeholderOpt.value = '';
    placeholderOpt.textContent = `조회된 모델 선택 (${fetchedModels.length}개)`;
    fetchedSelect.append(placeholderOpt);

    const current = (context.storage.get('model', '') as string).trim();
    for (const id of fetchedModels) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = id;
      if (id === current) opt.selected = true;
      fetchedSelect.append(opt);
    }
  };

  fetchRow.append(fetchBtn, fetchedSelect);

  const modelChipsWrap = document.createElement('div');
  modelChipsWrap.className = 'ai-model-chips';

  const getRecommendedModels = () => {
    const apiUrl = ((context.storage.get('api_url') as string) || '').trim();
    const preset = detectProviderPreset(apiUrl);
    return preset ? preset.models : AVAILABLE_MODELS;
  };

  const renderChips = () => {
    modelChipsWrap.replaceChildren();
    const current = (context.storage.get('model', 'gemini-4-hydrogen') as string).trim();
    const list = getRecommendedModels();
    for (const m of list) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `ai-model-chip${current === m.name ? ' active' : ''}`;
      chip.textContent = m.label;
      chip.title = m.name;
      chip.onclick = () => {
        modelInput.setValue(m.name);
        context.storage.set('model', m.name);
        renderChips();
        renderFetchedDropdown();
        notifyChange();
      };
      modelChipsWrap.append(chip);
    }
  };

  renderFetchedDropdown();
  renderChips();

  const presetRow = document.createElement('div');
  presetRow.className = 'ai-quick-actions';

  for (const preset of PROVIDER_PRESETS) {
    const btn = context.ui.createButton({
      text: preset.label,
      variant: 'small',
      onClick: () => {
        urlInput.setValue(preset.url);
        modelInput.setValue(preset.defaultModel);
        context.storage.set('api_url', preset.url);
        context.storage.set('model', preset.defaultModel);
        fetchedModels = [];
        context.storage.set('fetched_models', []);
        renderFetchedDropdown();
        renderChips();
        updateGuide();
        notifyChange();
        const keyHint = preset.requiresKey ? ' API Key를 입력하세요.' : ' (API Key 없이 사용 가능)';
        context.ui.showToast(`${preset.label} 설정이 적용되었습니다.${keyHint}`, 'info');
      },
    });
    presetRow.append(btn);
  }

  const presetCard = context.ui.createCard({
    title: '빠른 프로바이더 설정',
    content: [presetRow],
  });

  const configCard = context.ui.createCard({
    title: '연결 정보 및 모델',
    content: [urlInput.row, keyRow, modelInput.row, fetchRow, modelChipsWrap],
  });

  const guideDiv = document.createElement('div');
  guideDiv.style.cssText = 'font-size: 11px; color: var(--fg-dim); line-height: 1.55;';

  const updateGuide = () => {
    const apiUrl = ((context.storage.get('api_url') as string) || '').trim();
    const preset = detectProviderPreset(apiUrl);
    guideDiv.replaceChildren();
    if (preset) {
      const p1 = document.createElement('div');
      p1.textContent = `• ${preset.label}: ${preset.guide}`;
      guideDiv.append(p1);
    }
    const p2 = document.createElement('div');
    p2.textContent = '• [모델 목록 불러오기] 버튼으로 현재 엔드포인트(/models)에서 지원하는 최신 모델을 바로 조회할 수 있습니다.';
    const p3 = document.createElement('div');
    p3.textContent = '• Diff 리뷰 및 스마트 적용은 에디터 메모리만 수정하며, 파일 저장은 Ctrl+S로 직접 확정합니다.';
    guideDiv.append(p2, p3);
  };
  updateGuide();

  const guideCard = context.ui.createCard({
    title: '환경 및 모델 안내',
    content: [guideDiv],
  });

  settingsPane.append(presetCard, configCard, guideCard);

  const getKnownModels = (): string[] => {
    const result: string[] = [];
    const seen = new Set<string>();
    const add = (m: string) => {
      const clean = m.trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      result.push(clean);
    };
    const current = (context.storage.get('model', 'gemini-4-hydrogen') as string).trim();
    add(current);
    for (const m of getRecommendedModels()) add(m.name);
    for (const m of fetchedModels.slice(0, 30)) add(m);
    return result;
  };

  return {
    pane: settingsPane,
    renderChips,
    setModel: (modelName: string) => {
      modelInput.setValue(modelName);
      context.storage.set('model', modelName);
      renderChips();
      renderFetchedDropdown();
      notifyChange();
    },
    getKnownModels,
  };
}
