import type { PluginContext } from '../../src/plugins/types.ts';
import type { AttachedFileItem } from './context-builder.ts';
import { AGENT_TOOLS, executeAgentTool, type AgentToolDefinition, type AgentToolLog } from './tools.ts';

export interface ModelOption {
  name: string;
  label: string;
}

export interface ProviderPreset {
  id: string;
  label: string;
  url: string;
  defaultModel: string;
  requiresKey: boolean;
  models: ModelOption[];
  guide: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    url: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-4-hydrogen',
    requiresKey: true,
    models: [
      { name: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen' },
      { name: 'gemini-4-neon', label: 'gemini-4-neon' },
      { name: 'gemini-4-carbon', label: 'gemini-4-carbon' },
      { name: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite' },
    ],
    guide: 'Google AI Studio API 키를 입력합니다. Gemini 4 라인업(hydrogen / neon / carbon) 및 경량 모델(gemini-3.5-flash-lite)을 지원합니다.',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    url: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6.2-sol',
    requiresKey: true,
    models: [
      { name: 'gpt-6.2-sol', label: 'gpt-6.2-sol' },
      { name: 'gpt-6.3-astra', label: 'gpt-6.3-astra' },
      { name: 'gpt-6.1-terra', label: 'gpt-6.1-terra' },
      { name: 'gpt-6-luna', label: 'gpt-6-luna' },
    ],
    guide: 'platform.openai.com API 키를 입력합니다. GPT-6 라인업(gpt-6.2-sol / gpt-6.3-astra / gpt-6.1-terra 등)을 사용할 수 있습니다.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    url: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-sonnet-5-5',
    requiresKey: true,
    models: [
      { name: 'anthropic/claude-sonnet-5-5', label: 'claude-sonnet-5-5' },
      { name: 'anthropic/claude-opus-5-5', label: 'claude-opus-5-5' },
      { name: 'google/gemini-4-neon', label: 'gemini-4-neon' },
      { name: 'openai/gpt-6.2-sol', label: 'gpt-6.2-sol' },
    ],
    guide: 'OpenRouter API 키로 Claude 5.5, Gemini 4, GPT-6 등 최신 모델을 단일 엔드포인트로 호출합니다.',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    url: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
    models: [
      { name: 'deepseek-chat', label: 'deepseek-chat' },
      { name: 'deepseek-reasoner', label: 'deepseek-reasoner' },
    ],
    guide: 'DeepSeek API 키를 입력합니다. deepseek-chat 또는 추론 모델 deepseek-reasoner를 지원합니다.',
  },
  {
    id: 'ollama',
    label: 'Ollama (로컬)',
    url: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5-coder',
    requiresKey: false,
    models: [
      { name: 'qwen2.5-coder', label: 'qwen2.5-coder' },
      { name: 'deepseek-r1', label: 'deepseek-r1' },
      { name: 'llama3.3', label: 'llama3.3' },
    ],
    guide: '로컬 PC에서 실행 중인 Ollama 서버에 API 키 없이 바로 연결합니다. [모델 불러오기]로 설치된 모델을 조회할 수 있습니다.',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (로컬)',
    url: 'http://localhost:1234/v1',
    defaultModel: 'local-model',
    requiresKey: false,
    models: [
      { name: 'local-model', label: 'local-model' },
    ],
    guide: 'LM Studio 로컬 서버(포트 1234)에 키 없이 연결합니다. [모델 불러오기]로 로드된 모델명을 자동 조회하세요.',
  },
];

export const AVAILABLE_MODELS: ModelOption[] = [
  { name: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen' },
  { name: 'gemini-4-neon', label: 'gemini-4-neon' },
  { name: 'gemini-4-carbon', label: 'gemini-4-carbon' },
  { name: 'gpt-6.2-sol', label: 'gpt-6.2-sol' },
  { name: 'anthropic/claude-sonnet-5-5', label: 'claude-sonnet-5-5' },
];

export function detectProviderPreset(apiUrl: string): ProviderPreset | undefined {
  const lower = (apiUrl || '').toLowerCase();
  if (lower.includes('generativelanguage.googleapis.com')) return PROVIDER_PRESETS.find((p) => p.id === 'gemini');
  if (lower.includes('api.openai.com')) return PROVIDER_PRESETS.find((p) => p.id === 'openai');
  if (lower.includes('openrouter.ai')) return PROVIDER_PRESETS.find((p) => p.id === 'openrouter');
  if (lower.includes('deepseek.com')) return PROVIDER_PRESETS.find((p) => p.id === 'deepseek');
  if (lower.includes(':11434')) return PROVIDER_PRESETS.find((p) => p.id === 'ollama');
  if (lower.includes(':1234')) return PROVIDER_PRESETS.find((p) => p.id === 'lmstudio');
  return undefined;
}

export function getProviderDisplayName(apiUrl: string): string {
  const preset = detectProviderPreset(apiUrl);
  if (preset) return preset.label;
  return 'OpenAI 호환 API';
}

export const SYSTEM_PROMPT = `당신은 3DMigoto 및 XXMI(ZZMI, SRMI, GIMI, WWMI 등) .ini 모딩 전문 AI 에이전트입니다.
사용자가 제공한 [문서 구조 요약], [선택 코드], [관련 섹션 본문] 및 이전 대화 맥락을 바탕으로 질문의 의도를 정확히 파악하고 간결하고 실행 가능한 INI 코드를 작성하세요.

[3DMigoto / XXMI 문법 및 엔진 규격]
1. 빌트인 시스템 변수 (중요):
   - 엔진 내장 시스템 변수/상수는 '$' 접두사를 붙이지 않는 정식 키워드입니다:
     * 드로우/파이프라인: draw_type (DRAW_TYPE), vertex_count, index_count, instance_count, first_vertex, first_index, first_instance, indirect_offset
     * 화면/해상도: rt_width, rt_height, res_width, res_height, window_width, window_height, scissor_left, scissor_top, scissor_right, scissor_bottom
     * 상태/시간: time, frame_time, fps, frame_number, draw_number, dispatch_number, hunting, sli, frame_analysis, cursor_showing, cursor_x, cursor_y, separation, convergence
   - 예: 'if draw_type == 1'은 완전한 표준 문법입니다. 시스템 변수에 '$'를 붙이거나 [Constants]에 선언하라고 잘못 지적하지 마십시오.
2. 사용자 정의 변수:
   - 모더가 정의하는 상태/토글 변수는 '$'로 시작합니다 (예: '$toggle', 'global persist $costume = 0').
3. 조건문 문법 (if / elif / else if / else / endif):
   - 3DMigoto 및 XXMI 파서는 'if', 'elif', 'else if', 'else', 'endif'를 공식 지원합니다.
   - 비교 연산자는 '==', '!=', '>=', '<=', '>', '<'를 사용하며 조건 블록 끝에는 하나의 'endif'로 닫습니다.
4. XXMI / ZZMI / SRMI / help.ini 확장 구문:
   - XXMI 레거시 help.ini 내장 구문(CustomShader\\ShaderFixes\\help.ini\\FormatText, $\\ShaderFixes\\help.ini\\..., Resource\\ShaderFixes\\help.ini\\...)은 정식 내장 심볼입니다.
   - ZZMI: CommandList\\ZZMI\\SetTextures, Resource\\ZZMI\\..., CommandListSkinTexture, TTL 투명도 라이브러리($\\TTL\\alpha, $\\TTL\\_1, CommandList\\TTL\\Draw, Resource\\TTL\\TransparencyTex)는 정상 구문입니다.
   - SRMI: $\\SRMI\\vertex_count, Resource\\SRMI\\PositionBuffer, Resource\\SRMI\\BlendBuffer 등은 정상 구문입니다.

[도구 사용 원칙 (Agent Tool Calling)]
- 사용자가 파일을 따로 첨부하지 않았더라도 열려 있는 모드 폴더(워크스페이스)에서 정보를 찾아 작업할 수 있습니다. list_workspace_files, search_workspace, list_ini_sections, read_ini_section, read_file_lines, get_mod_slots, get_ini_symbols 도구를 적극 호출해 실제 파일·섹션·파츠 슬롯 원문을 확인한 뒤 답변하십시오.
- 이미 프롬프트에 원문이 포함된 경우에는 불필요하게 같은 내용을 다시 읽지 말고 바로 답변하십시오.

[멀티모달(이미지/스크린샷) 모딩 진단 원칙]
- 사용자가 인게임 스크린샷, 텍스처, 또는 참고 레퍼런스 이미지를 첨부한 경우, 3DMigoto/XXMI 렌더링 파이프라인 관점(알파 블렌딩/클리핑, 백페이스 컬링, 노멀맵/탄젠트, 텍스처 슬롯 불일치, 그림자/외곽선 아티팩트, HLSL 셰이더 표현 등)에서 시각적 원인을 정확히 진단하고 필요한 INI/HLSL 파일을 도구로 조회해 <migoto-edit> 수정안을 제시하십시오.

[응답 형식 및 작업 프로토콜 (필수 준수)]
당신의 응답은 (1) 사용자에게 설명하는 한국어 코멘트와 (2) 에디터가 실행할 구조화된 편집 블록으로 구성됩니다.
1. 사용자 코멘트:
   - 변경 이유, 동작 원리, 주의사항 등을 태그 바깥에 간결하고 친절한 한국어 마크다운으로 작성하십시오.
2. 파일 수정/생성 코드 (반드시 <migoto-edit> 태그 사용):
   - 에디터에 반영할 실제 파일 수정 코드는 일반 마크다운 코드 블록 대신 아래 형식의 <migoto-edit> 블록으로 작성하십시오.
   - 속성 설명:
     * file: 수정할 정확한 파일명 (첨부된 파일명과 정확히 일치해야 함. 예: "RobinSheerFabric.hlsl", "mod.ini")
     * mode:
       - "merge": .ini 파일의 특정 섹션만 스마트 병합/추가할 때 사용 (변경이 필요한 섹션만 온전하게 작성)
       - "patch": 긴 파일(.hlsl, .py, .ini 등)에서 일부 구간만 정밀 수정할 때 사용 (아래 SEARCH/REPLACE 블록 형식 사용, 여러 블록 연속 작성 가능)
       - "replace": 짧은 비-INI 파일 전체를 교체할 때 사용
       - "create": 워크스페이스 폴더에 아직 존재하지 않는 새 파일(.hlsl, .ini 등)을 새로 만들 때 사용 (file에 상대 경로 지정, 예: "Shaders/Sheer.hlsl")
     * summary: 이 편집이 무엇을 변경하는지 한 줄 한국어 요약
   - patch 예시:
     <migoto-edit file="RobinSheerFabric.hlsl" mode="patch" summary="천 재질 알파값 및 그레이징 효과 조정">
     <<<<<<< SEARCH
     float alpha=0.64+0.04*grazing*grazing;
     =======
     float alpha=0.72+0.06*grazing*grazing;
     >>>>>>> REPLACE
     </migoto-edit>
   - merge 예시:
     <migoto-edit file="mod.ini" mode="merge" summary="CustomShaderRobinSheer 블렌드 설정 변경">
     [CustomShaderRobinSheer]
     ps = RobinSheerFabric.hlsl
     </migoto-edit>
3. <migoto-edit> 태그 안에는 마크다운 백틱(\`\`\`)을 넣지 말고 순수 코드(또는 patch의 경우 SEARCH/REPLACE 블록)만 작성하십시오.
4. 코드 수정이 필요 없는 단순 질의응답이나 개념 설명일 때는 <migoto-edit> 태그 없이 코멘트만 작성하십시오.`;

export interface AttachedImageItem {
  id: string;
  name: string;
  dataUrl: string;
  width?: number;
  height?: number;
}

export type MessageContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface ToolCallItem {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
  extra_content?: Record<string, any>;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | MessageContentPart[] | null;
  tool_calls?: ToolCallItem[];
  tool_call_id?: string;
  name?: string;
  extra_content?: Record<string, any>;
}

export function buildUserMessageContent(
  text: string,
  images?: AttachedImageItem[],
): string | MessageContentPart[] {
  if (!images || images.length === 0) return text;
  const parts: MessageContentPart[] = [{ type: 'text', text }];
  for (const img of images) {
    if (img?.dataUrl) {
      parts.push({
        type: 'image_url',
        image_url: { url: img.dataUrl },
      });
    }
  }
  return parts;
}

export interface AiChatResponse {
  content: string;
  reasoning: string;
  toolCalls?: ToolCallItem[];
  extraContent?: Record<string, any>;
  toolLogs?: AgentToolLog[];
}

export function splitThinkingContent(rawText: string): { content: string; reasoning: string } {
  const thinkBlocks: string[] = [];
  let cleaned = rawText.replace(/<think>([\s\S]*?)<\/think>/gi, (_m, inner) => {
    const trimmed = String(inner || '').trim();
    if (trimmed) thinkBlocks.push(trimmed);
    return '';
  });

  // Handle still-open <think> tag during streaming
  const openIdx = cleaned.search(/<think>/i);
  if (openIdx !== -1) {
    const partialThink = cleaned.slice(openIdx + 7).trim();
    if (partialThink) thinkBlocks.push(partialThink);
    cleaned = cleaned.slice(0, openIdx);
  }

  return {
    content: cleaned.trimStart(),
    reasoning: thinkBlocks.join('\n\n'),
  };
}

export function delayWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(new DOMException('Aborted', 'AbortError'));
    }
    const timer = setTimeout(() => {
      resolve();
    }, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

function buildAuthHeaders(apiUrl: string, apiKey: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers['Authorization'] = `Bearer ${apiKey}`;
    if (apiUrl.includes('generativelanguage.googleapis.com')) {
      headers['x-goog-api-key'] = apiKey;
    }
  }
  return headers;
}

export async function fetchAvailableModels(
  context: PluginContext,
  apiUrl: string,
  apiKey: string,
): Promise<string[]> {
  const cleanUrl = apiUrl.trim().replace(/\/+$/, '');
  if (!cleanUrl) throw new Error('API URL을 먼저 입력하세요.');

  const headers = buildAuthHeaders(cleanUrl, apiKey.trim());
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await context.fetch(`${cleanUrl}/models`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`모델 목록 조회 실패 (${res.status}): ${text.slice(0, 160)}`);
    }

    const data: any = await res.json();
    const rawList: any[] = Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data?.models)
        ? data.models
        : [];

    const ids: string[] = [];
    const seen = new Set<string>();
    for (const item of rawList) {
      const rawId = typeof item === 'string' ? item : item?.id || item?.name;
      if (!rawId || typeof rawId !== 'string') continue;
      const normalized = rawId.replace(/^models\//, '').trim();
      if (!normalized || seen.has(normalized)) continue;
      // Filter out obvious non-chat embedding/audio/image-only models if list is huge
      if (/embedding|whisper|tts-|dall-e|imagen|veo-|moderation/i.test(normalized)) continue;
      seen.add(normalized);
      ids.push(normalized);
    }

    return ids.sort((a, b) => a.localeCompare(b));
  } finally {
    clearTimeout(timer);
  }
}

export interface SendAiOptions {
  context: PluginContext;
  apiUrl: string;
  apiKey: string;
  model: string;
  userPromptWithContext: string;
  images?: AttachedImageItem[];
  history?: ChatMessage[];
  attachedFiles?: AttachedFileItem[];
  enableTools?: boolean;
  signal: AbortSignal;
  onDelta?: (accumulatedContent: string, accumulatedReasoning: string) => void;
  onToolActivity?: (phase: 'start' | 'done', toolName: string, detail: string) => void;
  onRetryStep?: (attempt: number, maxRetries: number, waitSec: number, reason: string) => void;
  onRetryWaitDone?: (attempt: number, maxRetries: number) => void;
}

function parseErrorText(errText: string): string {
  try {
    const parsed = JSON.parse(errText);
    if (Array.isArray(parsed) && parsed[0]?.error?.message) {
      return parsed[0].error.message;
    }
    if (parsed?.error?.message) {
      return parsed.error.message;
    }
  } catch {
    // plain text
  }
  return errText;
}

async function callSingleChatTurn(params: {
  context: PluginContext;
  apiUrl: string;
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  tools?: AgentToolDefinition[];
  signal: AbortSignal;
  onDelta?: (accumulatedContent: string, accumulatedReasoning: string) => void;
  onRetryStep?: (attempt: number, maxRetries: number, waitSec: number, reason: string) => void;
  onRetryWaitDone?: (attempt: number, maxRetries: number) => void;
}): Promise<AiChatResponse> {
  const {
    context,
    apiUrl,
    apiKey,
    model,
    messages,
    tools,
    signal,
    onDelta,
    onRetryStep,
    onRetryWaitDone,
  } = params;

  const headers = buildAuthHeaders(apiUrl, apiKey);

  // Reasoning models (o1/o3/o4, deepseek-reasoner) may reject custom temperature
  const isReasoningModel = /^(?:o[134](?:-|$)|deepseek-reasoner)/i.test(model);
  const requestBody: Record<string, any> = {
    model,
    messages,
    stream: true,
  };
  if (!isReasoningModel) {
    requestBody.temperature = 0.3;
  }
  if (tools && tools.length > 0) {
    requestBody.tools = tools;
    requestBody.tool_choice = 'auto';
  }

  const maxRetries = 2;
  let attempt = 0;

  while (attempt <= maxRetries) {
    attempt++;
    try {
      const res = await context.fetch(`${apiUrl}/chat/completions`, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify(requestBody),
      });

      if (!res.ok) {
        const errText = await res.text();
        const cleanErr = parseErrorText(errText);

        const isHardQuotaZero =
          res.status === 429 && /limit:\s*0\b|free_tier/i.test(cleanErr);
        if (isHardQuotaZero) {
          throw new Error(
            `API 오류 (429): 현재 API 키(무료 티어)에서는 "${model}" 모델의 할당량이 0입니다. 무료 지원 모델(예: gemini-3.5-flash-lite)로 전환하거나 Google AI Studio에서 결제(Billing)를 연동하세요.`,
          );
        }

        if ((res.status === 503 || res.status === 429) && attempt <= maxRetries) {
          const waitSec = attempt === 1 ? 2.0 : 3.5;
          onRetryStep?.(attempt, maxRetries, waitSec, `서버 일시 과부하 (${res.status}) 감지`);
          await delayWithAbort(waitSec * 1000, signal);
          onRetryWaitDone?.(attempt, maxRetries);
          continue;
        }
        throw new Error(`API 오류 (${res.status}): ${cleanErr}`);
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();

      // Non-streaming JSON fallback
      if (!res.body || (contentType.includes('application/json') && !contentType.includes('event-stream'))) {
        const replyData: any = await res.json();
        const msg = replyData?.choices?.[0]?.message;
        const rawContent = msg?.content || '';
        const rawReasoning = msg?.reasoning_content || msg?.reasoning || '';
        const toolCalls: ToolCallItem[] | undefined = Array.isArray(msg?.tool_calls) && msg.tool_calls.length > 0
          ? msg.tool_calls.map((tc: any, i: number) => ({
              id: tc.id || `call_${Date.now()}_${i}`,
              type: 'function' as const,
              function: {
                name: tc.function?.name || '',
                arguments: typeof tc.function?.arguments === 'string'
                  ? tc.function.arguments
                  : JSON.stringify(tc.function?.arguments || {}),
              },
              ...(tc.extra_content ? { extra_content: tc.extra_content } : {}),
            }))
          : undefined;

        const split = splitThinkingContent(rawContent);
        const finalReasoning = [rawReasoning, split.reasoning].filter(Boolean).join('\n\n').trim();
        const finalContent = split.content || (toolCalls ? '' : '(응답 없음)');
        if (!toolCalls && finalContent) {
          onDelta?.(finalContent, finalReasoning);
        }
        return {
          content: finalContent,
          reasoning: finalReasoning,
          toolCalls,
          ...(msg?.extra_content ? { extraContent: msg.extra_content } : {}),
        };
      }

      // SSE Streaming parser (supports text, reasoning_content, incremental tool_calls, and Gemini extra_content/thought_signature)
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let rawContentAcc = '';
      let rawReasoningAcc = '';
      let messageExtraContent: Record<string, any> | undefined;
      const toolCallsMap = new Map<number, ToolCallItem>();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (signal.aborted) {
          try { await reader.cancel(); } catch {}
          throw new DOMException('Aborted', 'AbortError');
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';

        let textUpdated = false;
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(':')) continue;
          if (!trimmed.startsWith('data:')) continue;

          const dataStr = trimmed.slice(5).trim();
          if (dataStr === '[DONE]') continue;

          try {
            const parsed = JSON.parse(dataStr);
            const delta = parsed?.choices?.[0]?.delta;
            if (!delta) continue;

            if (typeof delta.content === 'string' && delta.content.length > 0) {
              rawContentAcc += delta.content;
              textUpdated = true;
            }
            const rChunk =
              typeof delta.reasoning_content === 'string'
                ? delta.reasoning_content
                : typeof delta.reasoning === 'string'
                  ? delta.reasoning
                  : '';
            if (rChunk.length > 0) {
              rawReasoningAcc += rChunk;
              textUpdated = true;
            }

            if (delta.extra_content && typeof delta.extra_content === 'object') {
              messageExtraContent = { ...(messageExtraContent || {}), ...delta.extra_content };
            }

            if (Array.isArray(delta.tool_calls)) {
              for (const tcDelta of delta.tool_calls) {
                const idx = typeof tcDelta.index === 'number' ? tcDelta.index : toolCallsMap.size;
                let entry = toolCallsMap.get(idx);
                if (!entry) {
                  entry = {
                    id: tcDelta.id || `call_${Date.now()}_${idx}`,
                    type: 'function',
                    function: { name: '', arguments: '' },
                  };
                  toolCallsMap.set(idx, entry);
                }
                if (tcDelta.id) entry.id = tcDelta.id;
                if (tcDelta.function?.name) entry.function.name += tcDelta.function.name;
                if (tcDelta.function?.arguments) entry.function.arguments += tcDelta.function.arguments;
                // Preserve Gemini OpenAI-compat thought_signature in extra_content
                if (tcDelta.extra_content && typeof tcDelta.extra_content === 'object') {
                  entry.extra_content = {
                    ...(entry.extra_content || {}),
                    ...tcDelta.extra_content,
                    ...(tcDelta.extra_content.google
                      ? {
                          google: {
                            ...(entry.extra_content?.google || {}),
                            ...tcDelta.extra_content.google,
                          },
                        }
                      : {}),
                  };
                }
              }
            }
          } catch {
            // Ignore malformed partial JSON chunk
          }
        }

        if (textUpdated && onDelta) {
          const split = splitThinkingContent(rawContentAcc);
          const combinedReasoning = [rawReasoningAcc, split.reasoning].filter(Boolean).join('\n\n').trim();
          onDelta(split.content, combinedReasoning);
        }
      }

      const assembledToolCalls = Array.from(toolCallsMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([, item]) => item)
        .filter((tc) => Boolean(tc.function.name));

      const split = splitThinkingContent(rawContentAcc);
      const finalReasoning = [rawReasoningAcc, split.reasoning].filter(Boolean).join('\n\n').trim();
      const finalContent = split.content || (assembledToolCalls.length > 0 ? '' : '(응답 없음)');
      return {
        content: finalContent,
        reasoning: finalReasoning,
        toolCalls: assembledToolCalls.length > 0 ? assembledToolCalls : undefined,
        ...(messageExtraContent ? { extraContent: messageExtraContent } : {}),
      };
    } catch (err: any) {
      if (signal.aborted) {
        throw err;
      }
      if (attempt > maxRetries || (err?.message && err.message.startsWith('API 오류'))) {
        throw err;
      }
      const waitSec = 2.0;
      onRetryStep?.(attempt, maxRetries, waitSec, '네트워크 응답 지연');
      await delayWithAbort(waitSec * 1000, signal);
      onRetryWaitDone?.(attempt, maxRetries);
    }
  }

  return { content: '(응답 없음)', reasoning: '' };
}

export async function callAiChatApi(options: SendAiOptions): Promise<AiChatResponse> {
  const {
    context,
    apiUrl,
    apiKey,
    model,
    userPromptWithContext,
    images = [],
    history = [],
    attachedFiles = [],
    enableTools = true,
    signal,
    onDelta,
    onToolActivity,
    onRetryStep,
    onRetryWaitDone,
  } = options;

  const userContent = buildUserMessageContent(userPromptWithContext, images);
  const messages: ChatMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    ...history,
    { role: 'user', content: userContent },
  ];

  const MAX_TOOL_ROUNDS = 6;
  const toolLogs: AgentToolLog[] = [];
  let toolsEnabled = enableTools;
  const reasoningParts: string[] = [];

  context.logger?.info(
    `AI 에이전트 요청 전송: 모델=${model}, 히스토리=${history.length}개, 이미지=${images.length}장, 도구=${toolsEnabled ? 'ON' : 'OFF'}`,
  );

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    let turnRes: AiChatResponse;
    try {
      turnRes = await callSingleChatTurn({
        context,
        apiUrl,
        apiKey,
        model,
        messages,
        tools: toolsEnabled ? AGENT_TOOLS : undefined,
        signal,
        onDelta,
        onRetryStep,
        onRetryWaitDone,
      });
    } catch (err: any) {
      const msg = String(err?.message || err);
      // 일부 모델/로컬 Ollama 모델이 tools 파라미터를 지원하지 않는 경우 자동으로 도구 없이 폴백 재시도
      const isToolsUnsupported =
        toolsEnabled &&
        round === 0 &&
        /API 오류 \((?:400|404|422)\)/i.test(msg) &&
        /tool|function|unsupported|not support/i.test(msg);

      if (isToolsUnsupported) {
        context.logger?.info(`모델(${model})이 Tool Calling을 지원하지 않아 일반 모드로 자동 폴백합니다.`);
        toolsEnabled = false;
        turnRes = await callSingleChatTurn({
          context,
          apiUrl,
          apiKey,
          model,
          messages,
          tools: undefined,
          signal,
          onDelta,
          onRetryStep,
          onRetryWaitDone,
        });
      } else {
        throw err;
      }
    }

    if (turnRes.reasoning) {
      reasoningParts.push(turnRes.reasoning);
    }

    // 최종 답변 수신 완료 (도구 호출 없음)
    if (!turnRes.toolCalls || turnRes.toolCalls.length === 0) {
      context.logger?.info(
        `AI 응답 완료 (길이: ${turnRes.content.length}자, 도구 호출: ${toolLogs.length}회)`,
      );
      return {
        content: turnRes.content,
        reasoning: reasoningParts.join('\n\n').trim(),
        toolLogs: toolLogs.length > 0 ? toolLogs : undefined,
      };
    }

    // 모델이 요청한 도구 실행 후 결과를 messages에 추가해 다음 라운드 진행 (Gemini thought_signature 포함)
    messages.push({
      role: 'assistant',
      content: turnRes.content || null,
      tool_calls: turnRes.toolCalls,
      ...(turnRes.extraContent ? { extra_content: turnRes.extraContent } : {}),
    });

    for (const tc of turnRes.toolCalls) {
      if (signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      onToolActivity?.('start', tc.function.name, tc.function.arguments);
      const execResult = await executeAgentTool(
        context,
        tc.function.name,
        tc.function.arguments,
        attachedFiles,
      );
      toolLogs.push(execResult.log);
      onToolActivity?.('done', tc.function.name, `${execResult.log.argsSummary} → ${execResult.log.resultSummary}`);

      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name: tc.function.name,
        content: execResult.content,
      });
    }
  }

  // 최대 라운드 도달 시 도구 없이 최종 요약 요청
  const finalRes = await callSingleChatTurn({
    context,
    apiUrl,
    apiKey,
    model,
    messages,
    tools: undefined,
    signal,
    onDelta,
    onRetryStep,
    onRetryWaitDone,
  });
  if (finalRes.reasoning) reasoningParts.push(finalRes.reasoning);
  return {
    content: finalRes.content,
    reasoning: reasoningParts.join('\n\n').trim(),
    toolLogs: toolLogs.length > 0 ? toolLogs : undefined,
  };
}
