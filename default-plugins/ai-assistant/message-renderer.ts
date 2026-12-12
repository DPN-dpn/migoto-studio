/**
 * message-renderer.ts
 * AI 응답 마크다운, 추론 과정, 코드 블록(인라인 Diff 리뷰/스마트 적용/삽입/복사) 및 에러 카드 렌더링
 */

import type { PluginContext } from '../../src/plugins/types.ts';
import { parseMarkdownToHtml } from './markdown.ts';
import { detectProviderPreset } from './api.ts';

/**
 * INI 섹션을 병합해 에디터 메모리 버퍼에만 즉시 적용합니다 (디스크 자동 저장 안 함).
 */
export function executeSmartApply(
  context: PluginContext,
  codeContent: string,
  isAuto = false,
): boolean {
  const currentText = context.editor.getText();
  const mergeResult = context.ini.merge(currentText, codeContent);
  context.editor.setText(mergeResult.newText);

  const prefix = isAuto ? '[자동 반영] ' : '';
  const replacedCount = mergeResult.replacedSections.length;
  const addedCount = mergeResult.addedSections.length;

  if (replacedCount > 0 && addedCount > 0) {
    context.ui.showToast(
      `${prefix}${replacedCount}개 섹션 교체 및 ${addedCount}개 섹션 추가됨 (저장: Ctrl+S, 되돌리기: Ctrl+Z)`,
      'info',
    );
  } else if (replacedCount > 0) {
    context.ui.showToast(
      `${prefix}${replacedCount}개 섹션이 반영되었습니다. (저장: Ctrl+S, 되돌리기: Ctrl+Z)`,
      'info',
    );
  } else if (addedCount > 0) {
    context.ui.showToast(
      `${prefix}${addedCount}개 섹션이 추가되었습니다. (저장: Ctrl+S, 되돌리기: Ctrl+Z)`,
      'info',
    );
  } else {
    context.ui.showToast(`${prefix}에디터 내용이 갱신되었습니다. (저장: Ctrl+S, 되돌리기: Ctrl+Z)`, 'info');
  }
  return true;
}

/**
 * INI 섹션을 병합한 결과를 에디터 인라인 Diff 리뷰로 제안합니다.
 * 수락 시에도 에디터 메모리 내용만 변경되며, 디스크 저장은 사용자가 Ctrl+S로 따로 수행합니다.
 */
export async function executeDiffReview(
  context: PluginContext,
  codeContent: string,
): Promise<boolean> {
  const currentText = context.editor.getText();
  const mergeResult = context.ini.merge(currentText, codeContent);

  if (mergeResult.newText === currentText) {
    context.ui.showToast('현재 에디터 내용과 동일하여 변경할 항목이 없습니다.', 'info');
    return false;
  }

  if (typeof context.editor.proposeChanges === 'function') {
    const res = await context.editor.proposeChanges(mergeResult.newText, {
      title: 'AI 제안 변경 사항 검토',
    });
    if (res?.accepted) {
      context.ui.showToast('변경 사항이 에디터에 반영되었습니다. 저장하려면 Ctrl+S를 누르세요.', 'info');
      return true;
    }
    context.ui.showToast('변경 사항이 취소되었습니다.', 'info');
    return false;
  }

  return executeSmartApply(context, codeContent, false);
}

export function renderThinkingBlock(targetEl: HTMLElement, reasoning: string, isStreaming = false): void {
  if (!reasoning || !reasoning.trim()) return;
  const details = document.createElement('details');
  details.className = 'ai-thinking-box';
  if (isStreaming) {
    details.open = true;
  }

  const summary = document.createElement('summary');
  summary.className = 'ai-thinking-summary';
  summary.textContent = isStreaming ? '추론 중...' : '추론 과정 보기';

  const body = document.createElement('pre');
  body.className = 'ai-thinking-body';
  body.textContent = reasoning.trim();

  details.append(summary, body);
  targetEl.append(details);
}

export function renderAssistantContent(
  context: PluginContext,
  targetEl: HTMLElement,
  text: string,
  options?: {
    reasoning?: string;
    isStreaming?: boolean;
    onSmartApply?: (code: string, isAuto?: boolean) => boolean;
    onDiffReview?: (code: string) => Promise<boolean>;
  },
) {
  targetEl.replaceChildren();

  const onSmartApply = options?.onSmartApply ?? ((c, a) => executeSmartApply(context, c, a));
  const onDiffReview = options?.onDiffReview ?? ((c) => executeDiffReview(context, c));

  if (options?.reasoning) {
    renderThinkingBlock(targetEl, options.reasoning, options.isStreaming);
  }

  const codeBlockRegex = /```(?:[a-zA-Z0-9_-]+)?([\s\S]*?)```/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = codeBlockRegex.exec(text)) !== null) {
    const textBefore = text.slice(lastIdx, match.index);
    if (textBefore.trim()) {
      const mdDiv = document.createElement('div');
      mdDiv.className = 'ai-md-content';
      mdDiv.innerHTML = parseMarkdownToHtml(textBefore.trim());
      targetEl.append(mdDiv);
    }

    const codeContent = match[1].trim();
    const codeBox = document.createElement('div');
    codeBox.className = 'ai-code-block';

    const pre = document.createElement('pre');
    pre.textContent = codeContent;
    codeBox.append(pre);

    if (!options?.isStreaming) {
      const btnBar = document.createElement('div');
      btnBar.className = 'ai-code-bar';

      const diffBtn = document.createElement('button');
      diffBtn.className = 'small-btn ai-diff-btn';
      diffBtn.textContent = 'Diff 리뷰';
      diffBtn.title = '에디터에서 변경 구간을 Diff로 검토 후 수락/거절합니다 (메모리 반영, 별도 저장)';
      diffBtn.onclick = () => {
        onDiffReview(codeContent);
      };

      const applyBtn = document.createElement('button');
      applyBtn.className = 'small-btn ai-apply-btn';
      applyBtn.textContent = '바로 적용';
      applyBtn.title = '현재 열린 파일의 해당 섹션을 에디터 메모리에 바로 반영합니다 (저장: Ctrl+S)';
      applyBtn.onclick = () => {
        onSmartApply(codeContent, false);
      };

      const insertBtn = document.createElement('button');
      insertBtn.className = 'small-btn';
      insertBtn.textContent = '커서 삽입';
      insertBtn.title = '현재 에디터 커서 위치에 코드를 삽입합니다';
      insertBtn.onclick = () => {
        context.editor.insertText(codeContent + '\n');
        context.ui.showToast('에디터 커서에 코드가 삽입되었습니다.', 'info');
      };

      const copyBtn = document.createElement('button');
      copyBtn.className = 'small-btn';
      copyBtn.textContent = '복사';
      copyBtn.onclick = () => {
        navigator.clipboard.writeText(codeContent);
        context.ui.showToast('클립보드에 복사되었습니다.', 'info');
      };

      btnBar.append(diffBtn, applyBtn, insertBtn, copyBtn);
      codeBox.append(btnBar);
    }

    targetEl.append(codeBox);
    lastIdx = match.index + match[0].length;
  }

  const remaining = text.slice(lastIdx);
  if (remaining.trim()) {
    // Handle unclosed streaming code fence gracefully
    const openFenceIdx = options?.isStreaming ? remaining.indexOf('```') : -1;
    if (openFenceIdx !== -1) {
      const beforeFence = remaining.slice(0, openFenceIdx).trim();
      if (beforeFence) {
        const mdDiv = document.createElement('div');
        mdDiv.className = 'ai-md-content';
        mdDiv.innerHTML = parseMarkdownToHtml(beforeFence);
        targetEl.append(mdDiv);
      }
      const afterFence = remaining.slice(openFenceIdx + 3).replace(/^[a-zA-Z0-9_-]*\r?\n?/, '');
      const codeBox = document.createElement('div');
      codeBox.className = 'ai-code-block';
      const pre = document.createElement('pre');
      pre.textContent = afterFence;
      codeBox.append(pre);
      targetEl.append(codeBox);
    } else {
      const mdDiv = document.createElement('div');
      mdDiv.className = 'ai-md-content';
      mdDiv.innerHTML = parseMarkdownToHtml(remaining.trim());
      targetEl.append(mdDiv);
    }
  }

  if (options?.isStreaming) {
    const cursor = document.createElement('span');
    cursor.className = 'ai-streaming-cursor';
    targetEl.append(cursor);
  }
}

export function renderErrorActions(options: {
  targetContainer: HTMLElement;
  prompt: string;
  apiUrl: string;
  currentModel: string;
  reason: '503' | 'TIMEOUT' | '404' | 'GENERAL';
  onSwitchModel: (newModel: string) => void;
  onRetry: () => void;
}) {
  const { targetContainer, apiUrl, currentModel, reason, onSwitchModel, onRetry } = options;

  const box = document.createElement('div');
  box.className = 'ai-error-actions-box';

  const desc = document.createElement('div');
  desc.className = 'ai-error-actions-desc';

  if (reason === '503') {
    desc.textContent =
      'AI 서버 트래픽 집중으로 인해 요청이 일시 지연되었습니다. 잠시 후 다시 시도하거나 다른 모델로 전환해 보세요.';
  } else if (reason === 'TIMEOUT') {
    desc.textContent =
      '서버 응답이 장시간 지연되어 요청이 시간 초과되었습니다. 네트워크 상태를 확인하거나 다시 시도해 보세요.';
  } else if (reason === '404') {
    desc.textContent =
      '지정된 모델 또는 엔드포인트를 찾을 수 없습니다 (404). 설정 탭에서 [모델 목록 불러오기]로 사용 가능한 모델명을 확인하세요.';
  } else {
    desc.textContent = '요청 처리 중 오류가 발생했습니다. 설정과 네트워크 상태를 확인 후 다시 시도해 보세요.';
  }

  const btnRow = document.createElement('div');
  btnRow.className = 'ai-error-actions-btn-row';

  const preset = detectProviderPreset(apiUrl);
  const altCandidate = preset?.models.find((m) => m.name !== currentModel)?.name;

  if (altCandidate) {
    const switchBtn = document.createElement('button');
    switchBtn.className = 'small-btn';
    switchBtn.textContent = `${altCandidate} 모델로 전환 후 재시도`;
    switchBtn.onclick = () => {
      onSwitchModel(altCandidate);
    };
    btnRow.append(switchBtn);
  }

  const retryBtn = document.createElement('button');
  retryBtn.className = 'small-btn';
  retryBtn.textContent = '동일 모델로 다시 시도';
  retryBtn.onclick = () => {
    onRetry();
  };

  btnRow.append(retryBtn);
  box.append(desc, btnRow);
  targetContainer.append(box);
}
