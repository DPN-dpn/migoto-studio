import type { PluginContext } from '../../src/plugins/types.ts';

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

[중요 작성 규칙]
1. 파일 전체 코드를 처음부터 끝까지 반복 출력하지 마십시오.
2. 새로 생성하거나 수정할 특정 섹션([Constants], [KeyToggle], [TextureOverride...], [CommandList...], [Resource...] 등) 단위만 마크다운 \`\`\`ini 코드 \`\`\` 블록으로 작성하십시오.
3. 에디터가 해당 섹션만 찾아 Diff 리뷰 또는 제자리(in-place) 스마트 병합하므로, 변경이 필요한 섹션은 생략 없이 온전하게 작성해야 합니다.
4. 설명은 핵심 위주로 명확하고 간결하게 한국어로 작성하십시오.`;

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiChatResponse {
  content: string;
  reasoning: string;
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
  history?: ChatMessage[];
  signal: AbortSignal;
  onDelta?: (accumulatedContent: string, accumulatedReasoning: string) => void;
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

export async function callAiChatApi(options: SendAiOptions): Promise<AiChatResponse> {
  const {
    context,
    apiUrl,
    apiKey,
    model,
    userPromptWithContext,
    history = [],
    signal,
    onDelta,
    onRetryStep,
    onRetryWaitDone,
  } = options;

  const headers = buildAuthHeaders(apiUrl, apiKey);
  const messages: ChatMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    ...history,
    { role: 'user', content: userPromptWithContext },
  ];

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

  const maxRetries = 2;
  let attempt = 0;

  context.logger?.info(
    `AI 스트리밍 요청 전송: 모델=${model}, 히스토리=${history.length}개, 엔드포인트=${apiUrl}`,
  );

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

      // Non-streaming JSON fallback (for proxies/endpoints that ignore stream: true)
      if (!res.body || (contentType.includes('application/json') && !contentType.includes('event-stream'))) {
        const replyData: any = await res.json();
        const msg = replyData?.choices?.[0]?.message;
        const rawContent = msg?.content || '';
        const rawReasoning = msg?.reasoning_content || msg?.reasoning || '';
        const split = splitThinkingContent(rawContent);
        const finalReasoning = [rawReasoning, split.reasoning].filter(Boolean).join('\n\n').trim();
        const finalContent = split.content || '(응답 없음)';
        onDelta?.(finalContent, finalReasoning);
        context.logger?.info(`AI 응답 수신 완료 (JSON, 길이: ${finalContent.length}자)`);
        return { content: finalContent, reasoning: finalReasoning };
      }

      // SSE Streaming parser
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let rawContentAcc = '';
      let rawReasoningAcc = '';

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

        let updated = false;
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
              updated = true;
            }
            const rChunk =
              typeof delta.reasoning_content === 'string'
                ? delta.reasoning_content
                : typeof delta.reasoning === 'string'
                  ? delta.reasoning
                  : '';
            if (rChunk.length > 0) {
              rawReasoningAcc += rChunk;
              updated = true;
            }
          } catch {
            // Ignore malformed partial JSON chunk
          }
        }

        if (updated && onDelta) {
          const split = splitThinkingContent(rawContentAcc);
          const combinedReasoning = [rawReasoningAcc, split.reasoning].filter(Boolean).join('\n\n').trim();
          onDelta(split.content, combinedReasoning);
        }
      }

      const split = splitThinkingContent(rawContentAcc);
      const finalReasoning = [rawReasoningAcc, split.reasoning].filter(Boolean).join('\n\n').trim();
      const finalContent = split.content || '(응답 없음)';
      context.logger?.info(`AI 스트리밍 수신 완료 (길이: ${finalContent.length}자)`);
      return { content: finalContent, reasoning: finalReasoning };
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
