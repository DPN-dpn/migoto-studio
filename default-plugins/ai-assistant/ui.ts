/**
 * ui.ts
 * AI 어시스턴트 메인 패널 뷰 오케스트레이터
 * - 실시간 SSE 스트리밍, 멀티턴 대화 기억 및 영구 저장, 퀵 모델 전환, 인라인 Diff 리뷰 연동
 */

import type { PluginContext } from '../../src/plugins/types.ts';
import { buildPromptContext, AI_TEMPLATES, type ContextMode } from './context-builder.ts';
import { callAiChatApi, getProviderDisplayName, type ChatMessage } from './api.ts';
import { createSettingsPane } from './settings-view.ts';
import { createStatusCard } from './status-card.ts';
import {
  executeDiffReview,
  executeSmartApply,
  renderAssistantContent,
  renderErrorActions,
} from './message-renderer.ts';

interface StoredTurn {
  id: string;
  prompt: string;
  sentPayload?: string;
  contextDetail?: string;
  reply: string;
  reasoning?: string;
  providerName: string;
  model: string;
  elapsedSec: string;
  timestamp: number;
}

const STORAGE_CHAT_HISTORY = 'chat_history';
const MAX_STORED_TURNS = 20;
const MAX_STORED_PAYLOAD_CHARS = 12000;
const MAX_HISTORY_TURNS_TO_SEND = 6;
const MAX_HISTORY_CHARS_PER_MSG = 4000;
const IDLE_TIMEOUT_MS = 90000;

function ensureAiExtraStyles() {
  if (typeof document === 'undefined') return;
  const styleId = 'migoto-ai-assistant-v13-styles';
  let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = styleId;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `
    .ai-turn-group,
    .ai-turn-header,
    .ai-assistant-bubble {
      min-width: 0;
      max-width: 100%;
      box-sizing: border-box;
    }
    .ai-turn-header {
      overflow: hidden;
    }
    .ai-subtab-action-btn {
      flex: 0 0 auto;
      padding: 4px 8px;
      font-size: 11px;
      color: var(--fg-dim);
      background: transparent;
      border: 1px solid var(--border);
      border-radius: 5px;
      cursor: pointer;
      white-space: nowrap;
    }
    .ai-subtab-action-btn:hover {
      color: var(--fg);
      border-color: var(--accent);
      background: rgba(139, 124, 246, 0.12);
    }
    .ai-turn-header-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .ai-turn-payload-btn.active {
      color: var(--fg);
      background: rgba(139, 124, 246, 0.16);
    }
    .ai-turn-payload-wrap {
      margin-top: 6px;
      width: 100%;
      min-width: 0;
      max-width: 100%;
      box-sizing: border-box;
      border: 1px solid var(--border);
      border-radius: 5px;
      background: rgba(0, 0, 0, 0.28);
      overflow: hidden;
    }
    .ai-turn-payload-meta {
      padding: 4px 8px;
      font-size: 10px;
      line-height: 1.35;
      color: var(--fg-dim);
      border-bottom: 1px solid var(--border);
      background: rgba(255, 255, 255, 0.03);
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .ai-turn-payload-box {
      margin: 0;
      padding: 6px 8px;
      width: 100%;
      min-width: 0;
      max-width: 100%;
      box-sizing: border-box;
      font-family: 'Cascadia Code', Consolas, monospace;
      font-size: 10.5px;
      line-height: 1.45;
      color: var(--fg-dim);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      word-break: break-word;
      max-height: 220px;
      overflow-y: auto;
      overflow-x: hidden;
    }
    .ai-diff-btn {
      background: rgba(46, 160, 67, 0.22) !important;
      color: #86efac !important;
      border: 1px solid rgba(46, 160, 67, 0.45) !important;
      font-weight: 600;
    }
    .ai-diff-btn:hover {
      background: rgba(46, 160, 67, 0.4) !important;
      color: #ffffff !important;
    }
    .ai-thinking-box {
      margin-bottom: 8px;
      width: 100%;
      min-width: 0;
      max-width: 100%;
      box-sizing: border-box;
      border: 1px solid var(--border);
      border-radius: 6px;
      background: rgba(139, 124, 246, 0.05);
      overflow: hidden;
    }
    .ai-thinking-summary {
      padding: 5px 8px;
      font-size: 11px;
      font-weight: 500;
      color: var(--fg-dim);
      cursor: pointer;
      user-select: none;
    }
    .ai-thinking-body {
      margin: 0;
      padding: 6px 8px 8px;
      width: 100%;
      min-width: 0;
      max-width: 100%;
      box-sizing: border-box;
      border-top: 1px solid var(--border);
      font-family: 'Cascadia Code', Consolas, monospace;
      font-size: 10.5px;
      line-height: 1.45;
      color: var(--fg-dim);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      word-break: break-word;
      max-height: 220px;
      overflow-y: auto;
      overflow-x: hidden;
    }
    .ai-streaming-cursor {
      display: inline-block;
      width: 6px;
      height: 13px;
      margin-left: 2px;
      vertical-align: text-bottom;
      background: var(--accent);
      border-radius: 1px;
      animation: ai-cursor-blink 0.9s steps(2, start) infinite;
    }
    @keyframes ai-cursor-blink {
      to { opacity: 0; }
    }
    .ai-model-quick-select {
      height: 24px;
      padding: 2px 6px;
      font-size: 11px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 4px;
      color: var(--fg);
      cursor: pointer;
      outline: none;
      max-width: 120px;
      min-width: 60px;
      text-overflow: ellipsis;
    }
    .ai-models-fetch-row {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-top: 4px;
      flex-wrap: wrap;
    }
    .ai-fetched-model-select {
      flex: 1 1 120px;
      min-width: 0;
      height: 24px;
      padding: 2px 6px;
      font-size: 11px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 4px;
      color: var(--fg);
      outline: none;
    }
  `;
}

export function buildAiAssistantView(context: PluginContext, container: HTMLElement): () => void {
  ensureAiExtraStyles();
  container.className = 'sidebar-panel dynamic-plugin-panel plugin-subview ai-assistant-panel';
  container.replaceChildren();

  let storedTurns: StoredTurn[] = (() => {
    const saved = context.storage.get<StoredTurn[]>(STORAGE_CHAT_HISTORY, []);
    return Array.isArray(saved) ? saved : [];
  })();

  const saveTurns = () => {
    if (storedTurns.length > MAX_STORED_TURNS) {
      storedTurns = storedTurns.slice(-MAX_STORED_TURNS);
    }
    context.storage.set(STORAGE_CHAT_HISTORY, storedTurns);
  };

  // 1. 상단 서브탭 바 (에이전트 / 설정 + 새 대화 버튼)
  const subtabBar = document.createElement('div');
  subtabBar.className = 'ai-subtab-bar';

  const btnTabAgent = document.createElement('button');
  btnTabAgent.className = 'ai-subtab-btn active';
  btnTabAgent.textContent = '에이전트';

  const btnTabSettings = document.createElement('button');
  btnTabSettings.className = 'ai-subtab-btn';
  btnTabSettings.textContent = '설정';

  const btnNewChat = document.createElement('button');
  btnNewChat.type = 'button';
  btnNewChat.className = 'ai-subtab-action-btn';
  btnNewChat.textContent = '새 대화';
  btnNewChat.title = '현재 대화 히스토리를 비우고 새 세션을 시작합니다';

  subtabBar.append(btnTabAgent, btnTabSettings, btnNewChat);

  // 2. 에이전트 화면 패널
  const agentPane = document.createElement('div');
  agentPane.className = 'ai-pane ai-agent-view';

  // 3. 설정 화면 패널
  const settings = createSettingsPane(context, {
    onConfigChange: () => syncQuickModelSelect(),
  });

  btnTabAgent.onclick = () => {
    btnTabAgent.classList.add('active');
    btnTabSettings.classList.remove('active');
    agentPane.hidden = false;
    settings.pane.hidden = true;
    syncQuickModelSelect();
  };

  btnTabSettings.onclick = () => {
    btnTabSettings.classList.add('active');
    btnTabAgent.classList.remove('active');
    settings.pane.hidden = false;
    agentPane.hidden = true;
  };

  // --- [에이전트 패널 구성] ---
  const chatHistory = document.createElement('div');
  chatHistory.className = 'ai-chat-history';

  const emptyState = document.createElement('div');
  emptyState.className = 'ai-empty-state';
  emptyState.innerHTML = `
    <div class="ai-empty-title">3DMigoto / XXMI 모딩 에이전트</div>
    <div class="ai-empty-desc">실시간 스트리밍, 멀티턴 대화, 인라인 Diff 리뷰를 지원합니다.<br>질문하거나 하단 [템플릿 ▾]에서 작업을 선택해 보세요.</div>
  `;

  function createUserTurnHeader(
    trimmedPrompt: string,
    sentPayload?: string,
    contextDetail?: string,
  ): HTMLElement {
    const userBubble = document.createElement('div');
    userBubble.className = 'ai-turn-header';

    const userHeaderTop = document.createElement('div');
    userHeaderTop.className = 'ai-turn-header-top';

    const badge = document.createElement('span');
    badge.className = 'ai-turn-badge';
    badge.textContent = '질문';
    userHeaderTop.append(badge);

    const headerActions = document.createElement('div');
    headerActions.className = 'ai-turn-header-actions';

    let payloadBox: HTMLElement | null = null;
    if (sentPayload) {
      const payloadBtn = document.createElement('button');
      payloadBtn.type = 'button';
      payloadBtn.className = 'ai-turn-toggle-btn ai-turn-payload-btn';
      payloadBtn.textContent = '전송 내용 ▾';
      payloadBtn.title = '플러그인이 가공하여 AI에 실제로 전송한 요청 전문을 확인합니다';

      payloadBox = document.createElement('div');
      payloadBox.className = 'ai-turn-payload-wrap';
      payloadBox.hidden = true;

      if (contextDetail) {
        const meta = document.createElement('div');
        meta.className = 'ai-turn-payload-meta';
        meta.textContent = contextDetail;
        payloadBox.append(meta);
      }

      const pre = document.createElement('pre');
      pre.className = 'ai-turn-payload-box';
      pre.textContent = sentPayload;
      payloadBox.append(pre);

      let isPayloadOpen = false;
      payloadBtn.onclick = (e) => {
        e.stopPropagation();
        isPayloadOpen = !isPayloadOpen;
        payloadBox!.hidden = !isPayloadOpen;
        payloadBtn.textContent = isPayloadOpen ? '전송 내용 ▴' : '전송 내용 ▾';
        payloadBtn.classList.toggle('active', isPayloadOpen);
      };

      headerActions.append(payloadBtn);
    }

    const isLong = trimmedPrompt.length > 80 || trimmedPrompt.includes('\n');
    let toggleBtn: HTMLButtonElement | null = null;

    if (isLong) {
      toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'ai-turn-toggle-btn';
      toggleBtn.textContent = '더보기';
      headerActions.append(toggleBtn);
    }

    if (headerActions.childElementCount > 0) {
      userHeaderTop.append(headerActions);
    }

    const promptTextEl = document.createElement('div');
    promptTextEl.className = `ai-turn-prompt-text${isLong ? ' truncated' : ''}`;
    promptTextEl.textContent = trimmedPrompt;

    if (toggleBtn) {
      let expanded = false;
      const toggleHandler = (e: MouseEvent) => {
        e.stopPropagation();
        expanded = !expanded;
        if (expanded) {
          promptTextEl.classList.remove('truncated');
          toggleBtn!.textContent = '접기';
        } else {
          promptTextEl.classList.add('truncated');
          toggleBtn!.textContent = '더보기';
        }
      };
      toggleBtn.onclick = toggleHandler;
      userBubble.onclick = (e) => {
        const target = e.target as HTMLElement;
        if (target.tagName !== 'BUTTON' && !target.closest('.ai-turn-payload-wrap')) {
          toggleHandler(e);
        }
      };
    }

    userBubble.append(userHeaderTop, promptTextEl);
    if (payloadBox) {
      userBubble.append(payloadBox);
    }
    return userBubble;
  }

  function renderStoredTurns() {
    chatHistory.replaceChildren();
    if (storedTurns.length === 0) {
      chatHistory.append(emptyState);
      return;
    }

    for (const turn of storedTurns) {
      const turnGroup = document.createElement('div');
      turnGroup.className = 'ai-turn-group';

      const userBubble = createUserTurnHeader(turn.prompt, turn.sentPayload, turn.contextDetail);
      const assistantBubble = document.createElement('div');
      assistantBubble.className = 'ai-assistant-bubble';

      const metaHeader = document.createElement('div');
      metaHeader.className = 'ai-completion-meta';
      metaHeader.innerHTML = `<span>답변 완료 (${turn.elapsedSec}s)</span><span>${turn.providerName} / ${turn.model}</span>`;
      assistantBubble.append(metaHeader);

      const replyBody = document.createElement('div');
      replyBody.className = 'ai-reply-body';
      renderAssistantContent(context, replyBody, turn.reply, {
        reasoning: turn.reasoning,
        onSmartApply: (code, isAuto) => executeSmartApply(context, code, isAuto),
        onDiffReview: (code) => executeDiffReview(context, code),
      });
      assistantBubble.append(replyBody);

      turnGroup.append(userBubble, assistantBubble);
      chatHistory.append(turnGroup);
    }
    chatHistory.scrollTop = chatHistory.scrollHeight;
  }

  const clearConversation = () => {
    abortActiveRequest('CLEAR');
    storedTurns = [];
    saveTurns();
    chatHistory.replaceChildren(emptyState);
    context.ui.showToast('대화 내역이 초기화되었습니다.', 'info');
  };

  btnNewChat.onclick = clearConversation;

  // 하단 고정 입력 영역 (Dock)
  const inputDock = document.createElement('div');
  inputDock.className = 'ai-input-dock';

  const dockTop = document.createElement('div');
  dockTop.className = 'ai-input-dock-top';

  const dockOptions = document.createElement('div');
  dockOptions.className = 'ai-dock-options';

  const contextSelectWrap = document.createElement('div');
  contextSelectWrap.className = 'ai-context-select-wrap';

  const contextSelect = document.createElement('select');
  contextSelect.className = 'ai-context-select';
  contextSelect.title = 'AI에게 전달할 에디터 컨텍스트 범위를 선택합니다.';

  const contextOptions: Array<{ value: ContextMode; label: string }> = [
    { value: 'smart', label: '스마트' },
    { value: 'selection', label: '선택 코드' },
    { value: 'full', label: '전체 파일' },
    { value: 'none', label: '코드 제외' },
  ];

  for (const co of contextOptions) {
    const opt = document.createElement('option');
    opt.value = co.value;
    opt.textContent = co.label;
    contextSelect.append(opt);
  }
  contextSelect.value = context.storage.get('context_mode', 'smart');
  contextSelect.onchange = () => context.storage.set('context_mode', contextSelect.value);

  contextSelectWrap.append(contextSelect);

  // 퀵 모델 선택 드롭다운 (설정 탭 이동 없이 즉시 모델 전환)
  const quickModelSelect = document.createElement('select');
  quickModelSelect.className = 'ai-model-quick-select';
  quickModelSelect.title = '사용할 AI 모델을 빠르게 전환합니다.';

  function syncQuickModelSelect() {
    const models = settings.getKnownModels();
    const current = (context.storage.get('model', 'gemini-4-hydrogen') as string).trim();
    quickModelSelect.replaceChildren();
    for (const m of models) {
      const opt = document.createElement('option');
      opt.value = m;
      opt.textContent = m;
      if (m === current) opt.selected = true;
      quickModelSelect.append(opt);
    }
  }
  syncQuickModelSelect();

  quickModelSelect.onchange = () => {
    const nextModel = quickModelSelect.value;
    if (nextModel) {
      settings.setModel(nextModel);
      context.ui.showToast(`모델이 ${nextModel}(으)로 전환되었습니다.`, 'info');
    }
  };

  let isAutoReview = context.storage.get('auto_apply', false);

  const autoApplyToggle = document.createElement('button');
  autoApplyToggle.type = 'button';
  autoApplyToggle.className = 'ai-auto-apply-toggle' + (isAutoReview ? ' active' : '');
  autoApplyToggle.title =
    '답변 완료 시 코드 블록을 에디터 인라인 Diff 리뷰로 자동 표시합니다 (수락해도 메모리만 변경, 저장은 Ctrl+S).';
  autoApplyToggle.textContent = '자동 리뷰';

  autoApplyToggle.onclick = () => {
    isAutoReview = !isAutoReview;
    context.storage.set('auto_apply', isAutoReview);
    autoApplyToggle.classList.toggle('active', isAutoReview);
    context.ui.showToast(
      `자동 Diff 리뷰가 ${isAutoReview ? '활성화' : '비활성화'}되었습니다.`,
      isAutoReview ? 'info' : 'warn',
    );
  };

  dockOptions.append(contextSelectWrap, quickModelSelect, autoApplyToggle);

  const templateWrap = document.createElement('div');
  templateWrap.className = 'ai-template-btn-wrap';

  const templateBtn = document.createElement('button');
  templateBtn.className = 'small-btn';
  templateBtn.textContent = '템플릿 ▾';

  const templateMenu = document.createElement('ul');
  templateMenu.className = 'ai-template-menu';
  templateMenu.hidden = true;

  AI_TEMPLATES.forEach((item) => {
    if (item.label === '---') {
      const div = document.createElement('li');
      div.className = 'ai-template-menu-divider';
      templateMenu.append(div);
      return;
    }

    const li = document.createElement('li');
    li.className = 'ai-template-menu-item';
    li.textContent = item.label;
    li.onclick = (e) => {
      e.stopPropagation();
      templateMenu.hidden = true;
      if (item.isAction) {
        clearConversation();
        return;
      }
      if (item.text) {
        dockTextarea.value = item.text;
        adjustTextareaHeight();
        dockTextarea.focus();
      }
    };
    templateMenu.append(li);
  });

  templateBtn.onclick = (e) => {
    e.stopPropagation();
    templateMenu.hidden = !templateMenu.hidden;
  };

  templateWrap.append(templateBtn, templateMenu);
  dockTop.append(dockOptions, templateWrap);

  const dockMain = document.createElement('div');
  dockMain.className = 'ai-input-dock-main';

  const dockTextarea = document.createElement('textarea');
  dockTextarea.className = 'ai-dock-textarea';
  dockTextarea.placeholder = 'AI에게 질문이나 코드 작성을 요청하세요... (Enter로 전송, Shift+Enter 줄바꿈)';
  dockTextarea.rows = 1;

  const dockResizer = document.createElement('div');
  dockResizer.className = 'ai-dock-resizer';
  dockResizer.title = '드래그하여 입력창 높이 조절 (더블 클릭: 기본 크기 복원)';

  let savedDockHeight = context.storage.get('dock_textarea_height', 0);
  let isManuallyResized = savedDockHeight >= 38;

  if (isManuallyResized) {
    dockTextarea.style.height = `${savedDockHeight}px`;
    dockTextarea.style.overflowY = 'auto';
  }

  const adjustTextareaHeight = () => {
    if (isManuallyResized) {
      dockTextarea.style.overflowY =
        dockTextarea.scrollHeight > dockTextarea.clientHeight ? 'auto' : 'hidden';
      return;
    }
    dockTextarea.style.height = 'auto';
    const scrollH = dockTextarea.scrollHeight;
    const maxH = 120;
    if (scrollH > maxH) {
      dockTextarea.style.height = `${maxH}px`;
      dockTextarea.style.overflowY = 'auto';
    } else {
      dockTextarea.style.height = `${Math.max(scrollH, 38)}px`;
      dockTextarea.style.overflowY = 'hidden';
    }
  };

  dockTextarea.oninput = adjustTextareaHeight;

  let isDraggingResizer = false;
  let dragStartY = 0;
  let dragStartHeight = 38;

  const onResizerMouseMove = (e: MouseEvent) => {
    if (!isDraggingResizer) return;
    const deltaY = dragStartY - e.clientY;
    const paneHeight = agentPane.clientHeight;
    const maxAllowed = Math.max(120, paneHeight - 120);
    const newH = Math.max(38, Math.min(maxAllowed, dragStartHeight + deltaY));

    dockTextarea.style.height = `${newH}px`;
    dockTextarea.style.overflowY = dockTextarea.scrollHeight > newH ? 'auto' : 'hidden';
    isManuallyResized = true;
    savedDockHeight = newH;
  };

  const onResizerMouseUp = () => {
    if (!isDraggingResizer) return;
    isDraggingResizer = false;
    dockResizer.classList.remove('dragging');
    document.body.classList.remove('ai-dock-resizing');
    window.removeEventListener('mousemove', onResizerMouseMove);
    window.removeEventListener('mouseup', onResizerMouseUp);

    if (savedDockHeight >= 38) {
      context.storage.set('dock_textarea_height', savedDockHeight);
    }
  };

  dockResizer.onmousedown = (e: MouseEvent) => {
    e.preventDefault();
    isDraggingResizer = true;
    dragStartY = e.clientY;
    dragStartHeight = dockTextarea.clientHeight || 38;
    dockResizer.classList.add('dragging');
    document.body.classList.add('ai-dock-resizing');

    window.addEventListener('mousemove', onResizerMouseMove);
    window.addEventListener('mouseup', onResizerMouseUp);
  };

  dockResizer.ondblclick = () => {
    isManuallyResized = false;
    savedDockHeight = 0;
    context.storage.set('dock_textarea_height', 0);
    dockTextarea.style.height = '38px';
    dockTextarea.style.overflowY = 'hidden';
    context.ui.showToast('입력창 높이가 기본 크기로 초기화되었습니다.', 'info');
  };

  const sendBtn = document.createElement('button');
  sendBtn.className = 'primary ai-dock-send-btn';
  sendBtn.textContent = '전송';

  dockTextarea.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(dockTextarea.value);
    }
  };

  sendBtn.onclick = () => sendMessage(dockTextarea.value);

  dockMain.append(dockTextarea, sendBtn);
  inputDock.append(dockTop, dockMain);

  agentPane.append(chatHistory, dockResizer, inputDock);
  container.append(subtabBar, agentPane, settings.pane);

  // 저장된 대화 내역 초기 복원
  renderStoredTurns();

  const onDocClick = (e: MouseEvent) => {
    if (!templateMenu.hidden && !templateWrap.contains(e.target as Node)) {
      templateMenu.hidden = true;
    }
  };
  document.addEventListener('click', onDocClick);

  let activeAbortController: AbortController | null = null;

  function abortActiveRequest(reason = 'USER') {
    if (activeAbortController) {
      activeAbortController.abort(reason);
      activeAbortController = null;
    }
  }

  function buildHistoryMessages(): ChatMessage[] {
    const recent = storedTurns.slice(-MAX_HISTORY_TURNS_TO_SEND);
    const msgs: ChatMessage[] = [];
    for (const t of recent) {
      const uText =
        t.prompt.length > MAX_HISTORY_CHARS_PER_MSG
          ? t.prompt.slice(0, MAX_HISTORY_CHARS_PER_MSG) + '\n...(생략)'
          : t.prompt;
      const aText =
        t.reply.length > MAX_HISTORY_CHARS_PER_MSG
          ? t.reply.slice(0, MAX_HISTORY_CHARS_PER_MSG) + '\n...(생략)'
          : t.reply;
      msgs.push({ role: 'user', content: uText });
      msgs.push({ role: 'assistant', content: aText });
    }
    return msgs;
  }

  async function sendMessage(userPrompt: string) {
    const trimmedPrompt = userPrompt.trim();
    if (!trimmedPrompt) return;

    if (activeAbortController) {
      abortActiveRequest('NEW_REQUEST');
    }

    const abortController = new AbortController();
    activeAbortController = abortController;

    if (emptyState.parentElement) {
      emptyState.remove();
    }

    dockTextarea.value = '';
    if (!isManuallyResized) {
      dockTextarea.style.height = '38px';
      dockTextarea.style.overflowY = 'hidden';
    } else {
      dockTextarea.style.overflowY = 'hidden';
    }

    const contextMode = (contextSelect.value || 'smart') as ContextMode;
    const ctxResult = buildPromptContext(context, trimmedPrompt, contextMode);
    const promptWithContext = ctxResult.promptText;
    const historyMessages = buildHistoryMessages();
    const historyInfo = historyMessages.length > 0 ? ` + 이전 대화 ${historyMessages.length / 2}턴` : '';
    const contextDetailText = `${ctxResult.detail}${historyInfo}`;

    const turnGroup = document.createElement('div');
    turnGroup.className = 'ai-turn-group';

    const userBubble = createUserTurnHeader(trimmedPrompt, promptWithContext, contextDetailText);
    turnGroup.append(userBubble);

    const assistantBubble = document.createElement('div');
    assistantBubble.className = 'ai-assistant-bubble';

    const status = createStatusCard({
      onAbort: () => abortActiveRequest('USER'),
    });
    assistantBubble.append(status.element);

    const streamingBody = document.createElement('div');
    streamingBody.className = 'ai-reply-body';
    streamingBody.hidden = true;
    assistantBubble.append(streamingBody);

    turnGroup.append(assistantBubble);
    chatHistory.append(turnGroup);
    chatHistory.scrollTop = chatHistory.scrollHeight;

    // 유휴(무응답) 타임아웃: 토큰 수신 시마다 갱신
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        if (activeAbortController === abortController) {
          abortController.abort('TIMEOUT');
        }
      }, IDLE_TIMEOUT_MS);
    };
    resetIdleTimer();

    const apiUrl = (
      (context.storage.get('api_url') as string) ||
      'https://generativelanguage.googleapis.com/v1beta/openai'
    )
      .trim()
      .replace(/\/+$/, '');
    const apiKey = ((context.storage.get('api_key') as string) || '').trim();
    const model = ((context.storage.get('model') as string) || 'gemini-4-hydrogen').trim();
    const providerName = getProviderDisplayName(apiUrl);

    status.setProviderInfo(`${providerName} • ${model}`);

    status.updateStep(0, 'completed', '컨텍스트 준비 완료', contextDetailText);
    status.updateStep(1, 'completed', 'AI API 연결 준비 완료', `${providerName} (${model})`);

    sendBtn.textContent = '중단';
    sendBtn.classList.remove('primary');
    sendBtn.classList.add('danger');
    sendBtn.onclick = () => abortActiveRequest('USER');

    status.setStatusTitle('스트리밍 응답 대기 중...');
    status.updateStep(2, 'active', '서버 응답 대기 중...', 'AI 서버에 스트리밍 요청을 전송했습니다.');

    let hasStartedStreaming = false;
    let lastStreamRenderAt = 0;
    let pendingStreamTimer: ReturnType<typeof setTimeout> | null = null;
    let latestContent = '';
    let latestReasoning = '';

    const flushStreamingRender = () => {
      pendingStreamTimer = null;
      lastStreamRenderAt = Date.now();
      renderAssistantContent(context, streamingBody, latestContent, {
        reasoning: latestReasoning,
        isStreaming: true,
      });
      chatHistory.scrollTop = chatHistory.scrollHeight;
    };

    try {
      const response = await callAiChatApi({
        context,
        apiUrl,
        apiKey,
        model,
        userPromptWithContext: promptWithContext,
        history: historyMessages,
        signal: abortController.signal,
        onDelta: (accContent, accReasoning) => {
          resetIdleTimer();
          latestContent = accContent;
          latestReasoning = accReasoning;

          if (!hasStartedStreaming) {
            hasStartedStreaming = true;
            status.setStatusTitle('실시간 응답 수신 중...');
            status.updateStep(2, 'active', '실시간 스트리밍 중...', '답변을 실시간으로 렌더링하고 있습니다.');
            streamingBody.hidden = false;
          }

          const now = Date.now();
          if (now - lastStreamRenderAt >= 60) {
            if (pendingStreamTimer) {
              clearTimeout(pendingStreamTimer);
              pendingStreamTimer = null;
            }
            flushStreamingRender();
          } else if (!pendingStreamTimer) {
            pendingStreamTimer = setTimeout(flushStreamingRender, 60);
          }
        },
        onRetryStep: (attempt, maxRetries, waitSec, reason) => {
          resetIdleTimer();
          status.updateStep(
            2,
            'retry',
            reason,
            `트래픽 급증으로 인해 ${waitSec}초 후 자동으로 재시도합니다... (시도: ${attempt}/${maxRetries}회)`,
          );
        },
        onRetryWaitDone: (attempt, maxRetries) => {
          resetIdleTimer();
          status.updateStep(2, 'active', '서버 재요청 전송 중...', `재시도 (${attempt}/${maxRetries}) 응답 대기 중`);
        },
      });

      if (pendingStreamTimer) {
        clearTimeout(pendingStreamTimer);
        pendingStreamTimer = null;
      }
      if (idleTimer) clearTimeout(idleTimer);
      const totalSec = status.stopTimer();

      status.remove();
      streamingBody.hidden = false;

      const metaHeader = document.createElement('div');
      metaHeader.className = 'ai-completion-meta';
      metaHeader.innerHTML = `<span>답변 완료 (${totalSec}s)</span><span>${providerName} / ${model}</span>`;
      assistantBubble.insertBefore(metaHeader, streamingBody);

      renderAssistantContent(context, streamingBody, response.content, {
        reasoning: response.reasoning,
        isStreaming: false,
        onSmartApply: (code, isAuto) => executeSmartApply(context, code, isAuto),
        onDiffReview: (code) => executeDiffReview(context, code),
      });

      // 멀티턴 대화 히스토리 저장
      const storedPayload =
        promptWithContext.length > MAX_STORED_PAYLOAD_CHARS
          ? promptWithContext.slice(0, MAX_STORED_PAYLOAD_CHARS) + '\n...(저장 용량 제한으로 일부 생략됨)'
          : promptWithContext;

      storedTurns.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        prompt: trimmedPrompt,
        sentPayload: storedPayload,
        contextDetail: contextDetailText,
        reply: response.content,
        reasoning: response.reasoning || undefined,
        providerName,
        model,
        elapsedSec: totalSec,
        timestamp: Date.now(),
      });
      saveTurns();

      // 자동 Diff 리뷰 옵션이 활성화된 경우, 메모리상 인라인 Diff 리뷰로 제안 (파일 자동 저장 안 함)
      if (isAutoReview) {
        const codeBlocks: string[] = [];
        const regex = /```(?:[a-zA-Z0-9_-]+)?([\s\S]*?)```/g;
        let m: RegExpExecArray | null;
        while ((m = regex.exec(response.content)) !== null) {
          if (m[1].trim()) codeBlocks.push(m[1].trim());
        }
        if (codeBlocks.length > 0) {
          const combinedCode = codeBlocks.join('\n\n');
          executeDiffReview(context, combinedCode).catch(() => {});
        }
      }
    } catch (err: any) {
      if (pendingStreamTimer) {
        clearTimeout(pendingStreamTimer);
        pendingStreamTimer = null;
      }
      if (idleTimer) clearTimeout(idleTimer);
      status.stopTimer();
      status.hideSpinnerAndAbort();

      if (abortController.signal.aborted) {
        const reason = abortController.signal.reason;
        if (reason === 'TIMEOUT') {
          status.setStatusTitle('서버 응답 시간 초과', '#f87171');
          status.updateStep(2, 'error', '응답 대기 시간 초과', 'AI 서버가 장시간 응답하지 않았습니다.');
          renderErrorActions({
            targetContainer: assistantBubble,
            prompt: trimmedPrompt,
            apiUrl,
            currentModel: model,
            reason: 'TIMEOUT',
            onSwitchModel: (newModel) => {
              settings.setModel(newModel);
              context.ui.showToast(`모델이 ${newModel}(으)로 변경되었습니다.`, 'info');
              sendMessage(trimmedPrompt);
            },
            onRetry: () => sendMessage(trimmedPrompt),
          });
        } else {
          status.setStatusTitle('요청이 중단되었습니다', 'var(--fg-dim)');
          status.updateStep(2, 'error', '사용자에 의해 생성이 중단됨', '취소 버튼을 클릭하여 요청을 취소했습니다.');
          if (hasStartedStreaming && latestContent) {
            renderAssistantContent(context, streamingBody, latestContent, {
              reasoning: latestReasoning,
              isStreaming: false,
            });
          }
        }
      } else {
        const errMsg = err.message || String(err);
        status.setStatusTitle('오류 발생', '#ef4444');

        const is503 = errMsg.includes('503');
        const is404 = errMsg.includes('404');

        if (is503) {
          status.updateStep(2, 'error', 'AI 서버 일시적 과부하 (503)', '트래픽 집중으로 인해 현재 모델이 일시 지연되었습니다.');
        } else if (is404) {
          status.updateStep(2, 'error', '모델 또는 엔드포인트를 찾을 수 없음 (404)', errMsg);
        } else {
          status.updateStep(2, 'error', '요청 처리 실패', errMsg);
        }

        renderErrorActions({
          targetContainer: assistantBubble,
          prompt: trimmedPrompt,
          apiUrl,
          currentModel: model,
          reason: is503 ? '503' : is404 ? '404' : 'GENERAL',
          onSwitchModel: (newModel) => {
            settings.setModel(newModel);
            context.ui.showToast(`모델이 ${newModel}(으)로 변경되었습니다.`, 'info');
            sendMessage(trimmedPrompt);
          },
          onRetry: () => sendMessage(trimmedPrompt),
        });
      }
    } finally {
      if (activeAbortController === abortController) {
        activeAbortController = null;
      }
      sendBtn.textContent = '전송';
      sendBtn.classList.remove('danger');
      sendBtn.classList.add('primary');
      sendBtn.onclick = () => sendMessage(dockTextarea.value);
      chatHistory.scrollTop = chatHistory.scrollHeight;
    }
  }

  return () => {
    if (activeAbortController) {
      activeAbortController.abort('UNMOUNT');
    }
    window.removeEventListener('mousemove', onResizerMouseMove);
    window.removeEventListener('mouseup', onResizerMouseUp);
    document.removeEventListener('click', onDocClick);
  };
}
