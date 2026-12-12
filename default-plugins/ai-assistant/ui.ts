/**
 * ui.ts
 * AI 어시스턴트 메인 패널 뷰 오케스트레이터
 * - 실시간 SSE 스트리밍, 멀티턴 대화 기억 및 영구 저장, 퀵 모델 전환, 인라인 Diff 리뷰 연동
 */

import type { PluginContext } from '../../src/plugins/types.ts';
import {
  buildAttachmentsContext,
  AI_TEMPLATES,
  type AttachedFileItem,
  type ContextMode,
  type SentFileSnapshot,
} from './context-builder.ts';
import {
  callAiChatApi,
  getProviderDisplayName,
  type AttachedImageItem,
  type ChatMessage,
} from './api.ts';
import type { AgentToolLog } from './tools.ts';
import { createSettingsPane } from './settings-view.ts';
import { createStatusCard } from './status-card.ts';
import {
  executeDiffReview,
  executeSmartApply,
  extractCodeBlocks,
  renderAssistantContent,
  renderErrorActions,
} from './message-renderer.ts';

interface StoredTurn {
  id: string;
  prompt: string;
  sentPayload?: string;
  contextDetail?: string;
  attachedFiles?: AttachedFileItem[];
  imageNames?: string[];
  toolLogs?: AgentToolLog[];
  reply: string;
  reasoning?: string;
  providerName: string;
  model: string;
  elapsedSec: string;
  timestamp: number;
}

const STORAGE_CHAT_HISTORY = 'chat_history';
const STORAGE_ATTACHED_FILES = 'attached_files';
const MAX_STORED_TURNS = 20;
const MAX_STORED_PAYLOAD_CHARS = 16000;
const MAX_HISTORY_TURNS_TO_SEND = 6;
const MAX_HISTORY_CHARS_PER_MSG = 12000;
const IDLE_TIMEOUT_MS = 90000;

export interface AiExternalActionHandler {
  prefillFromEditor: (promptText: string, attachCurrentFile?: boolean) => void;
}

let activeExternalHandler: AiExternalActionHandler | null = null;

export function dispatchAiEditorAction(promptText: string, attachCurrentFile = true): boolean {
  if (!activeExternalHandler) return false;
  activeExternalHandler.prefillFromEditor(promptText, attachCurrentFile);
  return true;
}

function estimateTokens(turns: StoredTurn[]): number {
  let chars = 0;
  for (const t of turns.slice(-MAX_HISTORY_TURNS_TO_SEND)) {
    chars += (t.sentPayload || t.prompt || '').length + (t.reply || '').length;
  }
  // Rough multilingual estimate (~3 chars per token for mixed KR/EN/code)
  return Math.round(chars / 3);
}

function formatTokenCount(tokens: number): string {
  if (tokens <= 0) return '0 tok';
  if (tokens >= 1000) return `~${(tokens / 1000).toFixed(1)}k tok`;
  return `~${tokens} tok`;
}

const MAX_ATTACHED_IMAGES = 4;
const MAX_IMAGE_DIM = 1600;

/**
 * 이미지 File/Blob을 최대 1600px로 자동 리사이즈·압축하여 data URL로 변환합니다.
 */
async function compressImageFile(file: File, fallbackName = 'clipboard.png'): Promise<AttachedImageItem> {
  const name = file.name || fallbackName;
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('이미지 읽기 실패'));
    reader.readAsDataURL(file);
  });

  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name,
      dataUrl: rawDataUrl,
    };
  }

  return await new Promise<AttachedImageItem>((resolve) => {
    const img = new Image();
    img.onload = () => {
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      const needsResize = w > MAX_IMAGE_DIM || h > MAX_IMAGE_DIM;
      if (needsResize) {
        const scale = MAX_IMAGE_DIM / Math.max(w, h);
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));
      }

      // 작은 파일(300KB 이하)이고 리사이즈 불필요하면 원본 유지
      if (!needsResize && file.size <= 300 * 1024) {
        resolve({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name,
          dataUrl: rawDataUrl,
          width: w,
          height: h,
        });
        return;
      }

      try {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name,
            dataUrl: rawDataUrl,
            width: w,
            height: h,
          });
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const compressed = canvas.toDataURL('image/jpeg', 0.86);
        resolve({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name,
          dataUrl: compressed.length < rawDataUrl.length ? compressed : rawDataUrl,
          width: w,
          height: h,
        });
      } catch {
        resolve({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name,
          dataUrl: rawDataUrl,
          width: w,
          height: h,
        });
      }
    };
    img.onerror = () => {
      resolve({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name,
        dataUrl: rawDataUrl,
      });
    };
    img.src = rawDataUrl;
  });
}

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
    .ai-attach-bar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 4px;
      position: relative;
      min-height: 22px;
    }
    .ai-attach-add-wrap {
      position: relative;
      flex-shrink: 0;
    }
    .ai-attach-add-btn {
      height: 22px;
      padding: 0 7px;
      font-size: 11px;
      color: var(--fg-dim);
      background: var(--bg);
      border: 1px dashed var(--border);
      border-radius: 4px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      transition: all 0.12s;
    }
    .ai-attach-add-btn:hover {
      color: var(--fg);
      border-color: var(--accent);
      background: rgba(139, 124, 246, 0.1);
    }
    .ai-attach-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      max-width: 170px;
      height: 22px;
      padding: 0 6px;
      font-size: 10.5px;
      color: var(--fg);
      background: rgba(139, 124, 246, 0.14);
      border: 1px solid rgba(139, 124, 246, 0.35);
      border-radius: 4px;
      box-sizing: border-box;
    }
    .ai-attach-chip.is-sent {
      background: rgba(46, 160, 67, 0.14);
      border-color: rgba(46, 160, 67, 0.38);
    }
    .ai-attach-chip-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ai-attach-chip-tag {
      font-size: 9px;
      color: #86efac;
      flex-shrink: 0;
    }
    .ai-attach-chip-remove {
      background: transparent;
      border: none;
      color: var(--fg-dim);
      cursor: pointer;
      font-size: 11px;
      line-height: 1;
      padding: 0 2px;
      flex-shrink: 0;
    }
    .ai-attach-chip-remove:hover {
      color: #f87171;
    }
    .ai-attach-menu {
      position: absolute;
      bottom: calc(100% + 4px);
      left: 0;
      z-index: 60;
      min-width: 210px;
      max-width: 280px;
      max-height: 240px;
      overflow-y: auto;
      background: var(--bg-elev, #181926);
      border: 1px solid var(--border);
      border-radius: 6px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
      padding: 4px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .ai-attach-menu[hidden] {
      display: none;
    }
    .ai-attach-menu-heading {
      padding: 3px 6px;
      font-size: 10px;
      font-weight: 600;
      color: var(--fg-dim);
      user-select: none;
    }
    .ai-attach-menu-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 5px 7px;
      font-size: 11px;
      color: var(--fg);
      background: transparent;
      border: none;
      border-radius: 4px;
      cursor: pointer;
      text-align: left;
      width: 100%;
    }
    .ai-attach-menu-item:hover {
      background: rgba(139, 124, 246, 0.16);
    }
    .ai-attach-menu-item-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      flex: 1;
      min-width: 0;
    }
    .ai-attach-menu-check {
      color: #86efac;
      font-weight: 700;
      flex-shrink: 0;
    }
    .ai-code-bar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 4px;
    }
    .ai-code-target-badge {
      margin-right: auto;
      font-size: 10px;
      color: var(--fg-dim);
      max-width: 150px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      padding: 1px 4px;
      border-radius: 3px;
      background: rgba(255, 255, 255, 0.04);
    }
    .ai-code-target-badge.is-warn {
      color: #fcd34d;
      background: rgba(245, 158, 11, 0.14);
    }
    .ai-edit-card {
      border-color: rgba(139, 124, 246, 0.35);
    }
    .ai-edit-card-header {
      padding: 6px 8px;
      background: rgba(139, 124, 246, 0.08);
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .ai-edit-card-title-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .ai-edit-card-file {
      font-size: 11px;
      font-weight: 600;
      color: var(--fg);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ai-edit-mode-badge {
      font-size: 9.5px;
      padding: 1px 6px;
      border-radius: 4px;
      flex-shrink: 0;
      font-weight: 600;
    }
    .ai-edit-mode-badge.is-merge {
      background: rgba(139, 124, 246, 0.2);
      color: #c7d2fe;
    }
    .ai-edit-mode-badge.is-replace {
      background: rgba(56, 189, 248, 0.18);
      color: #7dd3fc;
    }
    .ai-edit-mode-badge.is-patch {
      background: rgba(46, 160, 67, 0.2);
      color: #86efac;
    }
    .ai-edit-mode-badge.is-create {
      background: rgba(236, 72, 153, 0.2);
      color: #f9a8d4;
    }
    .ai-create-btn {
      background: rgba(236, 72, 153, 0.22) !important;
      color: #fbcfe8 !important;
      border: 1px solid rgba(236, 72, 153, 0.45) !important;
      font-weight: 600;
    }
    .ai-create-btn:hover {
      background: rgba(236, 72, 153, 0.4) !important;
      color: #ffffff !important;
    }
    .ai-edit-card-summary {
      font-size: 10.5px;
      color: var(--fg-dim);
      line-height: 1.35;
    }
    .ai-tools-box {
      margin-bottom: 6px;
      border: 1px solid var(--border);
      border-radius: 5px;
      background: rgba(56, 189, 248, 0.05);
      overflow: hidden;
    }
    .ai-tools-summary {
      padding: 4px 8px;
      font-size: 10.5px;
      color: var(--fg-dim);
      cursor: pointer;
      user-select: none;
    }
    .ai-tools-list {
      padding: 4px 8px 6px;
      border-top: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .ai-tools-item {
      font-family: 'Cascadia Code', Consolas, monospace;
      font-size: 10px;
      color: var(--fg-dim);
      overflow-wrap: anywhere;
    }
    .ai-tools-item.is-err {
      color: #fca5a5;
    }
    .ai-token-badge {
      font-size: 10px;
      color: var(--fg-dim);
      padding: 2px 6px;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.04);
      white-space: nowrap;
      align-self: center;
      margin-left: auto;
    }
    .ai-meta-right {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .ai-regen-btn {
      background: transparent;
      border: 1px solid var(--border);
      border-radius: 4px;
      color: var(--fg-dim);
      font-size: 10px;
      padding: 1px 6px;
      cursor: pointer;
      transition: all 0.12s;
    }
    .ai-regen-btn:hover {
      color: var(--fg);
      border-color: var(--accent);
      background: rgba(139, 124, 246, 0.14);
    }
    .ai-attach-chip.is-image {
      background: rgba(56, 189, 248, 0.14);
      border-color: rgba(56, 189, 248, 0.4);
      padding-left: 3px;
    }
    .ai-attach-thumb {
      width: 16px;
      height: 16px;
      border-radius: 3px;
      object-fit: cover;
      flex-shrink: 0;
    }
    .ai-turn-images-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 4px;
    }
    .ai-turn-image-thumb {
      max-width: 96px;
      max-height: 72px;
      border-radius: 4px;
      border: 1px solid var(--border);
      object-fit: cover;
    }
    .ai-turn-image-pill {
      font-size: 10px;
      color: #7dd3fc;
      background: rgba(56, 189, 248, 0.12);
      border: 1px solid rgba(56, 189, 248, 0.3);
      border-radius: 4px;
      padding: 1px 6px;
    }
    .ai-input-dock.is-drag-over {
      outline: 2px dashed var(--accent);
      outline-offset: -3px;
      background: rgba(139, 124, 246, 0.08);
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

  const tokenBadge = document.createElement('span');
  tokenBadge.className = 'ai-token-badge';
  tokenBadge.title = '현재 멀티턴 대화 히스토리의 대략적 컨텍스트 토큰 수';
  tokenBadge.textContent = formatTokenCount(estimateTokens(storedTurns));

  const btnNewChat = document.createElement('button');
  btnNewChat.type = 'button';
  btnNewChat.className = 'ai-subtab-action-btn';
  btnNewChat.textContent = '새 대화';
  btnNewChat.title = '현재 대화 히스토리를 비우고 새 세션을 시작합니다';

  const updateTokenBadge = () => {
    tokenBadge.textContent = formatTokenCount(estimateTokens(storedTurns));
  };

  subtabBar.append(btnTabAgent, btnTabSettings, tokenBadge, btnNewChat);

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
    images?: AttachedImageItem[],
    imageNames?: string[],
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
    if (images && images.length > 0) {
      const imgRow = document.createElement('div');
      imgRow.className = 'ai-turn-images-row';
      for (const img of images) {
        const thumb = document.createElement('img');
        thumb.className = 'ai-turn-image-thumb';
        thumb.src = img.dataUrl;
        thumb.alt = img.name;
        thumb.title = `${img.name}${img.width ? ` (${img.width}x${img.height})` : ''}`;
        imgRow.append(thumb);
      }
      userBubble.append(imgRow);
    } else if (imageNames && imageNames.length > 0) {
      const imgRow = document.createElement('div');
      imgRow.className = 'ai-turn-images-row';
      for (const name of imageNames) {
        const pill = document.createElement('span');
        pill.className = 'ai-turn-image-pill';
        pill.textContent = `🖼 ${name}`;
        imgRow.append(pill);
      }
      userBubble.append(imgRow);
    }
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

      const userBubble = createUserTurnHeader(
        turn.prompt,
        turn.sentPayload,
        turn.contextDetail,
        undefined,
        turn.imageNames,
      );
      const assistantBubble = document.createElement('div');
      assistantBubble.className = 'ai-assistant-bubble';

      const metaHeader = document.createElement('div');
      metaHeader.className = 'ai-completion-meta';
      const metaLeft = document.createElement('span');
      metaLeft.textContent = `답변 완료 (${turn.elapsedSec}s)`;
      const metaRight = document.createElement('div');
      metaRight.className = 'ai-meta-right';
      const metaModel = document.createElement('span');
      metaModel.textContent = `${turn.providerName} / ${turn.model}`;
      const regenBtn = document.createElement('button');
      regenBtn.type = 'button';
      regenBtn.className = 'ai-regen-btn';
      regenBtn.textContent = '↻ 재생성';
      regenBtn.title = '현재 선택된 모델로 이 질문을 다시 생성합니다';
      regenBtn.onclick = () => {
        const idx = storedTurns.findIndex((t) => t.id === turn.id);
        if (idx !== -1) {
          storedTurns = storedTurns.slice(0, idx);
          saveTurns();
          updateTokenBadge();
          renderStoredTurns();
        }
        sendMessage(turn.prompt);
      };
      metaRight.append(metaModel, regenBtn);
      metaHeader.append(metaLeft, metaRight);
      assistantBubble.append(metaHeader);

      const replyBody = document.createElement('div');
      replyBody.className = 'ai-reply-body';
      const turnAttachments = turn.attachedFiles || [];
      renderAssistantContent(context, replyBody, turn.reply, {
        reasoning: turn.reasoning,
        toolLogs: turn.toolLogs,
        attachedFiles: turnAttachments,
        onSmartApply: (code, isAuto, meta) => executeSmartApply(context, code, isAuto, meta, turnAttachments),
        onDiffReview: (code, meta) => executeDiffReview(context, code, meta, turnAttachments),
      });
      assistantBubble.append(replyBody);

      turnGroup.append(userBubble, assistantBubble);
      chatHistory.append(turnGroup);
    }
    chatHistory.scrollTop = chatHistory.scrollHeight;
  }

  // 명시적 첨부 파일(로컬 스토리지 영구 유지) 및 현재 대화 세션 내 기전송 파일 스냅샷(중복 전송 방지)
  let attachedFiles: AttachedFileItem[] = (() => {
    const saved = context.storage.get<AttachedFileItem[]>(STORAGE_ATTACHED_FILES, []);
    return Array.isArray(saved) ? saved.filter((f) => f && typeof f.key === 'string' && typeof f.name === 'string') : [];
  })();
  const saveAttachments = () => {
    context.storage.set(STORAGE_ATTACHED_FILES, attachedFiles);
  };
  let attachedImages: AttachedImageItem[] = [];
  const sentFileSnapshots = new Map<string, SentFileSnapshot>();

  const clearConversation = () => {
    abortActiveRequest('CLEAR');
    storedTurns = [];
    attachedImages = [];
    sentFileSnapshots.clear();
    saveTurns();
    updateTokenBadge();
    renderAttachChips();
    chatHistory.replaceChildren(emptyState);
    context.ui.showToast('대화 내역이 초기화되었습니다.', 'info');
  };

  btnNewChat.onclick = clearConversation;

  // 하단 고정 입력 영역 (Dock)
  const inputDock = document.createElement('div');
  inputDock.className = 'ai-input-dock';

  // 첨부 파일 바 (+ 파일 첨부 버튼 + 첨부된 파일 칩)
  const attachBar = document.createElement('div');
  attachBar.className = 'ai-attach-bar';

  const attachAddWrap = document.createElement('div');
  attachAddWrap.className = 'ai-attach-add-wrap';

  const attachAddBtn = document.createElement('button');
  attachAddBtn.type = 'button';
  attachAddBtn.className = 'ai-attach-add-btn';
  attachAddBtn.textContent = '+ 파일';
  attachAddBtn.title = 'AI 요청에 첨부할 코드 파일을 선택합니다 (같은 대화에서 변경 없는 파일은 중복 전송 생략)';

  const imageFileInput = document.createElement('input');
  imageFileInput.type = 'file';
  imageFileInput.accept = 'image/*';
  imageFileInput.multiple = true;
  imageFileInput.hidden = true;

  const attachImgBtn = document.createElement('button');
  attachImgBtn.type = 'button';
  attachImgBtn.className = 'ai-attach-add-btn';
  attachImgBtn.textContent = '+ 이미지';
  attachImgBtn.title = '참고용 스크린샷/이미지를 첨부합니다 (입력창에 Ctrl+V 붙여넣기 및 드래그 앤 드롭도 지원)';
  attachImgBtn.onclick = () => imageFileInput.click();

  const addImageFiles = async (files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (list.length === 0) return;

    for (const file of list) {
      if (attachedImages.length >= MAX_ATTACHED_IMAGES) {
        context.ui.showToast(`이미지는 한 번에 최대 ${MAX_ATTACHED_IMAGES}장까지 첨부할 수 있습니다.`, 'warn');
        break;
      }
      try {
        const item = await compressImageFile(file);
        attachedImages.push(item);
      } catch {
        context.ui.showToast(`이미지 "${file.name}" 불러오기에 실패했습니다.`, 'error');
      }
    }
    renderAttachChips();
  };

  imageFileInput.onchange = () => {
    if (imageFileInput.files && imageFileInput.files.length > 0) {
      addImageFiles(imageFileInput.files);
      imageFileInput.value = '';
    }
  };

  const attachMenu = document.createElement('div');
  attachMenu.className = 'ai-attach-menu';
  attachMenu.hidden = true;

  const chipsContainer = document.createElement('div');
  chipsContainer.style.cssText = 'display:contents;';

  const makeFileKey = (path: string | null, name: string) =>
    (path ? path.replace(/\\/g, '/').toLowerCase() : `mem:${name.toLowerCase()}`);

  const toggleAttachment = (item: AttachedFileItem) => {
    const idx = attachedFiles.findIndex((f) => f.key === item.key);
    if (idx !== -1) {
      attachedFiles.splice(idx, 1);
    } else {
      attachedFiles.push(item);
    }
    saveAttachments();
    renderAttachChips();
  };

  function renderAttachChips() {
    chipsContainer.replaceChildren();
    for (const item of attachedFiles) {
      const isAlreadySent = sentFileSnapshots.has(item.key);
      const chip = document.createElement('span');
      chip.className = `ai-attach-chip${isAlreadySent ? ' is-sent' : ''}`;
      chip.title = isAlreadySent
        ? `${item.path || item.name}\n(이 대화에 이미 전송됨 — 파일이 수정될 때만 다시 전송)`
        : `${item.path || item.name}\n(다음 요청에 첨부됨)`;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'ai-attach-chip-name';
      nameSpan.textContent = item.name;
      chip.append(nameSpan);

      if (isAlreadySent) {
        const tag = document.createElement('span');
        tag.className = 'ai-attach-chip-tag';
        tag.textContent = '전송됨';
        chip.append(tag);
      }

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'ai-attach-chip-remove';
      removeBtn.textContent = '×';
      removeBtn.title = '첨부 제거';
      removeBtn.onclick = (e) => {
        e.stopPropagation();
        attachedFiles = attachedFiles.filter((f) => f.key !== item.key);
        saveAttachments();
        renderAttachChips();
      };

      chip.append(removeBtn);
      chipsContainer.append(chip);
    }

    for (const img of attachedImages) {
      const chip = document.createElement('span');
      chip.className = 'ai-attach-chip is-image';
      chip.title = `${img.name}${img.width ? ` (${img.width}x${img.height})` : ''}\n(다음 요청에 멀티모달 이미지로 전송됨)`;

      const thumb = document.createElement('img');
      thumb.className = 'ai-attach-thumb';
      thumb.src = img.dataUrl;
      thumb.alt = img.name;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'ai-attach-chip-name';
      nameSpan.textContent = img.name;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'ai-attach-chip-remove';
      removeBtn.textContent = '×';
      removeBtn.title = '이미지 첨부 제거';
      removeBtn.onclick = (e) => {
        e.stopPropagation();
        attachedImages = attachedImages.filter((it) => it.id !== img.id);
        renderAttachChips();
      };

      chip.append(thumb, nameSpan, removeBtn);
      chipsContainer.append(chip);
    }
  }

  async function openAttachMenu() {
    attachMenu.replaceChildren();
    attachMenu.hidden = false;

    const candidates: Array<{ group: string; item: AttachedFileItem }> = [];
    const seenKeys = new Set<string>();

    // 1. 현재 활성 파일
    const curFile = context.workspace.getCurrentFile();
    if (curFile) {
      const key = makeFileKey(curFile.path, curFile.name);
      seenKeys.add(key);
      candidates.push({
        group: '현재 파일',
        item: { key, name: curFile.name, path: curFile.path },
      });
    }

    // 2. 열려있는 다른 코드 탭
    const openTabs = typeof context.workspace.getOpenTabs === 'function' ? context.workspace.getOpenTabs() : [];
    for (const tab of openTabs) {
      if (tab.kind && tab.kind !== 'text' && tab.kind !== 'editor') continue;
      const key = makeFileKey(tab.path, tab.title);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      candidates.push({
        group: '열린 탭',
        item: { key, name: tab.title, path: tab.path },
      });
    }

    // 3. 워크스페이스 내 텍스트/모딩 파일
    if (typeof context.workspace.findFiles === 'function') {
      try {
        const wsFiles = await context.workspace.findFiles('**/*.{ini,hlsl,fx,fxh,py,txt,json}', { maxResults: 20 });
        for (const p of wsFiles) {
          const norm = p.replace(/\\/g, '/');
          const name = norm.split('/').pop() || norm;
          const key = makeFileKey(norm, name);
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          candidates.push({
            group: '워크스페이스 파일',
            item: { key, name, path: norm },
          });
        }
      } catch {}
    }

    if (candidates.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'ai-attach-menu-heading';
      empty.textContent = '첨부할 수 있는 열린 파일이 없습니다.';
      attachMenu.append(empty);
      return;
    }

    let lastGroup = '';
    for (const entry of candidates) {
      if (entry.group !== lastGroup) {
        lastGroup = entry.group;
        const heading = document.createElement('div');
        heading.className = 'ai-attach-menu-heading';
        heading.textContent = entry.group;
        attachMenu.append(heading);
      }

      const isAttached = attachedFiles.some((f) => f.key === entry.item.key);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ai-attach-menu-item';
      btn.title = entry.item.path || entry.item.name;

      const nameEl = document.createElement('span');
      nameEl.className = 'ai-attach-menu-item-name';
      nameEl.textContent = entry.item.name;
      btn.append(nameEl);

      if (isAttached) {
        const check = document.createElement('span');
        check.className = 'ai-attach-menu-check';
        check.textContent = '✓';
        btn.append(check);
      }

      btn.onclick = (e) => {
        e.stopPropagation();
        toggleAttachment(entry.item);
        openAttachMenu();
      };
      attachMenu.append(btn);
    }
  }

  attachAddBtn.onclick = (e) => {
    e.stopPropagation();
    if (!attachMenu.hidden) {
      attachMenu.hidden = true;
    } else {
      openAttachMenu();
    }
  };

  attachAddWrap.append(attachAddBtn, attachMenu);
  attachBar.append(attachAddWrap, attachImgBtn, imageFileInput, chipsContainer);

  const dockTop = document.createElement('div');
  dockTop.className = 'ai-input-dock-top';

  const dockOptions = document.createElement('div');
  dockOptions.className = 'ai-dock-options';

  const contextSelectWrap = document.createElement('div');
  contextSelectWrap.className = 'ai-context-select-wrap';

  const contextSelect = document.createElement('select');
  contextSelect.className = 'ai-context-select';
  contextSelect.title = '첨부된 파일을 AI에게 전달하는 방식을 선택합니다.';

  const contextOptions: Array<{ value: ContextMode; label: string }> = [
    { value: 'smart', label: '스마트' },
    { value: 'full', label: '파일 원본' },
  ];

  for (const co of contextOptions) {
    const opt = document.createElement('option');
    opt.value = co.value;
    opt.textContent = co.label;
    contextSelect.append(opt);
  }
  const savedMode = context.storage.get<string>('context_mode', 'smart');
  contextSelect.value = savedMode === 'full' ? 'full' : 'smart';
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

  // 클립보드 이미지 붙여넣기 (Ctrl+V 스크린샷 첨부)
  dockTextarea.addEventListener('paste', (e: ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pastedImages: File[] = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const f = items[i].getAsFile();
        if (f) pastedImages.push(f);
      }
    }
    if (pastedImages.length > 0) {
      e.preventDefault();
      addImageFiles(pastedImages);
      context.ui.showToast(`클립보드 이미지 ${pastedImages.length}장이 첨부되었습니다.`, 'info');
    }
  });

  // 드래그 앤 드롭 이미지 첨부
  inputDock.addEventListener('dragover', (e: DragEvent) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      inputDock.classList.add('is-drag-over');
    }
  });
  inputDock.addEventListener('dragleave', () => {
    inputDock.classList.remove('is-drag-over');
  });
  inputDock.addEventListener('drop', (e: DragEvent) => {
    inputDock.classList.remove('is-drag-over');
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      const imgs = Array.from(files).filter((f) => f.type.startsWith('image/'));
      if (imgs.length > 0) {
        e.preventDefault();
        addImageFiles(imgs);
      }
    }
  });

  sendBtn.onclick = () => sendMessage(dockTextarea.value);

  dockMain.append(dockTextarea, sendBtn);
  inputDock.append(attachBar, dockTop, dockMain);

  agentPane.append(chatHistory, dockResizer, inputDock);
  container.append(subtabBar, agentPane, settings.pane);

  // 저장된 대화 내역 및 첨부 파일 칩 초기 복원
  renderAttachChips();
  renderStoredTurns();
  updateTokenBadge();

  // 에디터 우클릭 메뉴 등 외부 트리거 핸들러 등록
  activeExternalHandler = {
    prefillFromEditor: (promptText: string, attachCurrentFile = true) => {
      // 에이전트 서브탭으로 전환
      btnTabAgent.classList.add('active');
      btnTabSettings.classList.remove('active');
      agentPane.hidden = false;
      settings.pane.hidden = true;

      if (attachCurrentFile) {
        const curFile = context.workspace.getCurrentFile();
        if (curFile) {
          const key = makeFileKey(curFile.path, curFile.name);
          if (!attachedFiles.some((f) => f.key === key)) {
            attachedFiles.push({ key, name: curFile.name, path: curFile.path });
            saveAttachments();
            renderAttachChips();
          }
        }
      }

      dockTextarea.value = promptText;
      adjustTextareaHeight();
      dockTextarea.focus();
    },
  };

  const onDocClick = (e: MouseEvent) => {
    if (!templateMenu.hidden && !templateWrap.contains(e.target as Node)) {
      templateMenu.hidden = true;
    }
    if (!attachMenu.hidden && !attachAddWrap.contains(e.target as Node)) {
      attachMenu.hidden = true;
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
      // 이전 턴에서 처음 첨부한 코드가 대화 흐름에 유지되도록 sentPayload 우선 전달
      const rawUserMsg = t.sentPayload || t.prompt;
      const uText =
        rawUserMsg.length > MAX_HISTORY_CHARS_PER_MSG
          ? rawUserMsg.slice(0, MAX_HISTORY_CHARS_PER_MSG) + '\n...(생략)'
          : rawUserMsg;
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

    const turnImages = [...attachedImages];
    attachedImages = [];
    renderAttachChips();

    const contextMode: ContextMode = contextSelect.value === 'full' ? 'full' : 'smart';
    const ctxResult = await buildAttachmentsContext(
      context,
      trimmedPrompt,
      contextMode,
      attachedFiles,
      sentFileSnapshots,
    );
    const promptWithContext = ctxResult.promptText;
    const historyMessages = buildHistoryMessages();
    const historyInfo = historyMessages.length > 0 ? ` + 이전 대화 ${historyMessages.length / 2}턴` : '';
    const imageInfo = turnImages.length > 0 ? ` + 이미지 ${turnImages.length}장` : '';
    const contextDetailText = `${ctxResult.detail}${imageInfo}${historyInfo}`;

    const turnGroup = document.createElement('div');
    turnGroup.className = 'ai-turn-group';

    const userBubble = createUserTurnHeader(
      trimmedPrompt,
      promptWithContext,
      contextDetailText,
      turnImages,
    );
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
        images: turnImages,
        history: historyMessages,
        attachedFiles,
        enableTools: true,
        signal: abortController.signal,
        onToolActivity: (phase, toolName, detail) => {
          resetIdleTimer();
          if (phase === 'start') {
            status.setStatusTitle(`도구 실행 중 (${toolName})...`);
            status.updateStep(2, 'active', `도구 호출: ${toolName}`, detail.slice(0, 120));
          } else {
            status.updateStep(2, 'active', `도구 완료: ${toolName}`, detail.slice(0, 140));
          }
        },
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

      const turnId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const metaHeader = document.createElement('div');
      metaHeader.className = 'ai-completion-meta';
      const metaLeft = document.createElement('span');
      metaLeft.textContent = `답변 완료 (${totalSec}s)`;
      const metaRight = document.createElement('div');
      metaRight.className = 'ai-meta-right';
      const metaModel = document.createElement('span');
      metaModel.textContent = `${providerName} / ${model}`;
      const regenBtn = document.createElement('button');
      regenBtn.type = 'button';
      regenBtn.className = 'ai-regen-btn';
      regenBtn.textContent = '↻ 재생성';
      regenBtn.title = '현재 선택된 모델로 이 질문을 다시 생성합니다';
      regenBtn.onclick = () => {
        const idx = storedTurns.findIndex((t) => t.id === turnId);
        if (idx !== -1) {
          storedTurns = storedTurns.slice(0, idx);
          saveTurns();
          updateTokenBadge();
          renderStoredTurns();
        }
        sendMessage(trimmedPrompt);
      };
      metaRight.append(metaModel, regenBtn);
      metaHeader.append(metaLeft, metaRight);
      assistantBubble.insertBefore(metaHeader, streamingBody);

      const turnAttachments = attachedFiles.map((f) => ({ ...f }));
      renderAssistantContent(context, streamingBody, response.content, {
        reasoning: response.reasoning,
        toolLogs: response.toolLogs,
        isStreaming: false,
        attachedFiles: turnAttachments,
        onSmartApply: (code, isAuto, meta) => executeSmartApply(context, code, isAuto, meta, turnAttachments),
        onDiffReview: (code, meta) => executeDiffReview(context, code, meta, turnAttachments),
      });

      // 이번 턴에 새로 전송된 파일 스냅샷 기록 (이후 같은 대화에서 변경 없으면 중복 전송 생략)
      for (const [k, snap] of ctxResult.updatedSnapshots.entries()) {
        sentFileSnapshots.set(k, snap);
      }
      renderAttachChips();

      // 멀티턴 대화 히스토리 저장
      const storedPayload =
        promptWithContext.length > MAX_STORED_PAYLOAD_CHARS
          ? promptWithContext.slice(0, MAX_STORED_PAYLOAD_CHARS) + '\n...(저장 용량 제한으로 일부 생략됨)'
          : promptWithContext;

      storedTurns.push({
        id: turnId,
        prompt: trimmedPrompt,
        sentPayload: storedPayload,
        contextDetail: contextDetailText,
        attachedFiles: turnAttachments,
        imageNames: turnImages.length > 0 ? turnImages.map((img) => img.name) : undefined,
        toolLogs: response.toolLogs,
        reply: response.content,
        reasoning: response.reasoning || undefined,
        providerName,
        model,
        elapsedSec: totalSec,
        timestamp: Date.now(),
      });
      saveTurns();
      updateTokenBadge();

      // 자동 Diff 리뷰 옵션이 활성화된 경우, 각 코드 블록을 올바른 대상 파일 탭에 순차 리뷰 제안 (파일 자동 저장 안 함)
      if (isAutoReview) {
        const blocks = extractCodeBlocks(response.content);
        if (blocks.length > 0) {
          (async () => {
            for (const block of blocks) {
              await executeDiffReview(context, block.code, block.meta, turnAttachments);
            }
          })().catch(() => {});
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
    activeExternalHandler = null;
    if (activeAbortController) {
      activeAbortController.abort('UNMOUNT');
    }
    window.removeEventListener('mousemove', onResizerMouseMove);
    window.removeEventListener('mouseup', onResizerMouseUp);
    document.removeEventListener('click', onDocClick);
  };
}
