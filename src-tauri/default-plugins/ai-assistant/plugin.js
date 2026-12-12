//#region default-plugins/ai-assistant/icon.ts
var iconSvg = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3z"></path></svg>`;
//#endregion
//#region default-plugins/ai-assistant/context-builder.ts
var AI_TEMPLATES = [
	{
		label: "[분석] 문법 및 오류 분석",
		text: "현재 INI 파일의 문법적 오류나 권장되지 않는 작성 방식을 3DMigoto/XXMI(ZZMI·SRMI·help.ini 포함) 규격 기준으로 검사하고 개선안을 제시해 줘."
	},
	{
		label: "[수정] 선택한 코드 개선/설명",
		text: "에디터에서 선택한 코드의 동작을 설명하고, 버그나 개선할 점이 있다면 수정된 섹션 코드를 제안해 줘."
	},
	{
		label: "[생성] 토글 키 섹션 생성",
		text: "F1 키를 누르면 텍스처를 켜고 끄는 완전한 [KeyToggle] 및 관련 [Constants], [TextureOverride] 섹션을 만들어 줘."
	},
	{
		label: "[주석] 섹션 한글 상세 주석",
		text: "현재 파일의 각 섹션 위에 어떤 역할을 하는지 한국어로 상세한 주석을 달아줘."
	},
	{
		label: "[생성] 텍스처 오버라이드 기본형",
		text: "해시 값을 기반으로 텍스처를 교체하는 표준 [TextureOverride] 섹션 템플릿을 작성해 줘."
	},
	{
		label: "[생성] 상수 및 커맨드리스트 생성",
		text: "조건 분기 및 변수 제어를 위한 [Constants] 및 [CommandList] 섹션 예제를 만들어 줘."
	},
	{ label: "---" },
	{
		label: "[지우기] 대화 내역 초기화",
		isAction: true
	}
];
function detectCodeFenceLang(fileName) {
	const ext = (fileName.split(".").pop() || "").toLowerCase();
	if (ext === "hlsl" || ext === "fx" || ext === "fxh" || ext === "psh" || ext === "vsh") return "hlsl";
	if (ext === "py") return "python";
	if (ext === "json") return "json";
	if (ext === "js" || ext === "ts") return ext;
	if (ext === "ini" || ext === "cfg") return "ini";
	return ext || "text";
}
function buildDocumentOutline(context, fullText) {
	const doc = context.ini.parse(fullText);
	if (doc.sections.length === 0) return "";
	const outlineLines = [];
	outlineLines.push(`[문서 구조 요약 - 총 ${doc.sections.length}개 섹션 선언됨]`);
	for (const s of doc.sections) {
		const grp = context.ini.classifySection(s.name);
		const keyProp = s.properties["hash"] ? `hash=${s.properties["hash"]}` : s.properties["key"] ? `key=${s.properties["key"]}` : s.properties["type"] ? `type=${s.properties["type"]}` : "";
		outlineLines.push(`- [${s.name}] (${grp}${keyProp ? `, ${keyProp}` : ""}, 라인 ${s.startLine}~${s.endLine})`);
	}
	const constSecForVars = doc.getSection("Constants");
	const varNames = constSecForVars ? Object.keys(constSecForVars.variables) : [];
	if (varNames.length > 0) outlineLines.push(`- 선언된 전역 변수: ${varNames.slice(0, 12).join(", ")}${varNames.length > 12 ? " 외..." : ""}`);
	return outlineLines.join("\n");
}
function buildPromptContext(context, userPrompt, mode) {
	if (mode === "none") return {
		promptText: userPrompt,
		detail: "단독 질의 모드 (에디터 코드 제외)"
	};
	const currentFileName = context.workspace.getCurrentFile()?.name || "document.ini";
	const lang = detectCodeFenceLang(currentFileName);
	const fullText = context.editor.getText();
	const allLines = fullText.split("\n");
	const totalLines = allLines.length;
	const selectedText = (context.editor.getSelectedText?.() || "").trim();
	if (!fullText.trim()) return {
		promptText: `${userPrompt}\n\n[현재 열린 파일: ${currentFileName} (파일 내용이 비어 있습니다)]`,
		detail: `${currentFileName} (비어 있는 파일)`
	};
	if (mode === "selection") {
		if (selectedText) {
			const selLines = selectedText.split("\n").length;
			const outline = buildDocumentOutline(context, fullText);
			const parts = [`[현재 열린 파일: ${currentFileName} - 선택 코드 집중 컨텍스트]`];
			if (outline) parts.push(outline, "");
			parts.push(`[사용자가 에디터에서 선택한 코드 (${selLines}줄)]`, `\`\`\`${lang}`, selectedText, "```");
			return {
				promptText: `${userPrompt}\n\n${parts.join("\n")}`,
				detail: `${currentFileName} (선택 코드 ${selLines}줄 첨부)`
			};
		}
	}
	if (mode === "full") return {
		promptText: `${userPrompt}\n\n[현재 열린 파일: ${currentFileName} (전체 코드 ${totalLines}줄)]\n\`\`\`${lang}\n${fullText}\n\`\`\``,
		detail: `${currentFileName} (${totalLines}줄 전체 첨부)`
	};
	const doc = context.ini.parse(fullText);
	const cursorLine = context.editor.getCursor()?.lineNumber || 1;
	const fallbackNote = mode === "selection" ? "선택 영역 없음 → " : "";
	if (doc.sections.length === 0 || totalLines <= 120) {
		if (totalLines <= 160) return {
			promptText: `${userPrompt}\n\n[현재 열린 파일: ${currentFileName} (${totalLines}줄 전체 첨부)]\n\`\`\`${lang}\n${fullText}\n\`\`\`${selectedText ? `\n\n[사용자가 에디터에서 선택한 코드]\n\`\`\`${lang}\n${selectedText}\n\`\`\`` : ""}`,
			detail: `${fallbackNote}${currentFileName} (${totalLines}줄 전체 첨부${selectedText ? " + 선택 영역" : ""})`
		};
		const startIdx = Math.max(0, cursorLine - 61);
		const endIdx = Math.min(totalLines, cursorLine + 60);
		const snippet = allLines.slice(startIdx, endIdx).join("\n");
		const selBlock = selectedText ? `\n\n[사용자가 에디터에서 선택한 코드]\n\`\`\`${lang}\n${selectedText}\n\`\`\`` : "";
		return {
			promptText: `${userPrompt}\n\n[현재 열린 파일: ${currentFileName} (총 ${totalLines}줄 중 커서 주변 ${startIdx + 1}~${endIdx}줄 발췌)]\n\`\`\`${lang}\n${snippet}\n\`\`\`${selBlock}`,
			detail: `${fallbackNote}${currentFileName} (커서 주변 ${startIdx + 1}~${endIdx}줄 / 총 ${totalLines}줄 발췌)`
		};
	}
	const cursorSection = doc.sections.find((s) => cursorLine >= s.startLine && cursorLine <= s.endLine);
	const lowerPrompt = userPrompt.toLowerCase();
	const matchedSections = [];
	for (const s of doc.sections) {
		if (cursorSection && s.name === cursorSection.name) continue;
		const lowerName = s.name.toLowerCase();
		const hasNameMatch = lowerPrompt.includes(lowerName);
		const hasPartMatch = (lowerPrompt.includes("hair") || lowerPrompt.includes("헤어")) && lowerName.includes("hair") || (lowerPrompt.includes("face") || lowerPrompt.includes("얼굴")) && lowerName.includes("face") || (lowerPrompt.includes("body") || lowerPrompt.includes("바디") || lowerPrompt.includes("몸")) && lowerName.includes("body") || (lowerPrompt.includes("skirt") || lowerPrompt.includes("치마")) && lowerName.includes("skirt") || (lowerPrompt.includes("dress") || lowerPrompt.includes("드레스") || lowerPrompt.includes("옷")) && (lowerName.includes("dress") || lowerName.includes("body")) || (lowerPrompt.includes("toggle") || lowerPrompt.includes("토글") || lowerPrompt.includes("키")) && (lowerName.startsWith("key") || lowerName.startsWith("constants")) || (lowerPrompt.includes("command") || lowerPrompt.includes("커맨드")) && lowerName.startsWith("commandlist");
		if (hasNameMatch || hasPartMatch) {
			matchedSections.push(s);
			if (matchedSections.length >= 3) break;
		}
	}
	if (lowerPrompt.includes("토글") || lowerPrompt.includes("toggle") || lowerPrompt.includes("키") || lowerPrompt.includes("key") || lowerPrompt.includes("변수") || lowerPrompt.includes("$")) {
		const constSec = doc.getSection("Constants");
		if (constSec && constSec !== cursorSection && !matchedSections.includes(constSec)) matchedSections.unshift(constSec);
	}
	const outlineText = buildDocumentOutline(context, fullText);
	const excerptBlocks = [];
	if (selectedText) excerptBlocks.push(`; [사용자가 에디터에서 선택한 코드]\n${selectedText}`);
	if (cursorSection) excerptBlocks.push(`; [현재 에디터 커서 위치 섹션 (${cursorSection.name})]\n${cursorSection.fullText}`);
	for (const ms of matchedSections) excerptBlocks.push(`; [질문과 연관된 참고 섹션 (${ms.name})]\n${ms.fullText}`);
	if (excerptBlocks.length === 0 && doc.sections.length > 0) {
		const firstSec = doc.sections[0];
		excerptBlocks.push(`; [파일 첫 번째 섹션 (${firstSec.name})]\n${firstSec.fullText}`);
	}
	const smartContextBody = [
		`[현재 열린 파일: ${currentFileName} - 스마트 요약 및 발췌 컨텍스트]`,
		outlineText,
		"",
		"[수정 및 질문과 관련된 주요 섹션 본문 발췌]",
		excerptBlocks.join("\n\n")
	].join("\n");
	const sentLines = smartContextBody.split("\n").length;
	const savingsPercent = totalLines > 0 ? Math.max(0, Math.round((totalLines - sentLines) / totalLines * 100)) : 0;
	const targetNames = [];
	if (selectedText) targetNames.push(`선택:${selectedText.split("\n").length}줄`);
	if (cursorSection) targetNames.push(`커서:[${cursorSection.name}]`);
	matchedSections.forEach((m) => targetNames.push(`연관:[${m.name}]`));
	const detail = `${fallbackNote}${currentFileName} (스마트 발췌: ${sentLines}줄 전달, 원본 ${totalLines}줄 대비 ${savingsPercent}% 토큰 절감, ${targetNames.join(", ") || "개요 전송"})`;
	return {
		promptText: `${userPrompt}\n\n${smartContextBody}`,
		detail
	};
}
//#endregion
//#region default-plugins/ai-assistant/api.ts
var PROVIDER_PRESETS = [
	{
		id: "gemini",
		label: "Google Gemini",
		url: "https://generativelanguage.googleapis.com/v1beta/openai",
		defaultModel: "gemini-4-hydrogen",
		requiresKey: true,
		models: [
			{
				name: "gemini-4-hydrogen",
				label: "gemini-4-hydrogen"
			},
			{
				name: "gemini-4-neon",
				label: "gemini-4-neon"
			},
			{
				name: "gemini-4-carbon",
				label: "gemini-4-carbon"
			},
			{
				name: "gemini-3.5-flash-lite",
				label: "gemini-3.5-flash-lite"
			}
		],
		guide: "Google AI Studio API 키를 입력합니다. Gemini 4 라인업(hydrogen / neon / carbon) 및 경량 모델(gemini-3.5-flash-lite)을 지원합니다."
	},
	{
		id: "openai",
		label: "OpenAI",
		url: "https://api.openai.com/v1",
		defaultModel: "gpt-6.2-sol",
		requiresKey: true,
		models: [
			{
				name: "gpt-6.2-sol",
				label: "gpt-6.2-sol"
			},
			{
				name: "gpt-6.3-astra",
				label: "gpt-6.3-astra"
			},
			{
				name: "gpt-6.1-terra",
				label: "gpt-6.1-terra"
			},
			{
				name: "gpt-6-luna",
				label: "gpt-6-luna"
			}
		],
		guide: "platform.openai.com API 키를 입력합니다. GPT-6 라인업(gpt-6.2-sol / gpt-6.3-astra / gpt-6.1-terra 등)을 사용할 수 있습니다."
	},
	{
		id: "openrouter",
		label: "OpenRouter",
		url: "https://openrouter.ai/api/v1",
		defaultModel: "anthropic/claude-sonnet-5-5",
		requiresKey: true,
		models: [
			{
				name: "anthropic/claude-sonnet-5-5",
				label: "claude-sonnet-5-5"
			},
			{
				name: "anthropic/claude-opus-5-5",
				label: "claude-opus-5-5"
			},
			{
				name: "google/gemini-4-neon",
				label: "gemini-4-neon"
			},
			{
				name: "openai/gpt-6.2-sol",
				label: "gpt-6.2-sol"
			}
		],
		guide: "OpenRouter API 키로 Claude 5.5, Gemini 4, GPT-6 등 최신 모델을 단일 엔드포인트로 호출합니다."
	},
	{
		id: "deepseek",
		label: "DeepSeek",
		url: "https://api.deepseek.com/v1",
		defaultModel: "deepseek-chat",
		requiresKey: true,
		models: [{
			name: "deepseek-chat",
			label: "deepseek-chat"
		}, {
			name: "deepseek-reasoner",
			label: "deepseek-reasoner"
		}],
		guide: "DeepSeek API 키를 입력합니다. deepseek-chat 또는 추론 모델 deepseek-reasoner를 지원합니다."
	},
	{
		id: "ollama",
		label: "Ollama (로컬)",
		url: "http://localhost:11434/v1",
		defaultModel: "qwen2.5-coder",
		requiresKey: false,
		models: [
			{
				name: "qwen2.5-coder",
				label: "qwen2.5-coder"
			},
			{
				name: "deepseek-r1",
				label: "deepseek-r1"
			},
			{
				name: "llama3.3",
				label: "llama3.3"
			}
		],
		guide: "로컬 PC에서 실행 중인 Ollama 서버에 API 키 없이 바로 연결합니다. [모델 불러오기]로 설치된 모델을 조회할 수 있습니다."
	},
	{
		id: "lmstudio",
		label: "LM Studio (로컬)",
		url: "http://localhost:1234/v1",
		defaultModel: "local-model",
		requiresKey: false,
		models: [{
			name: "local-model",
			label: "local-model"
		}],
		guide: "LM Studio 로컬 서버(포트 1234)에 키 없이 연결합니다. [모델 불러오기]로 로드된 모델명을 자동 조회하세요."
	}
];
var AVAILABLE_MODELS = [
	{
		name: "gemini-4-hydrogen",
		label: "gemini-4-hydrogen"
	},
	{
		name: "gemini-4-neon",
		label: "gemini-4-neon"
	},
	{
		name: "gemini-4-carbon",
		label: "gemini-4-carbon"
	},
	{
		name: "gpt-6.2-sol",
		label: "gpt-6.2-sol"
	},
	{
		name: "anthropic/claude-sonnet-5-5",
		label: "claude-sonnet-5-5"
	}
];
function detectProviderPreset(apiUrl) {
	const lower = (apiUrl || "").toLowerCase();
	if (lower.includes("generativelanguage.googleapis.com")) return PROVIDER_PRESETS.find((p) => p.id === "gemini");
	if (lower.includes("api.openai.com")) return PROVIDER_PRESETS.find((p) => p.id === "openai");
	if (lower.includes("openrouter.ai")) return PROVIDER_PRESETS.find((p) => p.id === "openrouter");
	if (lower.includes("deepseek.com")) return PROVIDER_PRESETS.find((p) => p.id === "deepseek");
	if (lower.includes(":11434")) return PROVIDER_PRESETS.find((p) => p.id === "ollama");
	if (lower.includes(":1234")) return PROVIDER_PRESETS.find((p) => p.id === "lmstudio");
}
function getProviderDisplayName(apiUrl) {
	const preset = detectProviderPreset(apiUrl);
	if (preset) return preset.label;
	return "OpenAI 호환 API";
}
var SYSTEM_PROMPT = `당신은 3DMigoto 및 XXMI(ZZMI, SRMI, GIMI, WWMI 등) .ini 모딩 전문 AI 에이전트입니다.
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
function splitThinkingContent(rawText) {
	const thinkBlocks = [];
	let cleaned = rawText.replace(/<think>([\s\S]*?)<\/think>/gi, (_m, inner) => {
		const trimmed = String(inner || "").trim();
		if (trimmed) thinkBlocks.push(trimmed);
		return "";
	});
	const openIdx = cleaned.search(/<think>/i);
	if (openIdx !== -1) {
		const partialThink = cleaned.slice(openIdx + 7).trim();
		if (partialThink) thinkBlocks.push(partialThink);
		cleaned = cleaned.slice(0, openIdx);
	}
	return {
		content: cleaned.trimStart(),
		reasoning: thinkBlocks.join("\n\n")
	};
}
function delayWithAbort(ms, signal) {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
		const timer = setTimeout(() => {
			resolve();
		}, ms);
		signal?.addEventListener("abort", () => {
			clearTimeout(timer);
			reject(new DOMException("Aborted", "AbortError"));
		}, { once: true });
	});
}
function buildAuthHeaders(apiUrl, apiKey) {
	const headers = { "Content-Type": "application/json" };
	if (apiKey) {
		headers["Authorization"] = `Bearer ${apiKey}`;
		if (apiUrl.includes("generativelanguage.googleapis.com")) headers["x-goog-api-key"] = apiKey;
	}
	return headers;
}
async function fetchAvailableModels(context, apiUrl, apiKey) {
	const cleanUrl = apiUrl.trim().replace(/\/+$/, "");
	if (!cleanUrl) throw new Error("API URL을 먼저 입력하세요.");
	const headers = buildAuthHeaders(cleanUrl, apiKey.trim());
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 15e3);
	try {
		const res = await context.fetch(`${cleanUrl}/models`, {
			method: "GET",
			headers,
			signal: controller.signal
		});
		if (!res.ok) {
			const text = await res.text().catch(() => "");
			throw new Error(`모델 목록 조회 실패 (${res.status}): ${text.slice(0, 160)}`);
		}
		const data = await res.json();
		const rawList = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
		const ids = [];
		const seen = /* @__PURE__ */ new Set();
		for (const item of rawList) {
			const rawId = typeof item === "string" ? item : item?.id || item?.name;
			if (!rawId || typeof rawId !== "string") continue;
			const normalized = rawId.replace(/^models\//, "").trim();
			if (!normalized || seen.has(normalized)) continue;
			if (/embedding|whisper|tts-|dall-e|imagen|veo-|moderation/i.test(normalized)) continue;
			seen.add(normalized);
			ids.push(normalized);
		}
		return ids.sort((a, b) => a.localeCompare(b));
	} finally {
		clearTimeout(timer);
	}
}
function parseErrorText(errText) {
	try {
		const parsed = JSON.parse(errText);
		if (Array.isArray(parsed) && parsed[0]?.error?.message) return parsed[0].error.message;
		if (parsed?.error?.message) return parsed.error.message;
	} catch {}
	return errText;
}
async function callAiChatApi(options) {
	const { context, apiUrl, apiKey, model, userPromptWithContext, history = [], signal, onDelta, onRetryStep, onRetryWaitDone } = options;
	const headers = buildAuthHeaders(apiUrl, apiKey);
	const messages = [
		{
			role: "system",
			content: SYSTEM_PROMPT
		},
		...history,
		{
			role: "user",
			content: userPromptWithContext
		}
	];
	const isReasoningModel = /^(?:o[134](?:-|$)|deepseek-reasoner)/i.test(model);
	const requestBody = {
		model,
		messages,
		stream: true
	};
	if (!isReasoningModel) requestBody.temperature = .3;
	const maxRetries = 2;
	let attempt = 0;
	context.logger?.info(`AI 스트리밍 요청 전송: 모델=${model}, 히스토리=${history.length}개, 엔드포인트=${apiUrl}`);
	while (attempt <= maxRetries) {
		attempt++;
		try {
			const res = await context.fetch(`${apiUrl}/chat/completions`, {
				method: "POST",
				headers,
				signal,
				body: JSON.stringify(requestBody)
			});
			if (!res.ok) {
				const cleanErr = parseErrorText(await res.text());
				if (res.status === 429 && /limit:\s*0\b|free_tier/i.test(cleanErr)) throw new Error(`API 오류 (429): 현재 API 키(무료 티어)에서는 "${model}" 모델의 할당량이 0입니다. 무료 지원 모델(예: gemini-3.5-flash-lite)로 전환하거나 Google AI Studio에서 결제(Billing)를 연동하세요.`);
				if ((res.status === 503 || res.status === 429) && attempt <= maxRetries) {
					const waitSec = attempt === 1 ? 2 : 3.5;
					onRetryStep?.(attempt, maxRetries, waitSec, `서버 일시 과부하 (${res.status}) 감지`);
					await delayWithAbort(waitSec * 1e3, signal);
					onRetryWaitDone?.(attempt, maxRetries);
					continue;
				}
				throw new Error(`API 오류 (${res.status}): ${cleanErr}`);
			}
			const contentType = (res.headers.get("content-type") || "").toLowerCase();
			if (!res.body || contentType.includes("application/json") && !contentType.includes("event-stream")) {
				const msg = (await res.json())?.choices?.[0]?.message;
				const rawContent = msg?.content || "";
				const rawReasoning = msg?.reasoning_content || msg?.reasoning || "";
				const split = splitThinkingContent(rawContent);
				const finalReasoning = [rawReasoning, split.reasoning].filter(Boolean).join("\n\n").trim();
				const finalContent = split.content || "(응답 없음)";
				onDelta?.(finalContent, finalReasoning);
				context.logger?.info(`AI 응답 수신 완료 (JSON, 길이: ${finalContent.length}자)`);
				return {
					content: finalContent,
					reasoning: finalReasoning
				};
			}
			const reader = res.body.getReader();
			const decoder = new TextDecoder("utf-8");
			let buffer = "";
			let rawContentAcc = "";
			let rawReasoningAcc = "";
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				if (signal.aborted) {
					try {
						await reader.cancel();
					} catch {}
					throw new DOMException("Aborted", "AbortError");
				}
				buffer += decoder.decode(value, { stream: true });
				const lines = buffer.split(/\r?\n/);
				buffer = lines.pop() ?? "";
				let updated = false;
				for (const line of lines) {
					const trimmed = line.trim();
					if (!trimmed || trimmed.startsWith(":")) continue;
					if (!trimmed.startsWith("data:")) continue;
					const dataStr = trimmed.slice(5).trim();
					if (dataStr === "[DONE]") continue;
					try {
						const delta = JSON.parse(dataStr)?.choices?.[0]?.delta;
						if (!delta) continue;
						if (typeof delta.content === "string" && delta.content.length > 0) {
							rawContentAcc += delta.content;
							updated = true;
						}
						const rChunk = typeof delta.reasoning_content === "string" ? delta.reasoning_content : typeof delta.reasoning === "string" ? delta.reasoning : "";
						if (rChunk.length > 0) {
							rawReasoningAcc += rChunk;
							updated = true;
						}
					} catch {}
				}
				if (updated && onDelta) {
					const split = splitThinkingContent(rawContentAcc);
					const combinedReasoning = [rawReasoningAcc, split.reasoning].filter(Boolean).join("\n\n").trim();
					onDelta(split.content, combinedReasoning);
				}
			}
			const split = splitThinkingContent(rawContentAcc);
			const finalReasoning = [rawReasoningAcc, split.reasoning].filter(Boolean).join("\n\n").trim();
			const finalContent = split.content || "(응답 없음)";
			context.logger?.info(`AI 스트리밍 수신 완료 (길이: ${finalContent.length}자)`);
			return {
				content: finalContent,
				reasoning: finalReasoning
			};
		} catch (err) {
			if (signal.aborted) throw err;
			if (attempt > maxRetries || err?.message && err.message.startsWith("API 오류")) throw err;
			const waitSec = 2;
			onRetryStep?.(attempt, maxRetries, waitSec, "네트워크 응답 지연");
			await delayWithAbort(waitSec * 1e3, signal);
			onRetryWaitDone?.(attempt, maxRetries);
		}
	}
	return {
		content: "(응답 없음)",
		reasoning: ""
	};
}
//#endregion
//#region default-plugins/ai-assistant/settings-view.ts
function createSettingsPane(context, options) {
	const settingsPane = document.createElement("div");
	settingsPane.className = "ai-pane ai-settings-view";
	settingsPane.hidden = true;
	const notifyChange = () => {
		options?.onConfigChange?.();
	};
	let fetchedModels = (() => {
		const saved = context.storage.get("fetched_models", []);
		return Array.isArray(saved) ? saved : [];
	})();
	const urlInput = context.ui.createInput({
		label: "API URL:",
		placeholder: "https://generativelanguage.googleapis.com/v1beta/openai",
		value: context.storage.get("api_url", "https://generativelanguage.googleapis.com/v1beta/openai"),
		onInput: (v) => {
			context.storage.set("api_url", v.trim());
			renderChips();
			updateGuide();
			notifyChange();
		}
	});
	const keyRow = document.createElement("div");
	keyRow.className = "form-row";
	const keyLabel = document.createElement("label");
	keyLabel.textContent = "API Key:";
	const keyWrap = document.createElement("div");
	keyWrap.className = "ai-key-input-wrap";
	const keyInput = document.createElement("input");
	keyInput.type = "password";
	keyInput.className = "plugin-input ai-key-input";
	keyInput.placeholder = "API 키 입력 (Ollama / LM Studio는 비워둠)";
	keyInput.value = context.storage.get("api_key", "");
	keyInput.oninput = () => {
		context.storage.set("api_key", keyInput.value.trim());
		notifyChange();
	};
	const eyeBtn = document.createElement("button");
	eyeBtn.type = "button";
	eyeBtn.className = "ai-eye-btn";
	eyeBtn.title = "API 키 보기/숨기기";
	eyeBtn.setAttribute("aria-label", "API 키 보기/숨기기");
	const eyeSvg = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`;
	const eyeOffSvg = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>`;
	eyeBtn.innerHTML = eyeSvg;
	let isKeyVisible = false;
	eyeBtn.onclick = () => {
		isKeyVisible = !isKeyVisible;
		keyInput.type = isKeyVisible ? "text" : "password";
		eyeBtn.innerHTML = isKeyVisible ? eyeOffSvg : eyeSvg;
	};
	keyWrap.append(keyInput, eyeBtn);
	keyRow.append(keyLabel, keyWrap);
	let initialModel = context.storage.get("model", "gemini-4-hydrogen").trim();
	if (!initialModel) {
		initialModel = "gemini-4-hydrogen";
		context.storage.set("model", initialModel);
	}
	const modelInput = context.ui.createInput({
		label: "모델명:",
		placeholder: "gemini-4-hydrogen, gpt-6.2-sol 등",
		value: initialModel,
		onInput: (v) => {
			context.storage.set("model", v.trim());
			renderChips();
			notifyChange();
		}
	});
	const fetchRow = document.createElement("div");
	fetchRow.className = "ai-models-fetch-row";
	const fetchBtn = context.ui.createButton({
		text: "모델 목록 불러오기",
		variant: "small",
		onClick: async () => {
			const apiUrl = (context.storage.get("api_url") || "").trim();
			const apiKey = (context.storage.get("api_key") || "").trim();
			fetchBtn.disabled = true;
			fetchBtn.textContent = "조회 중...";
			try {
				const models = await fetchAvailableModels(context, apiUrl, apiKey);
				if (models.length === 0) context.ui.showToast("조회된 모델이 없습니다. API URL과 키를 확인하세요.", "warn");
				else {
					fetchedModels = models;
					context.storage.set("fetched_models", models);
					renderFetchedDropdown();
					renderChips();
					notifyChange();
					context.ui.showToast(`${models.length}개 모델을 불러왔습니다.`, "info");
				}
			} catch (err) {
				context.ui.showToast(err?.message || "모델 목록을 불러오지 못했습니다.", "error");
			} finally {
				fetchBtn.disabled = false;
				fetchBtn.textContent = "모델 목록 불러오기";
			}
		}
	});
	const fetchedSelect = document.createElement("select");
	fetchedSelect.className = "ai-fetched-model-select";
	fetchedSelect.hidden = fetchedModels.length === 0;
	fetchedSelect.onchange = () => {
		const val = fetchedSelect.value;
		if (val) {
			modelInput.setValue(val);
			context.storage.set("model", val);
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
		const placeholderOpt = document.createElement("option");
		placeholderOpt.value = "";
		placeholderOpt.textContent = `조회된 모델 선택 (${fetchedModels.length}개)`;
		fetchedSelect.append(placeholderOpt);
		const current = context.storage.get("model", "").trim();
		for (const id of fetchedModels) {
			const opt = document.createElement("option");
			opt.value = id;
			opt.textContent = id;
			if (id === current) opt.selected = true;
			fetchedSelect.append(opt);
		}
	};
	fetchRow.append(fetchBtn, fetchedSelect);
	const modelChipsWrap = document.createElement("div");
	modelChipsWrap.className = "ai-model-chips";
	const getRecommendedModels = () => {
		const preset = detectProviderPreset((context.storage.get("api_url") || "").trim());
		return preset ? preset.models : AVAILABLE_MODELS;
	};
	const renderChips = () => {
		modelChipsWrap.replaceChildren();
		const current = context.storage.get("model", "gemini-4-hydrogen").trim();
		const list = getRecommendedModels();
		for (const m of list) {
			const chip = document.createElement("button");
			chip.type = "button";
			chip.className = `ai-model-chip${current === m.name ? " active" : ""}`;
			chip.textContent = m.label;
			chip.title = m.name;
			chip.onclick = () => {
				modelInput.setValue(m.name);
				context.storage.set("model", m.name);
				renderChips();
				renderFetchedDropdown();
				notifyChange();
			};
			modelChipsWrap.append(chip);
		}
	};
	renderFetchedDropdown();
	renderChips();
	const presetRow = document.createElement("div");
	presetRow.className = "ai-quick-actions";
	for (const preset of PROVIDER_PRESETS) {
		const btn = context.ui.createButton({
			text: preset.label,
			variant: "small",
			onClick: () => {
				urlInput.setValue(preset.url);
				modelInput.setValue(preset.defaultModel);
				context.storage.set("api_url", preset.url);
				context.storage.set("model", preset.defaultModel);
				fetchedModels = [];
				context.storage.set("fetched_models", []);
				renderFetchedDropdown();
				renderChips();
				updateGuide();
				notifyChange();
				const keyHint = preset.requiresKey ? " API Key를 입력하세요." : " (API Key 없이 사용 가능)";
				context.ui.showToast(`${preset.label} 설정이 적용되었습니다.${keyHint}`, "info");
			}
		});
		presetRow.append(btn);
	}
	const presetCard = context.ui.createCard({
		title: "빠른 프로바이더 설정",
		content: [presetRow]
	});
	const configCard = context.ui.createCard({
		title: "연결 정보 및 모델",
		content: [
			urlInput.row,
			keyRow,
			modelInput.row,
			fetchRow,
			modelChipsWrap
		]
	});
	const guideDiv = document.createElement("div");
	guideDiv.style.cssText = "font-size: 11px; color: var(--fg-dim); line-height: 1.55;";
	const updateGuide = () => {
		const preset = detectProviderPreset((context.storage.get("api_url") || "").trim());
		guideDiv.replaceChildren();
		if (preset) {
			const p1 = document.createElement("div");
			p1.textContent = `• ${preset.label}: ${preset.guide}`;
			guideDiv.append(p1);
		}
		const p2 = document.createElement("div");
		p2.textContent = "• [모델 목록 불러오기] 버튼으로 현재 엔드포인트(/models)에서 지원하는 최신 모델을 바로 조회할 수 있습니다.";
		const p3 = document.createElement("div");
		p3.textContent = "• Diff 리뷰 및 스마트 적용은 에디터 메모리만 수정하며, 파일 저장은 Ctrl+S로 직접 확정합니다.";
		guideDiv.append(p2, p3);
	};
	updateGuide();
	const guideCard = context.ui.createCard({
		title: "환경 및 모델 안내",
		content: [guideDiv]
	});
	settingsPane.append(presetCard, configCard, guideCard);
	const getKnownModels = () => {
		const result = [];
		const seen = /* @__PURE__ */ new Set();
		const add = (m) => {
			const clean = m.trim();
			if (!clean || seen.has(clean)) return;
			seen.add(clean);
			result.push(clean);
		};
		add(context.storage.get("model", "gemini-4-hydrogen").trim());
		for (const m of getRecommendedModels()) add(m.name);
		for (const m of fetchedModels.slice(0, 30)) add(m);
		return result;
	};
	return {
		pane: settingsPane,
		renderChips,
		setModel: (modelName) => {
			modelInput.setValue(modelName);
			context.storage.set("model", modelName);
			renderChips();
			renderFetchedDropdown();
			notifyChange();
		},
		getKnownModels
	};
}
//#endregion
//#region default-plugins/ai-assistant/status-card.ts
function createStatusCard(options) {
	const statusCard = document.createElement("div");
	statusCard.className = "ai-status-card";
	const statusHeader = document.createElement("div");
	statusHeader.className = "ai-status-header";
	const statusHeaderLeft = document.createElement("div");
	statusHeaderLeft.className = "ai-status-header-left";
	const spinner = document.createElement("span");
	spinner.className = "ai-status-spinner";
	const statusTitle = document.createElement("span");
	statusTitle.className = "ai-status-title";
	statusTitle.textContent = "요청 처리 준비 중...";
	statusHeaderLeft.append(spinner, statusTitle);
	const timerEl = document.createElement("span");
	timerEl.className = "ai-status-timer";
	timerEl.textContent = "0.0s";
	statusHeader.append(statusHeaderLeft, timerEl);
	const stepsContainer = document.createElement("div");
	stepsContainer.className = "ai-status-steps";
	const statusActions = document.createElement("div");
	statusActions.className = "ai-status-actions";
	const statusInfo = document.createElement("span");
	statusInfo.className = "ai-status-info";
	const abortBtn = document.createElement("button");
	abortBtn.className = "small-btn ai-status-abort-btn";
	abortBtn.textContent = "요청 중단";
	abortBtn.onclick = () => {
		options.onAbort();
	};
	statusActions.append(statusInfo, abortBtn);
	statusCard.append(statusHeader, stepsContainer, statusActions);
	const startTime = Date.now();
	const timerInterval = setInterval(() => {
		const elapsed = ((Date.now() - startTime) / 1e3).toFixed(1);
		timerEl.textContent = `${elapsed}s`;
	}, 100);
	const stepElements = [
		{
			id: "ctx",
			title: "에디터 컨텍스트 및 질의 분석"
		},
		{
			id: "conn",
			title: "AI 모델 엔드포인트 연결"
		},
		{
			id: "gen",
			title: "답변 생성 및 코드 스트리밍"
		},
		{
			id: "render",
			title: "마크다운 및 Diff 렌더링"
		}
	].map((step) => {
		const el = document.createElement("div");
		el.className = "ai-step-item pending";
		el.innerHTML = `
      <span class="ai-step-icon"></span>
      <div class="ai-step-text-wrap">
        <span class="ai-step-title">${step.title}</span>
        <span class="ai-step-detail"></span>
      </div>
    `;
		stepsContainer.append(el);
		return el;
	});
	const updateStep = (index, state, title, detail) => {
		const el = stepElements[index];
		if (!el) return;
		el.className = `ai-step-item ${state}`;
		if (title) {
			const tEl = el.querySelector(".ai-step-title");
			if (tEl) tEl.textContent = title;
		}
		if (detail !== void 0) {
			const dEl = el.querySelector(".ai-step-detail");
			if (dEl) dEl.textContent = detail;
		}
	};
	const stopTimer = () => {
		clearInterval(timerInterval);
		return ((Date.now() - startTime) / 1e3).toFixed(1);
	};
	const hideSpinnerAndAbort = () => {
		spinner.style.display = "none";
		abortBtn.style.display = "none";
	};
	const setStatusTitle = (title, color) => {
		statusTitle.textContent = title;
		if (color) statusTitle.style.color = color;
	};
	const setProviderInfo = (info) => {
		statusInfo.textContent = info;
	};
	return {
		element: statusCard,
		updateStep,
		setStatusTitle,
		setProviderInfo,
		stopTimer,
		hideSpinnerAndAbort,
		remove: () => statusCard.remove()
	};
}
//#endregion
//#region default-plugins/ai-assistant/markdown.ts
/**
* HTML 및 마크다운 렌더링 유틸리티
*/
function escapeHtml(str) {
	return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function formatInlineMarkdown(text) {
	const safe = escapeHtml(text);
	const codeTokens = [];
	let formatted = safe.replace(/`([^`]+)`/g, (_match, codeContent) => {
		const idx = codeTokens.length;
		codeTokens.push(`<code class="ai-inline-code">${codeContent}</code>`);
		return `\uFFF0CODE_${idx}\uFFF1`;
	}).replace(/(\*\*\*|___)(.*?)\1/g, "<strong><em>$2</em></strong>");
	formatted = formatted.replace(/(\*\*|__)(.*?)\1/g, "<strong>$2</strong>");
	formatted = formatted.replace(/(?<!\w)(\*|_)(.*?)\1(?!\w)/g, "<em>$2</em>");
	formatted = formatted.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "<a href=\"$2\" target=\"_blank\" rel=\"noopener noreferrer\" class=\"ai-link\">$1</a>");
	formatted = formatted.replace(/\uFFF0CODE_(\d+)\uFFF1/g, (_m, idxStr) => {
		return codeTokens[parseInt(idxStr, 10)] || "";
	});
	return formatted;
}
function parseMarkdownToHtml(mdText) {
	const lines = mdText.split(/\r?\n/);
	const out = [];
	let inUl = false;
	let inOl = false;
	let inBlockquote = false;
	let inTable = false;
	let tableHeaders = [];
	let tableRows = [];
	let paraLines = [];
	const flushPara = () => {
		if (paraLines.length > 0) {
			const content = paraLines.map((l) => formatInlineMarkdown(l)).join("<br>");
			out.push(`<p class="ai-md-p">${content}</p>`);
			paraLines = [];
		}
	};
	const flushTable = () => {
		if (!inTable) return;
		let html = "<table class=\"ai-md-table\">";
		if (tableHeaders.length > 0) {
			html += "<thead><tr>";
			for (const th of tableHeaders) html += `<th>${formatInlineMarkdown(th)}</th>`;
			html += "</tr></thead>";
		}
		if (tableRows.length > 0) {
			html += "<tbody>";
			for (const row of tableRows) {
				html += "<tr>";
				for (const cell of row) html += `<td>${formatInlineMarkdown(cell)}</td>`;
				html += "</tr>";
			}
			html += "</tbody>";
		}
		html += "</table>";
		out.push(html);
		inTable = false;
		tableHeaders = [];
		tableRows = [];
	};
	const closeBlocks = () => {
		flushPara();
		flushTable();
		if (inUl) {
			out.push("</ul>");
			inUl = false;
		}
		if (inOl) {
			out.push("</ol>");
			inOl = false;
		}
		if (inBlockquote) {
			out.push("</blockquote>");
			inBlockquote = false;
		}
	};
	for (let i = 0; i < lines.length; i++) {
		const rawLine = lines[i];
		const trimmed = rawLine.trim();
		if (!trimmed) {
			closeBlocks();
			continue;
		}
		if (trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length > 2) {
			flushPara();
			if (inUl) {
				out.push("</ul>");
				inUl = false;
			}
			if (inOl) {
				out.push("</ol>");
				inOl = false;
			}
			if (inBlockquote) {
				out.push("</blockquote>");
				inBlockquote = false;
			}
			if (/^\|?(\s*:?-{2,}:?\s*\|)+\s*$/.test(trimmed)) continue;
			const cells = trimmed.slice(1, -1).split("|").map((c) => c.trim());
			if (!inTable) {
				inTable = true;
				tableHeaders = cells;
			} else tableRows.push(cells);
			continue;
		} else if (inTable) flushTable();
		if (/^(\-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
			closeBlocks();
			out.push("<hr class=\"ai-md-hr\">");
			continue;
		}
		const headerMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
		if (headerMatch) {
			closeBlocks();
			const level = Math.min(headerMatch[1].length + 2, 6);
			out.push(`<h${level} class="ai-md-h ai-md-h${level}">${formatInlineMarkdown(headerMatch[2])}</h${level}>`);
			continue;
		}
		const quoteMatch = trimmed.match(/^>\s?(.*)$/);
		if (quoteMatch) {
			flushPara();
			if (inUl) {
				out.push("</ul>");
				inUl = false;
			}
			if (inOl) {
				out.push("</ol>");
				inOl = false;
			}
			if (!inBlockquote) {
				out.push("<blockquote class=\"ai-md-quote\">");
				inBlockquote = true;
			}
			out.push(`<p>${formatInlineMarkdown(quoteMatch[1])}</p>`);
			continue;
		} else if (inBlockquote) {
			out.push("</blockquote>");
			inBlockquote = false;
		}
		const ulMatch = trimmed.match(/^[-*+]\s+(.+)$/);
		if (ulMatch) {
			flushPara();
			if (inOl) {
				out.push("</ol>");
				inOl = false;
			}
			if (!inUl) {
				out.push("<ul class=\"ai-md-ul\">");
				inUl = true;
			}
			out.push(`<li>${formatInlineMarkdown(ulMatch[1])}</li>`);
			continue;
		} else if (inUl && !rawLine.startsWith("  ") && !rawLine.startsWith("	")) {
			out.push("</ul>");
			inUl = false;
		}
		const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
		if (olMatch) {
			flushPara();
			if (inUl) {
				out.push("</ul>");
				inUl = false;
			}
			if (!inOl) {
				out.push("<ol class=\"ai-md-ol\">");
				inOl = true;
			}
			out.push(`<li>${formatInlineMarkdown(olMatch[1])}</li>`);
			continue;
		} else if (inOl && !rawLine.startsWith("  ") && !rawLine.startsWith("	")) {
			out.push("</ol>");
			inOl = false;
		}
		paraLines.push(rawLine);
	}
	closeBlocks();
	return out.join("");
}
//#endregion
//#region default-plugins/ai-assistant/message-renderer.ts
/**
* INI 섹션을 병합해 에디터 메모리 버퍼에만 즉시 적용합니다 (디스크 자동 저장 안 함).
*/
function executeSmartApply(context, codeContent, isAuto = false) {
	const currentText = context.editor.getText();
	const mergeResult = context.ini.merge(currentText, codeContent);
	context.editor.setText(mergeResult.newText);
	const prefix = isAuto ? "[자동 반영] " : "";
	const replacedCount = mergeResult.replacedSections.length;
	const addedCount = mergeResult.addedSections.length;
	if (replacedCount > 0 && addedCount > 0) context.ui.showToast(`${prefix}${replacedCount}개 섹션 교체 및 ${addedCount}개 섹션 추가됨 (저장: Ctrl+S, 되돌리기: Ctrl+Z)`, "info");
	else if (replacedCount > 0) context.ui.showToast(`${prefix}${replacedCount}개 섹션이 반영되었습니다. (저장: Ctrl+S, 되돌리기: Ctrl+Z)`, "info");
	else if (addedCount > 0) context.ui.showToast(`${prefix}${addedCount}개 섹션이 추가되었습니다. (저장: Ctrl+S, 되돌리기: Ctrl+Z)`, "info");
	else context.ui.showToast(`${prefix}에디터 내용이 갱신되었습니다. (저장: Ctrl+S, 되돌리기: Ctrl+Z)`, "info");
	return true;
}
/**
* INI 섹션을 병합한 결과를 에디터 인라인 Diff 리뷰로 제안합니다.
* 수락 시에도 에디터 메모리 내용만 변경되며, 디스크 저장은 사용자가 Ctrl+S로 따로 수행합니다.
*/
async function executeDiffReview(context, codeContent) {
	const currentText = context.editor.getText();
	const mergeResult = context.ini.merge(currentText, codeContent);
	if (mergeResult.newText === currentText) {
		context.ui.showToast("현재 에디터 내용과 동일하여 변경할 항목이 없습니다.", "info");
		return false;
	}
	if (typeof context.editor.proposeChanges === "function") {
		if ((await context.editor.proposeChanges(mergeResult.newText, { title: "AI 제안 변경 사항 검토" }))?.accepted) {
			context.ui.showToast("변경 사항이 에디터에 반영되었습니다. 저장하려면 Ctrl+S를 누르세요.", "info");
			return true;
		}
		context.ui.showToast("변경 사항이 취소되었습니다.", "info");
		return false;
	}
	return executeSmartApply(context, codeContent, false);
}
function renderThinkingBlock(targetEl, reasoning, isStreaming = false) {
	if (!reasoning || !reasoning.trim()) return;
	const details = document.createElement("details");
	details.className = "ai-thinking-box";
	if (isStreaming) details.open = true;
	const summary = document.createElement("summary");
	summary.className = "ai-thinking-summary";
	summary.textContent = isStreaming ? "추론 중..." : "추론 과정 보기";
	const body = document.createElement("pre");
	body.className = "ai-thinking-body";
	body.textContent = reasoning.trim();
	details.append(summary, body);
	targetEl.append(details);
}
function renderAssistantContent(context, targetEl, text, options) {
	targetEl.replaceChildren();
	const onSmartApply = options?.onSmartApply ?? ((c, a) => executeSmartApply(context, c, a));
	const onDiffReview = options?.onDiffReview ?? ((c) => executeDiffReview(context, c));
	if (options?.reasoning) renderThinkingBlock(targetEl, options.reasoning, options.isStreaming);
	const codeBlockRegex = /```(?:[a-zA-Z0-9_-]+)?([\s\S]*?)```/g;
	let lastIdx = 0;
	let match;
	while ((match = codeBlockRegex.exec(text)) !== null) {
		const textBefore = text.slice(lastIdx, match.index);
		if (textBefore.trim()) {
			const mdDiv = document.createElement("div");
			mdDiv.className = "ai-md-content";
			mdDiv.innerHTML = parseMarkdownToHtml(textBefore.trim());
			targetEl.append(mdDiv);
		}
		const codeContent = match[1].trim();
		const codeBox = document.createElement("div");
		codeBox.className = "ai-code-block";
		const pre = document.createElement("pre");
		pre.textContent = codeContent;
		codeBox.append(pre);
		if (!options?.isStreaming) {
			const btnBar = document.createElement("div");
			btnBar.className = "ai-code-bar";
			const diffBtn = document.createElement("button");
			diffBtn.className = "small-btn ai-diff-btn";
			diffBtn.textContent = "Diff 리뷰";
			diffBtn.title = "에디터에서 변경 구간을 Diff로 검토 후 수락/거절합니다 (메모리 반영, 별도 저장)";
			diffBtn.onclick = () => {
				onDiffReview(codeContent);
			};
			const applyBtn = document.createElement("button");
			applyBtn.className = "small-btn ai-apply-btn";
			applyBtn.textContent = "바로 적용";
			applyBtn.title = "현재 열린 파일의 해당 섹션을 에디터 메모리에 바로 반영합니다 (저장: Ctrl+S)";
			applyBtn.onclick = () => {
				onSmartApply(codeContent, false);
			};
			const insertBtn = document.createElement("button");
			insertBtn.className = "small-btn";
			insertBtn.textContent = "커서 삽입";
			insertBtn.title = "현재 에디터 커서 위치에 코드를 삽입합니다";
			insertBtn.onclick = () => {
				context.editor.insertText(codeContent + "\n");
				context.ui.showToast("에디터 커서에 코드가 삽입되었습니다.", "info");
			};
			const copyBtn = document.createElement("button");
			copyBtn.className = "small-btn";
			copyBtn.textContent = "복사";
			copyBtn.onclick = () => {
				navigator.clipboard.writeText(codeContent);
				context.ui.showToast("클립보드에 복사되었습니다.", "info");
			};
			btnBar.append(diffBtn, applyBtn, insertBtn, copyBtn);
			codeBox.append(btnBar);
		}
		targetEl.append(codeBox);
		lastIdx = match.index + match[0].length;
	}
	const remaining = text.slice(lastIdx);
	if (remaining.trim()) {
		const openFenceIdx = options?.isStreaming ? remaining.indexOf("```") : -1;
		if (openFenceIdx !== -1) {
			const beforeFence = remaining.slice(0, openFenceIdx).trim();
			if (beforeFence) {
				const mdDiv = document.createElement("div");
				mdDiv.className = "ai-md-content";
				mdDiv.innerHTML = parseMarkdownToHtml(beforeFence);
				targetEl.append(mdDiv);
			}
			const afterFence = remaining.slice(openFenceIdx + 3).replace(/^[a-zA-Z0-9_-]*\r?\n?/, "");
			const codeBox = document.createElement("div");
			codeBox.className = "ai-code-block";
			const pre = document.createElement("pre");
			pre.textContent = afterFence;
			codeBox.append(pre);
			targetEl.append(codeBox);
		} else {
			const mdDiv = document.createElement("div");
			mdDiv.className = "ai-md-content";
			mdDiv.innerHTML = parseMarkdownToHtml(remaining.trim());
			targetEl.append(mdDiv);
		}
	}
	if (options?.isStreaming) {
		const cursor = document.createElement("span");
		cursor.className = "ai-streaming-cursor";
		targetEl.append(cursor);
	}
}
function renderErrorActions(options) {
	const { targetContainer, apiUrl, currentModel, reason, onSwitchModel, onRetry } = options;
	const box = document.createElement("div");
	box.className = "ai-error-actions-box";
	const desc = document.createElement("div");
	desc.className = "ai-error-actions-desc";
	if (reason === "503") desc.textContent = "AI 서버 트래픽 집중으로 인해 요청이 일시 지연되었습니다. 잠시 후 다시 시도하거나 다른 모델로 전환해 보세요.";
	else if (reason === "TIMEOUT") desc.textContent = "서버 응답이 장시간 지연되어 요청이 시간 초과되었습니다. 네트워크 상태를 확인하거나 다시 시도해 보세요.";
	else if (reason === "404") desc.textContent = "지정된 모델 또는 엔드포인트를 찾을 수 없습니다 (404). 설정 탭에서 [모델 목록 불러오기]로 사용 가능한 모델명을 확인하세요.";
	else desc.textContent = "요청 처리 중 오류가 발생했습니다. 설정과 네트워크 상태를 확인 후 다시 시도해 보세요.";
	const btnRow = document.createElement("div");
	btnRow.className = "ai-error-actions-btn-row";
	const altCandidate = detectProviderPreset(apiUrl)?.models.find((m) => m.name !== currentModel)?.name;
	if (altCandidate) {
		const switchBtn = document.createElement("button");
		switchBtn.className = "small-btn";
		switchBtn.textContent = `${altCandidate} 모델로 전환 후 재시도`;
		switchBtn.onclick = () => {
			onSwitchModel(altCandidate);
		};
		btnRow.append(switchBtn);
	}
	const retryBtn = document.createElement("button");
	retryBtn.className = "small-btn";
	retryBtn.textContent = "동일 모델로 다시 시도";
	retryBtn.onclick = () => {
		onRetry();
	};
	btnRow.append(retryBtn);
	box.append(desc, btnRow);
	targetContainer.append(box);
}
//#endregion
//#region default-plugins/ai-assistant/ui.ts
var STORAGE_CHAT_HISTORY = "chat_history";
var MAX_STORED_TURNS = 20;
var MAX_STORED_PAYLOAD_CHARS = 12e3;
var MAX_HISTORY_CHARS_PER_MSG = 4e3;
var IDLE_TIMEOUT_MS = 9e4;
function ensureAiExtraStyles() {
	if (typeof document === "undefined") return;
	const styleId = "migoto-ai-assistant-v13-styles";
	let styleEl = document.getElementById(styleId);
	if (!styleEl) {
		styleEl = document.createElement("style");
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
function buildAiAssistantView(context, container) {
	ensureAiExtraStyles();
	container.className = "sidebar-panel dynamic-plugin-panel plugin-subview ai-assistant-panel";
	container.replaceChildren();
	let storedTurns = (() => {
		const saved = context.storage.get(STORAGE_CHAT_HISTORY, []);
		return Array.isArray(saved) ? saved : [];
	})();
	const saveTurns = () => {
		if (storedTurns.length > MAX_STORED_TURNS) storedTurns = storedTurns.slice(-20);
		context.storage.set(STORAGE_CHAT_HISTORY, storedTurns);
	};
	const subtabBar = document.createElement("div");
	subtabBar.className = "ai-subtab-bar";
	const btnTabAgent = document.createElement("button");
	btnTabAgent.className = "ai-subtab-btn active";
	btnTabAgent.textContent = "에이전트";
	const btnTabSettings = document.createElement("button");
	btnTabSettings.className = "ai-subtab-btn";
	btnTabSettings.textContent = "설정";
	const btnNewChat = document.createElement("button");
	btnNewChat.type = "button";
	btnNewChat.className = "ai-subtab-action-btn";
	btnNewChat.textContent = "새 대화";
	btnNewChat.title = "현재 대화 히스토리를 비우고 새 세션을 시작합니다";
	subtabBar.append(btnTabAgent, btnTabSettings, btnNewChat);
	const agentPane = document.createElement("div");
	agentPane.className = "ai-pane ai-agent-view";
	const settings = createSettingsPane(context, { onConfigChange: () => syncQuickModelSelect() });
	btnTabAgent.onclick = () => {
		btnTabAgent.classList.add("active");
		btnTabSettings.classList.remove("active");
		agentPane.hidden = false;
		settings.pane.hidden = true;
		syncQuickModelSelect();
	};
	btnTabSettings.onclick = () => {
		btnTabSettings.classList.add("active");
		btnTabAgent.classList.remove("active");
		settings.pane.hidden = false;
		agentPane.hidden = true;
	};
	const chatHistory = document.createElement("div");
	chatHistory.className = "ai-chat-history";
	const emptyState = document.createElement("div");
	emptyState.className = "ai-empty-state";
	emptyState.innerHTML = `
    <div class="ai-empty-title">3DMigoto / XXMI 모딩 에이전트</div>
    <div class="ai-empty-desc">실시간 스트리밍, 멀티턴 대화, 인라인 Diff 리뷰를 지원합니다.<br>질문하거나 하단 [템플릿 ▾]에서 작업을 선택해 보세요.</div>
  `;
	function createUserTurnHeader(trimmedPrompt, sentPayload, contextDetail) {
		const userBubble = document.createElement("div");
		userBubble.className = "ai-turn-header";
		const userHeaderTop = document.createElement("div");
		userHeaderTop.className = "ai-turn-header-top";
		const badge = document.createElement("span");
		badge.className = "ai-turn-badge";
		badge.textContent = "질문";
		userHeaderTop.append(badge);
		const headerActions = document.createElement("div");
		headerActions.className = "ai-turn-header-actions";
		let payloadBox = null;
		if (sentPayload) {
			const payloadBtn = document.createElement("button");
			payloadBtn.type = "button";
			payloadBtn.className = "ai-turn-toggle-btn ai-turn-payload-btn";
			payloadBtn.textContent = "전송 내용 ▾";
			payloadBtn.title = "플러그인이 가공하여 AI에 실제로 전송한 요청 전문을 확인합니다";
			payloadBox = document.createElement("div");
			payloadBox.className = "ai-turn-payload-wrap";
			payloadBox.hidden = true;
			if (contextDetail) {
				const meta = document.createElement("div");
				meta.className = "ai-turn-payload-meta";
				meta.textContent = contextDetail;
				payloadBox.append(meta);
			}
			const pre = document.createElement("pre");
			pre.className = "ai-turn-payload-box";
			pre.textContent = sentPayload;
			payloadBox.append(pre);
			let isPayloadOpen = false;
			payloadBtn.onclick = (e) => {
				e.stopPropagation();
				isPayloadOpen = !isPayloadOpen;
				payloadBox.hidden = !isPayloadOpen;
				payloadBtn.textContent = isPayloadOpen ? "전송 내용 ▴" : "전송 내용 ▾";
				payloadBtn.classList.toggle("active", isPayloadOpen);
			};
			headerActions.append(payloadBtn);
		}
		const isLong = trimmedPrompt.length > 80 || trimmedPrompt.includes("\n");
		let toggleBtn = null;
		if (isLong) {
			toggleBtn = document.createElement("button");
			toggleBtn.type = "button";
			toggleBtn.className = "ai-turn-toggle-btn";
			toggleBtn.textContent = "더보기";
			headerActions.append(toggleBtn);
		}
		if (headerActions.childElementCount > 0) userHeaderTop.append(headerActions);
		const promptTextEl = document.createElement("div");
		promptTextEl.className = `ai-turn-prompt-text${isLong ? " truncated" : ""}`;
		promptTextEl.textContent = trimmedPrompt;
		if (toggleBtn) {
			let expanded = false;
			const toggleHandler = (e) => {
				e.stopPropagation();
				expanded = !expanded;
				if (expanded) {
					promptTextEl.classList.remove("truncated");
					toggleBtn.textContent = "접기";
				} else {
					promptTextEl.classList.add("truncated");
					toggleBtn.textContent = "더보기";
				}
			};
			toggleBtn.onclick = toggleHandler;
			userBubble.onclick = (e) => {
				const target = e.target;
				if (target.tagName !== "BUTTON" && !target.closest(".ai-turn-payload-wrap")) toggleHandler(e);
			};
		}
		userBubble.append(userHeaderTop, promptTextEl);
		if (payloadBox) userBubble.append(payloadBox);
		return userBubble;
	}
	function renderStoredTurns() {
		chatHistory.replaceChildren();
		if (storedTurns.length === 0) {
			chatHistory.append(emptyState);
			return;
		}
		for (const turn of storedTurns) {
			const turnGroup = document.createElement("div");
			turnGroup.className = "ai-turn-group";
			const userBubble = createUserTurnHeader(turn.prompt, turn.sentPayload, turn.contextDetail);
			const assistantBubble = document.createElement("div");
			assistantBubble.className = "ai-assistant-bubble";
			const metaHeader = document.createElement("div");
			metaHeader.className = "ai-completion-meta";
			metaHeader.innerHTML = `<span>답변 완료 (${turn.elapsedSec}s)</span><span>${turn.providerName} / ${turn.model}</span>`;
			assistantBubble.append(metaHeader);
			const replyBody = document.createElement("div");
			replyBody.className = "ai-reply-body";
			renderAssistantContent(context, replyBody, turn.reply, {
				reasoning: turn.reasoning,
				onSmartApply: (code, isAuto) => executeSmartApply(context, code, isAuto),
				onDiffReview: (code) => executeDiffReview(context, code)
			});
			assistantBubble.append(replyBody);
			turnGroup.append(userBubble, assistantBubble);
			chatHistory.append(turnGroup);
		}
		chatHistory.scrollTop = chatHistory.scrollHeight;
	}
	const clearConversation = () => {
		abortActiveRequest("CLEAR");
		storedTurns = [];
		saveTurns();
		chatHistory.replaceChildren(emptyState);
		context.ui.showToast("대화 내역이 초기화되었습니다.", "info");
	};
	btnNewChat.onclick = clearConversation;
	const inputDock = document.createElement("div");
	inputDock.className = "ai-input-dock";
	const dockTop = document.createElement("div");
	dockTop.className = "ai-input-dock-top";
	const dockOptions = document.createElement("div");
	dockOptions.className = "ai-dock-options";
	const contextSelectWrap = document.createElement("div");
	contextSelectWrap.className = "ai-context-select-wrap";
	const contextSelect = document.createElement("select");
	contextSelect.className = "ai-context-select";
	contextSelect.title = "AI에게 전달할 에디터 컨텍스트 범위를 선택합니다.";
	for (const co of [
		{
			value: "smart",
			label: "스마트"
		},
		{
			value: "selection",
			label: "선택 코드"
		},
		{
			value: "full",
			label: "전체 파일"
		},
		{
			value: "none",
			label: "코드 제외"
		}
	]) {
		const opt = document.createElement("option");
		opt.value = co.value;
		opt.textContent = co.label;
		contextSelect.append(opt);
	}
	contextSelect.value = context.storage.get("context_mode", "smart");
	contextSelect.onchange = () => context.storage.set("context_mode", contextSelect.value);
	contextSelectWrap.append(contextSelect);
	const quickModelSelect = document.createElement("select");
	quickModelSelect.className = "ai-model-quick-select";
	quickModelSelect.title = "사용할 AI 모델을 빠르게 전환합니다.";
	function syncQuickModelSelect() {
		const models = settings.getKnownModels();
		const current = context.storage.get("model", "gemini-4-hydrogen").trim();
		quickModelSelect.replaceChildren();
		for (const m of models) {
			const opt = document.createElement("option");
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
			context.ui.showToast(`모델이 ${nextModel}(으)로 전환되었습니다.`, "info");
		}
	};
	let isAutoReview = context.storage.get("auto_apply", false);
	const autoApplyToggle = document.createElement("button");
	autoApplyToggle.type = "button";
	autoApplyToggle.className = "ai-auto-apply-toggle" + (isAutoReview ? " active" : "");
	autoApplyToggle.title = "답변 완료 시 코드 블록을 에디터 인라인 Diff 리뷰로 자동 표시합니다 (수락해도 메모리만 변경, 저장은 Ctrl+S).";
	autoApplyToggle.textContent = "자동 리뷰";
	autoApplyToggle.onclick = () => {
		isAutoReview = !isAutoReview;
		context.storage.set("auto_apply", isAutoReview);
		autoApplyToggle.classList.toggle("active", isAutoReview);
		context.ui.showToast(`자동 Diff 리뷰가 ${isAutoReview ? "활성화" : "비활성화"}되었습니다.`, isAutoReview ? "info" : "warn");
	};
	dockOptions.append(contextSelectWrap, quickModelSelect, autoApplyToggle);
	const templateWrap = document.createElement("div");
	templateWrap.className = "ai-template-btn-wrap";
	const templateBtn = document.createElement("button");
	templateBtn.className = "small-btn";
	templateBtn.textContent = "템플릿 ▾";
	const templateMenu = document.createElement("ul");
	templateMenu.className = "ai-template-menu";
	templateMenu.hidden = true;
	AI_TEMPLATES.forEach((item) => {
		if (item.label === "---") {
			const div = document.createElement("li");
			div.className = "ai-template-menu-divider";
			templateMenu.append(div);
			return;
		}
		const li = document.createElement("li");
		li.className = "ai-template-menu-item";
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
	const dockMain = document.createElement("div");
	dockMain.className = "ai-input-dock-main";
	const dockTextarea = document.createElement("textarea");
	dockTextarea.className = "ai-dock-textarea";
	dockTextarea.placeholder = "AI에게 질문이나 코드 작성을 요청하세요... (Enter로 전송, Shift+Enter 줄바꿈)";
	dockTextarea.rows = 1;
	const dockResizer = document.createElement("div");
	dockResizer.className = "ai-dock-resizer";
	dockResizer.title = "드래그하여 입력창 높이 조절 (더블 클릭: 기본 크기 복원)";
	let savedDockHeight = context.storage.get("dock_textarea_height", 0);
	let isManuallyResized = savedDockHeight >= 38;
	if (isManuallyResized) {
		dockTextarea.style.height = `${savedDockHeight}px`;
		dockTextarea.style.overflowY = "auto";
	}
	const adjustTextareaHeight = () => {
		if (isManuallyResized) {
			dockTextarea.style.overflowY = dockTextarea.scrollHeight > dockTextarea.clientHeight ? "auto" : "hidden";
			return;
		}
		dockTextarea.style.height = "auto";
		const scrollH = dockTextarea.scrollHeight;
		const maxH = 120;
		if (scrollH > maxH) {
			dockTextarea.style.height = `${maxH}px`;
			dockTextarea.style.overflowY = "auto";
		} else {
			dockTextarea.style.height = `${Math.max(scrollH, 38)}px`;
			dockTextarea.style.overflowY = "hidden";
		}
	};
	dockTextarea.oninput = adjustTextareaHeight;
	let isDraggingResizer = false;
	let dragStartY = 0;
	let dragStartHeight = 38;
	const onResizerMouseMove = (e) => {
		if (!isDraggingResizer) return;
		const deltaY = dragStartY - e.clientY;
		const paneHeight = agentPane.clientHeight;
		const maxAllowed = Math.max(120, paneHeight - 120);
		const newH = Math.max(38, Math.min(maxAllowed, dragStartHeight + deltaY));
		dockTextarea.style.height = `${newH}px`;
		dockTextarea.style.overflowY = dockTextarea.scrollHeight > newH ? "auto" : "hidden";
		isManuallyResized = true;
		savedDockHeight = newH;
	};
	const onResizerMouseUp = () => {
		if (!isDraggingResizer) return;
		isDraggingResizer = false;
		dockResizer.classList.remove("dragging");
		document.body.classList.remove("ai-dock-resizing");
		window.removeEventListener("mousemove", onResizerMouseMove);
		window.removeEventListener("mouseup", onResizerMouseUp);
		if (savedDockHeight >= 38) context.storage.set("dock_textarea_height", savedDockHeight);
	};
	dockResizer.onmousedown = (e) => {
		e.preventDefault();
		isDraggingResizer = true;
		dragStartY = e.clientY;
		dragStartHeight = dockTextarea.clientHeight || 38;
		dockResizer.classList.add("dragging");
		document.body.classList.add("ai-dock-resizing");
		window.addEventListener("mousemove", onResizerMouseMove);
		window.addEventListener("mouseup", onResizerMouseUp);
	};
	dockResizer.ondblclick = () => {
		isManuallyResized = false;
		savedDockHeight = 0;
		context.storage.set("dock_textarea_height", 0);
		dockTextarea.style.height = "38px";
		dockTextarea.style.overflowY = "hidden";
		context.ui.showToast("입력창 높이가 기본 크기로 초기화되었습니다.", "info");
	};
	const sendBtn = document.createElement("button");
	sendBtn.className = "primary ai-dock-send-btn";
	sendBtn.textContent = "전송";
	dockTextarea.onkeydown = (e) => {
		if (e.key === "Enter" && !e.shiftKey) {
			e.preventDefault();
			sendMessage(dockTextarea.value);
		}
	};
	sendBtn.onclick = () => sendMessage(dockTextarea.value);
	dockMain.append(dockTextarea, sendBtn);
	inputDock.append(dockTop, dockMain);
	agentPane.append(chatHistory, dockResizer, inputDock);
	container.append(subtabBar, agentPane, settings.pane);
	renderStoredTurns();
	const onDocClick = (e) => {
		if (!templateMenu.hidden && !templateWrap.contains(e.target)) templateMenu.hidden = true;
	};
	document.addEventListener("click", onDocClick);
	let activeAbortController = null;
	function abortActiveRequest(reason = "USER") {
		if (activeAbortController) {
			activeAbortController.abort(reason);
			activeAbortController = null;
		}
	}
	function buildHistoryMessages() {
		const recent = storedTurns.slice(-6);
		const msgs = [];
		for (const t of recent) {
			const uText = t.prompt.length > MAX_HISTORY_CHARS_PER_MSG ? t.prompt.slice(0, MAX_HISTORY_CHARS_PER_MSG) + "\n...(생략)" : t.prompt;
			const aText = t.reply.length > MAX_HISTORY_CHARS_PER_MSG ? t.reply.slice(0, MAX_HISTORY_CHARS_PER_MSG) + "\n...(생략)" : t.reply;
			msgs.push({
				role: "user",
				content: uText
			});
			msgs.push({
				role: "assistant",
				content: aText
			});
		}
		return msgs;
	}
	async function sendMessage(userPrompt) {
		const trimmedPrompt = userPrompt.trim();
		if (!trimmedPrompt) return;
		if (activeAbortController) abortActiveRequest("NEW_REQUEST");
		const abortController = new AbortController();
		activeAbortController = abortController;
		if (emptyState.parentElement) emptyState.remove();
		dockTextarea.value = "";
		if (!isManuallyResized) {
			dockTextarea.style.height = "38px";
			dockTextarea.style.overflowY = "hidden";
		} else dockTextarea.style.overflowY = "hidden";
		const ctxResult = buildPromptContext(context, trimmedPrompt, contextSelect.value || "smart");
		const promptWithContext = ctxResult.promptText;
		const historyMessages = buildHistoryMessages();
		const historyInfo = historyMessages.length > 0 ? ` + 이전 대화 ${historyMessages.length / 2}턴` : "";
		const contextDetailText = `${ctxResult.detail}${historyInfo}`;
		const turnGroup = document.createElement("div");
		turnGroup.className = "ai-turn-group";
		const userBubble = createUserTurnHeader(trimmedPrompt, promptWithContext, contextDetailText);
		turnGroup.append(userBubble);
		const assistantBubble = document.createElement("div");
		assistantBubble.className = "ai-assistant-bubble";
		const status = createStatusCard({ onAbort: () => abortActiveRequest("USER") });
		assistantBubble.append(status.element);
		const streamingBody = document.createElement("div");
		streamingBody.className = "ai-reply-body";
		streamingBody.hidden = true;
		assistantBubble.append(streamingBody);
		turnGroup.append(assistantBubble);
		chatHistory.append(turnGroup);
		chatHistory.scrollTop = chatHistory.scrollHeight;
		let idleTimer = null;
		const resetIdleTimer = () => {
			if (idleTimer) clearTimeout(idleTimer);
			idleTimer = setTimeout(() => {
				if (activeAbortController === abortController) abortController.abort("TIMEOUT");
			}, IDLE_TIMEOUT_MS);
		};
		resetIdleTimer();
		const apiUrl = (context.storage.get("api_url") || "https://generativelanguage.googleapis.com/v1beta/openai").trim().replace(/\/+$/, "");
		const apiKey = (context.storage.get("api_key") || "").trim();
		const model = (context.storage.get("model") || "gemini-4-hydrogen").trim();
		const providerName = getProviderDisplayName(apiUrl);
		status.setProviderInfo(`${providerName} • ${model}`);
		status.updateStep(0, "completed", "컨텍스트 준비 완료", contextDetailText);
		status.updateStep(1, "completed", "AI API 연결 준비 완료", `${providerName} (${model})`);
		sendBtn.textContent = "중단";
		sendBtn.classList.remove("primary");
		sendBtn.classList.add("danger");
		sendBtn.onclick = () => abortActiveRequest("USER");
		status.setStatusTitle("스트리밍 응답 대기 중...");
		status.updateStep(2, "active", "서버 응답 대기 중...", "AI 서버에 스트리밍 요청을 전송했습니다.");
		let hasStartedStreaming = false;
		let lastStreamRenderAt = 0;
		let pendingStreamTimer = null;
		let latestContent = "";
		let latestReasoning = "";
		const flushStreamingRender = () => {
			pendingStreamTimer = null;
			lastStreamRenderAt = Date.now();
			renderAssistantContent(context, streamingBody, latestContent, {
				reasoning: latestReasoning,
				isStreaming: true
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
						status.setStatusTitle("실시간 응답 수신 중...");
						status.updateStep(2, "active", "실시간 스트리밍 중...", "답변을 실시간으로 렌더링하고 있습니다.");
						streamingBody.hidden = false;
					}
					if (Date.now() - lastStreamRenderAt >= 60) {
						if (pendingStreamTimer) {
							clearTimeout(pendingStreamTimer);
							pendingStreamTimer = null;
						}
						flushStreamingRender();
					} else if (!pendingStreamTimer) pendingStreamTimer = setTimeout(flushStreamingRender, 60);
				},
				onRetryStep: (attempt, maxRetries, waitSec, reason) => {
					resetIdleTimer();
					status.updateStep(2, "retry", reason, `트래픽 급증으로 인해 ${waitSec}초 후 자동으로 재시도합니다... (시도: ${attempt}/${maxRetries}회)`);
				},
				onRetryWaitDone: (attempt, maxRetries) => {
					resetIdleTimer();
					status.updateStep(2, "active", "서버 재요청 전송 중...", `재시도 (${attempt}/${maxRetries}) 응답 대기 중`);
				}
			});
			if (pendingStreamTimer) {
				clearTimeout(pendingStreamTimer);
				pendingStreamTimer = null;
			}
			if (idleTimer) clearTimeout(idleTimer);
			const totalSec = status.stopTimer();
			status.remove();
			streamingBody.hidden = false;
			const metaHeader = document.createElement("div");
			metaHeader.className = "ai-completion-meta";
			metaHeader.innerHTML = `<span>답변 완료 (${totalSec}s)</span><span>${providerName} / ${model}</span>`;
			assistantBubble.insertBefore(metaHeader, streamingBody);
			renderAssistantContent(context, streamingBody, response.content, {
				reasoning: response.reasoning,
				isStreaming: false,
				onSmartApply: (code, isAuto) => executeSmartApply(context, code, isAuto),
				onDiffReview: (code) => executeDiffReview(context, code)
			});
			const storedPayload = promptWithContext.length > MAX_STORED_PAYLOAD_CHARS ? promptWithContext.slice(0, MAX_STORED_PAYLOAD_CHARS) + "\n...(저장 용량 제한으로 일부 생략됨)" : promptWithContext;
			storedTurns.push({
				id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
				prompt: trimmedPrompt,
				sentPayload: storedPayload,
				contextDetail: contextDetailText,
				reply: response.content,
				reasoning: response.reasoning || void 0,
				providerName,
				model,
				elapsedSec: totalSec,
				timestamp: Date.now()
			});
			saveTurns();
			if (isAutoReview) {
				const codeBlocks = [];
				const regex = /```(?:[a-zA-Z0-9_-]+)?([\s\S]*?)```/g;
				let m;
				while ((m = regex.exec(response.content)) !== null) if (m[1].trim()) codeBlocks.push(m[1].trim());
				if (codeBlocks.length > 0) executeDiffReview(context, codeBlocks.join("\n\n")).catch(() => {});
			}
		} catch (err) {
			if (pendingStreamTimer) {
				clearTimeout(pendingStreamTimer);
				pendingStreamTimer = null;
			}
			if (idleTimer) clearTimeout(idleTimer);
			status.stopTimer();
			status.hideSpinnerAndAbort();
			if (abortController.signal.aborted) {
				if (abortController.signal.reason === "TIMEOUT") {
					status.setStatusTitle("서버 응답 시간 초과", "#f87171");
					status.updateStep(2, "error", "응답 대기 시간 초과", "AI 서버가 장시간 응답하지 않았습니다.");
					renderErrorActions({
						targetContainer: assistantBubble,
						prompt: trimmedPrompt,
						apiUrl,
						currentModel: model,
						reason: "TIMEOUT",
						onSwitchModel: (newModel) => {
							settings.setModel(newModel);
							context.ui.showToast(`모델이 ${newModel}(으)로 변경되었습니다.`, "info");
							sendMessage(trimmedPrompt);
						},
						onRetry: () => sendMessage(trimmedPrompt)
					});
				} else {
					status.setStatusTitle("요청이 중단되었습니다", "var(--fg-dim)");
					status.updateStep(2, "error", "사용자에 의해 생성이 중단됨", "취소 버튼을 클릭하여 요청을 취소했습니다.");
					if (hasStartedStreaming && latestContent) renderAssistantContent(context, streamingBody, latestContent, {
						reasoning: latestReasoning,
						isStreaming: false
					});
				}
			} else {
				const errMsg = err.message || String(err);
				status.setStatusTitle("오류 발생", "#ef4444");
				const is503 = errMsg.includes("503");
				const is404 = errMsg.includes("404");
				if (is503) status.updateStep(2, "error", "AI 서버 일시적 과부하 (503)", "트래픽 집중으로 인해 현재 모델이 일시 지연되었습니다.");
				else if (is404) status.updateStep(2, "error", "모델 또는 엔드포인트를 찾을 수 없음 (404)", errMsg);
				else status.updateStep(2, "error", "요청 처리 실패", errMsg);
				renderErrorActions({
					targetContainer: assistantBubble,
					prompt: trimmedPrompt,
					apiUrl,
					currentModel: model,
					reason: is503 ? "503" : is404 ? "404" : "GENERAL",
					onSwitchModel: (newModel) => {
						settings.setModel(newModel);
						context.ui.showToast(`모델이 ${newModel}(으)로 변경되었습니다.`, "info");
						sendMessage(trimmedPrompt);
					},
					onRetry: () => sendMessage(trimmedPrompt)
				});
			}
		} finally {
			if (activeAbortController === abortController) activeAbortController = null;
			sendBtn.textContent = "전송";
			sendBtn.classList.remove("danger");
			sendBtn.classList.add("primary");
			sendBtn.onclick = () => sendMessage(dockTextarea.value);
			chatHistory.scrollTop = chatHistory.scrollHeight;
		}
	}
	return () => {
		if (activeAbortController) activeAbortController.abort("UNMOUNT");
		window.removeEventListener("mousemove", onResizerMouseMove);
		window.removeEventListener("mouseup", onResizerMouseUp);
		document.removeEventListener("click", onDocClick);
	};
}
//#endregion
//#region default-plugins/ai-assistant/index.ts
/**
* AI 모딩 어시스턴트 플러그인
* OpenAI 또는 Google Gemini, 로컬 Ollama 호환 API를 연동하여 INI 분석, 섹션 생성 및 질의응답을 수행합니다.
*
* 모듈 구성:
* - index.ts: 플러그인 생명주기 및 사이드바 뷰 등록 진입점
* - ui.ts: 대화창, 설정 탭, 스마트 적용 및 인터랙션 UI
* - api.ts: OpenAI / Gemini / Ollama API 요청 및 에러 재시도 로직
* - context-builder.ts: INI 문서 분석 및 스마트 컨텍스트 프롬프트 빌더
* - markdown.ts: 마크다운 파서 및 코드 블록 하이라이트 렌더러
* - icon.ts: 플러그인 전용 SVG 아이콘
*/
var plugin = {
	activate(context) {
		context.ui.registerSidebarView({
			id: "ai-assistant",
			title: "AI 에이전트",
			icon: iconSvg,
			render(container) {
				return buildAiAssistantView(context, container);
			}
		});
	},
	deactivate() {}
};
//#endregion
export { plugin as default };
