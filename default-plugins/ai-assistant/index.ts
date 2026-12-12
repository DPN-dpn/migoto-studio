import type { PluginContext, MigotoPlugin } from '../../src/plugins/types.ts';
import iconSvg from './icon.ts';
import { buildAiAssistantView, dispatchAiEditorAction } from './ui.ts';

function ensureAiSidebarOpen() {
  if (typeof document === 'undefined') return;
  const tabBtn = document.getElementById('act-ai-assistant');
  if (tabBtn && !tabBtn.classList.contains('active')) {
    tabBtn.click();
  }
}

function buildSelectionPrompt(context: PluginContext, instruction: string): string {
  const selected = (context.editor.getSelectedText?.() || '').trim();
  const fileName = context.workspace.getCurrentFile()?.name || '현재 파일';
  if (selected) {
    return `${instruction}\n\n[${fileName} 선택 코드]\n\`\`\`\n${selected}\n\`\`\``;
  }
  const cursor = context.editor.getCursor();
  return `${fileName} ${cursor.lineNumber}번 줄 주변 코드를 기준으로 ${instruction}`;
}

/**
 * AI 모딩 에이전트 플러그인
 * - 실시간 SSE 스트리밍, Tool Calling 자율 탐색, 멀티턴 대화, 인라인 Diff 리뷰, 에디터 우클릭 연동
 */
const plugin: MigotoPlugin = {
  activate(context: PluginContext) {
    context.ui.registerSidebarView({
      id: 'ai-assistant',
      title: 'AI 에이전트',
      icon: iconSvg,
      render(container) {
        return buildAiAssistantView(context, container);
      },
    });

    if (typeof context.editor.registerContextMenuAction === 'function') {
      context.editor.registerContextMenuAction({
        id: 'ask-explain',
        label: 'AI 에이전트: 선택 코드 설명 요청',
        contextMenuGroupId: 'navigation',
        contextMenuOrder: 90,
        onClick: () => {
          ensureAiSidebarOpen();
          const prompt = buildSelectionPrompt(context, '이 코드의 동작과 역할을 한국어로 알기 쉽게 설명해 줘.');
          dispatchAiEditorAction(prompt, true);
        },
      });

      context.editor.registerContextMenuAction({
        id: 'ask-improve',
        label: 'AI 에이전트: 선택 코드 수정/개선 요청',
        contextMenuGroupId: 'navigation',
        contextMenuOrder: 91,
        onClick: () => {
          ensureAiSidebarOpen();
          const prompt = buildSelectionPrompt(
            context,
            '이 코드에 문제가 있거나 개선할 점이 있다면 수정안을 제안해 줘.',
          );
          dispatchAiEditorAction(prompt, true);
        },
      });
    }
  },
  deactivate() {},
};

export default plugin;
