//#region default-plugins/ai-assistant/icon.ts
var iconSvg = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3z"></path></svg>`;
//#endregion
//#region default-plugins/ai-assistant/context-builder.ts
var AI_TEMPLATES = [
	{
		label: "[모딩] 인게임 오류 진단 (스크린샷 기반)",
		text: "첨부한 스크린샷과 현재 모드 폴더의 INI/HLSL 파일을 분석해 렌더링 이상(투명도/노멀/슬롯/컬링 등)의 원인을 진단하고 수정안을 제안해 줘."
	},
	{
		label: "[모딩] 파츠별 토글 키 세트 자동 구성",
		text: "현재 모드의 파츠 및 슬롯 구조를 파악한 뒤, 파츠별로 켜고 끌 수 있는 [Constants], [KeyToggle], [TextureOverride] 섹션 세트를 구성해 줘."
	},
	{
		label: "[모딩] 반투명 / TTL / CustomShader 적용",
		text: "현재 모드에서 반투명(CustomShader 또는 ZZMI TTL)을 적용할 대상 섹션을 찾아 알파 블렌딩 및 셰이더 연동 수정안을 만들어 줘."
	},
	{
		label: "[분석] INI 문법·네임스페이스·슬롯 종합 점검",
		text: "현재 모드 INI 파일의 문법 오류, 미선언 변수, 네임스페이스, 텍스처 슬롯 구성을 3DMigoto/XXMI(ZZMI·SRMI·help.ini 포함) 규격 기준으로 점검해 줘."
	},
	{
		label: "[수정] 첨부 코드 개선/설명",
		text: "첨부된 코드의 동작을 설명하고, 버그나 개선할 점이 있다면 수정된 코드를 제안해 줘."
	},
	{
		label: "[주석] 섹션 한글 상세 주석",
		text: "현재 INI 파일의 각 섹션 위에 어떤 역할을 하는지 한국어로 상세한 주석을 달아줘."
	},
	{ label: "---" },
	{
		label: "[지우기] 대화 내역 초기화",
		isAction: true
	}
];
var SMART_FULL_INCLUDE_LINE_LIMIT = 300;
var SMART_EXCERPT_MAX_LINES = 280;
var SMART_EXCERPT_MAX_SECTIONS = 12;
/** Fast deterministic FNV-1a 32-bit hash for detecting unchanged file content across turns */
function hashText(text) {
	let h = 2166136261;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return `${(h >>> 0).toString(16)}_${text.length}`;
}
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
	if (varNames.length > 0) outlineLines.push(`- 선언된 전역 변수: ${varNames.slice(0, 15).join(", ")}${varNames.length > 15 ? " 외..." : ""}`);
	return outlineLines.join("\n");
}
/**
* 질문 문자열과 함께 첨부된 다른 파일명에서 검색용 키워드 토큰을 추출합니다.
*/
function extractQueryKeywords(userPrompt, siblingFileNames) {
	const tokens = /* @__PURE__ */ new Set();
	const stopWords = /* @__PURE__ */ new Set([
		"이거",
		"이것",
		"파일",
		"코드",
		"수정",
		"변경",
		"해줘",
		"해주세요",
		"알려줘",
		"설명",
		"the",
		"and",
		"for",
		"with",
		"this",
		"that",
		"from",
		"into",
		"please",
		"help"
	]);
	const rawMatches = userPrompt.toLowerCase().match(/\$?[a-z0-9_.\-\\]{2,}|[가-힣]{2,}/g) || [];
	for (const t of rawMatches) if (!stopWords.has(t)) tokens.add(t);
	for (const name of siblingFileNames) {
		const lower = name.toLowerCase();
		tokens.add(lower);
		const stem = lower.replace(/\.[^.]+$/, "");
		if (stem.length >= 2) tokens.add(stem);
	}
	return Array.from(tokens);
}
/**
* 대형 INI 파일에서 질문·첨부 파일·커서 위치와 가장 관련 높은 섹션들을 점수화하고,
* 참조하는 CommandList/Resource/Constants까지 1-hop 확장하여 유실 없이 발췌합니다.
*/
function selectRelevantIniSections(sections, userPrompt, siblingFileNames, cursorSection) {
	const lowerPrompt = userPrompt.toLowerCase();
	const keywords = extractQueryKeywords(userPrompt, siblingFileNames);
	const isShaderIntent = /shader|hlsl|셰이더|반투명|투명|alpha|blend|ttl|transparency|drawindexed|ps|vs|cs/i.test(lowerPrompt) || siblingFileNames.some((n) => /\.(hlsl|fx|fxh)$/i.test(n));
	const isToggleIntent = /토글|toggle|키|key|변수|cycle|hold|\$|상수|constants/i.test(lowerPrompt);
	const isTextureIntent = /텍스처|texture|dds|슬롯|slot|ps-t|vb0|ib|리소스|resource|해시|hash/i.test(lowerPrompt);
	const scores = /* @__PURE__ */ new Map();
	const reasons = /* @__PURE__ */ new Map();
	const sectionByLowerName = /* @__PURE__ */ new Map();
	for (const s of sections) {
		sectionByLowerName.set(s.name.toLowerCase(), s);
		let score = 0;
		const lowerName = s.name.toLowerCase();
		const lowerBody = (s.fullText || "").toLowerCase();
		if (cursorSection && s.name === cursorSection.name) {
			score += 12;
			reasons.set(s.name, "커서 위치");
		}
		let kwHits = 0;
		for (const kw of keywords) if (lowerName.includes(kw)) {
			score += 10;
			kwHits++;
		} else if (lowerBody.includes(kw)) {
			score += 7;
			kwHits++;
		}
		if (kwHits > 0 && !reasons.has(s.name)) reasons.set(s.name, "키워드 연관");
		if (isShaderIntent) {
			if (lowerName.startsWith("customshader") || lowerName.startsWith("shaderoverride")) {
				score += 12;
				if (!reasons.has(s.name)) reasons.set(s.name, "셰이더 섹션");
			}
			if (/\b(?:drawindexed|customshader|blend|ttl\\)\b/i.test(lowerBody)) {
				score += 6;
				if (!reasons.has(s.name)) reasons.set(s.name, "드로우/셰이더 호출");
			}
		}
		if (isToggleIntent) {
			if (lowerName === "constants" || lowerName.startsWith("key") || lowerName === "present") {
				score += 9;
				if (!reasons.has(s.name)) reasons.set(s.name, "토글/변수 섹션");
			}
		}
		if (isTextureIntent) {
			if (lowerName.startsWith("textureoverride") || /\bps-t\d+\s*=/i.test(lowerBody)) {
				score += 6;
				if (!reasons.has(s.name)) reasons.set(s.name, "텍스처/슬롯 섹션");
			}
		}
		scores.set(s.name, score);
	}
	const ranked = [...sections].filter((s) => (scores.get(s.name) || 0) > 0).sort((a, b) => (scores.get(b.name) || 0) - (scores.get(a.name) || 0));
	const pickedNames = /* @__PURE__ */ new Set();
	const picked = [];
	let usedLines = 0;
	const tryAdd = (sec, reason) => {
		if (pickedNames.has(sec.name)) return false;
		const secLines = (sec.fullText || "").split("\n").length;
		if (picked.length > 0 && (picked.length >= SMART_EXCERPT_MAX_SECTIONS || usedLines + secLines > SMART_EXCERPT_MAX_LINES)) return false;
		pickedNames.add(sec.name);
		picked.push(sec);
		usedLines += secLines;
		if (reason && !reasons.has(sec.name)) reasons.set(sec.name, reason);
		return true;
	};
	for (const s of ranked) tryAdd(s);
	for (const s of [...picked]) {
		const body = s.fullText || "";
		const refMatches = body.matchAll(/\b(?:run|ps-t\d+|vb\d+|ib|this)\s*=\s*([a-zA-Z0-9_.\-\\]+)/gi);
		for (const m of refMatches) {
			const refName = (m[1] || "").trim().toLowerCase();
			const targetSec = sectionByLowerName.get(refName);
			if (targetSec) tryAdd(targetSec, "참조 대상");
		}
		if (/\$[a-zA-Z_][a-zA-Z0-9_]*/.test(body)) {
			const constSec = sectionByLowerName.get("constants");
			if (constSec) tryAdd(constSec, "전역 변수 선언");
		}
	}
	if (picked.length === 0) {
		const priorityOrder = (name) => {
			const l = name.toLowerCase();
			if (l === "constants") return 1;
			if (l.startsWith("key")) return 2;
			if (l === "present") return 3;
			if (l.startsWith("customshader") || l.startsWith("shaderoverride")) return 4;
			if (l.startsWith("commandlist")) return 5;
			if (l.startsWith("textureoverride")) return 6;
			return 7;
		};
		const coreOrdered = [...sections].sort((a, b) => priorityOrder(a.name) - priorityOrder(b.name));
		for (const s of coreOrdered) tryAdd(s, "핵심 섹션");
	}
	picked.sort((a, b) => a.startLine - b.startLine);
	return {
		selected: picked,
		reasons
	};
}
function formatSingleFileContext(context, fileName, fullText, userPrompt, mode, isActiveEditor, siblingFileNames = []) {
	const lang = detectCodeFenceLang(fileName);
	const allLines = fullText.split("\n");
	const totalLines = allLines.length;
	if (!fullText.trim()) return {
		body: `[첨부 파일: ${fileName} (내용 비어 있음)]`,
		summary: `${fileName}(비어 있음)`
	};
	if (mode === "full") return {
		body: `[첨부 파일: ${fileName} (원본 전체 ${totalLines}줄)]\n\`\`\`${lang}\n${fullText}\n\`\`\``,
		summary: `${fileName}(원본 ${totalLines}줄)`
	};
	const doc = context.ini.parse(fullText);
	const cursorLine = isActiveEditor ? context.editor.getCursor()?.lineNumber || 1 : 1;
	const selectedText = isActiveEditor ? (context.editor.getSelectedText?.() || "").trim() : "";
	if (totalLines <= SMART_FULL_INCLUDE_LINE_LIMIT) return {
		body: `[첨부 파일: ${fileName} (${totalLines}줄 전체)]\n\`\`\`${lang}\n${fullText}\n\`\`\`${selectedText ? `\n\n[선택된 코드]\n\`\`\`${lang}\n${selectedText}\n\`\`\`` : ""}`,
		summary: `${fileName}(${totalLines}줄 전체)`
	};
	if (doc.sections.length === 0) {
		const headLines = allLines.slice(0, 40).join("\n");
		const startIdx = Math.max(40, cursorLine - 81);
		const endIdx = Math.min(totalLines, cursorLine + 80);
		const bodySnippet = allLines.slice(startIdx, endIdx).join("\n");
		const selBlock = selectedText ? `\n\n[선택된 코드]\n\`\`\`${lang}\n${selectedText}\n\`\`\`` : "";
		return {
			body: [
				`[첨부 파일: ${fileName} (총 ${totalLines}줄 중 상단 1~40줄 + ${startIdx + 1}~${endIdx}줄 발췌)]`,
				`\`\`\`${lang}`,
				headLines,
				startIdx > 40 ? `\n// ... (${startIdx - 40}줄 생략) ...\n` : "",
				bodySnippet,
				"```"
			].filter(Boolean).join("\n") + selBlock,
			summary: `${fileName}(발췌 ${40 + (endIdx - startIdx)}/${totalLines}줄)`
		};
	}
	const cursorSection = isActiveEditor ? doc.sections.find((s) => cursorLine >= s.startLine && cursorLine <= s.endLine) : void 0;
	const { selected, reasons } = selectRelevantIniSections(doc.sections, userPrompt, siblingFileNames, cursorSection);
	const outlineText = buildDocumentOutline(context, fullText);
	const excerptBlocks = [];
	if (selectedText) excerptBlocks.push(`; [선택된 코드]\n${selectedText}`);
	for (const sec of selected) {
		const tag = reasons.get(sec.name) || "관련 섹션";
		excerptBlocks.push(`; [${tag}: ${sec.name}]\n${sec.fullText}`);
	}
	const smartContextBody = [
		`[첨부 파일: ${fileName} - 스마트 발췌 (${selected.length}/${doc.sections.length}개 섹션, 추가 섹션이 필요하면 read_ini_section 도구를 호출하세요)]`,
		outlineText,
		"",
		"[관련 섹션 본문]",
		`\`\`\`ini`,
		excerptBlocks.join("\n\n"),
		"```"
	].join("\n");
	const sentLines = smartContextBody.split("\n").length;
	const savingsPercent = totalLines > 0 ? Math.max(0, Math.round((totalLines - sentLines) / totalLines * 100)) : 0;
	return {
		body: smartContextBody,
		summary: `${fileName}(스마트 ${selected.length}/${doc.sections.length}섹션, ${savingsPercent}% 절감)`
	};
}
var WORKSPACE_MAP_KEY = "__workspace_map__";
async function buildWorkspaceMapText(context) {
	const curFolder = typeof context.workspace.getCurrentFolder === "function" ? context.workspace.getCurrentFolder() : null;
	const curFile = context.workspace.getCurrentFile();
	const openTabs = typeof context.workspace.getOpenTabs === "function" ? context.workspace.getOpenTabs() : [];
	const lines = [];
	const headerParts = [];
	if (curFolder) headerParts.push(`모드 폴더: ${curFolder}`);
	if (curFile) headerParts.push(`현재 활성 탭: ${curFile.name}`);
	if (headerParts.length === 0 && openTabs.length === 0) return {
		text: "",
		shortDetail: ""
	};
	lines.push(`[워크스페이스 지도: ${headerParts.join(" | ") || "열린 탭"}]`);
	if (openTabs.length > 0) {
		const tabNames = openTabs.filter((t) => !t.kind || t.kind === "text" || t.kind === "editor").map((t) => t.title).slice(0, 15);
		if (tabNames.length > 0) lines.push(`- 열린 탭: ${tabNames.join(", ")}`);
	}
	let fileCount = 0;
	if (curFolder && typeof context.workspace.findFiles === "function") try {
		const found = await context.workspace.findFiles("**/*.{ini,hlsl,fx,fxh,py,json,txt}", { maxResults: 35 });
		const normFolder = curFolder.replace(/\\/g, "/").replace(/\/+$/, "");
		const relList = found.map((f) => {
			const nf = f.replace(/\\/g, "/");
			return nf.toLowerCase().startsWith(normFolder.toLowerCase() + "/") ? nf.slice(normFolder.length + 1) : nf;
		});
		fileCount = relList.length;
		if (relList.length > 0) lines.push(`- 폴더 주요 파일 (${relList.length}개): ${relList.join(", ")}`);
	} catch {}
	lines.push("- 추가 파일/섹션이 필요하면 list_workspace_files, search_workspace, list_ini_sections, read_ini_section, read_file_lines 도구를 호출하세요.");
	const shortDetail = fileCount > 0 ? `워크스페이스 ${fileCount}개 파일 지도` : curFile ? `활성: ${curFile.name}` : "";
	return {
		text: lines.join("\n"),
		shortDetail
	};
}
/**
* 명시적으로 첨부된 파일 목록과 가벼운 워크스페이스 지도를 기반으로 프롬프트 컨텍스트를 생성합니다.
* 같은 대화 세션 내에서 이미 동일한 내용을 전송한 파일(및 워크스페이스 지도)은 중복 전송을 생략하여 토큰을 절약합니다.
*/
async function buildAttachmentsContext(context, userPrompt, mode, attachments, sentSnapshots) {
	const updatedSnapshots = /* @__PURE__ */ new Map();
	const blocks = [];
	const summaries = [];
	let reusedCount = 0;
	const wsMap = await buildWorkspaceMapText(context);
	if (wsMap.text) {
		const mapHash = hashText(wsMap.text);
		const prevMap = sentSnapshots.get(WORKSPACE_MAP_KEY);
		if (!prevMap || prevMap.hash !== mapHash) {
			blocks.push(wsMap.text);
			updatedSnapshots.set(WORKSPACE_MAP_KEY, {
				hash: mapHash,
				mode: "smart"
			});
		}
	}
	if (!attachments || attachments.length === 0) {
		if (blocks.length > 0) return {
			promptText: `${userPrompt}\n\n${blocks.join("\n\n")}`,
			detail: `첨부 없음 (${wsMap.shortDetail || "폴더 도구 탐색 가능"})`,
			updatedSnapshots,
			reusedCount: 0
		};
		return {
			promptText: userPrompt,
			detail: "첨부 파일 없음 (대화만 전송)",
			updatedSnapshots,
			reusedCount: 0
		};
	}
	const activeFile = context.workspace.getCurrentFile();
	const activePathNorm = (activeFile?.path || "").replace(/\\/g, "/").toLowerCase();
	for (const item of attachments) {
		const itemPathNorm = (item.path || "").replace(/\\/g, "/").toLowerCase();
		const isActiveEditor = !item.path && !activeFile?.path || !!itemPathNorm && itemPathNorm === activePathNorm || !item.path && item.name === activeFile?.name;
		let fullText = "";
		try {
			if (isActiveEditor) fullText = context.editor.getText();
			else if (item.path && typeof context.workspace.readTextFile === "function") fullText = await context.workspace.readTextFile(item.path);
			else fullText = context.editor.getText();
		} catch {
			summaries.push(`${item.name}(읽기 실패)`);
			continue;
		}
		const contentHash = hashText(fullText);
		const prev = sentSnapshots.get(item.key);
		if (!!prev && prev.hash === contentHash && (prev.mode === "full" || prev.mode === mode)) {
			reusedCount++;
			blocks.push(`[참고 파일: ${item.name} — 이전 대화에서 전달한 내용과 동일(변경 없음, 중복 생략)]`);
			summaries.push(`${item.name}(변경없음·생략)`);
			continue;
		}
		const siblingNames = attachments.filter((a) => a.key !== item.key).map((a) => a.name);
		const formatted = formatSingleFileContext(context, item.name, fullText, userPrompt, mode, isActiveEditor, siblingNames);
		blocks.push(formatted.body);
		summaries.push(formatted.summary);
		updatedSnapshots.set(item.key, {
			hash: contentHash,
			mode
		});
	}
	if (blocks.length === 0) return {
		promptText: userPrompt,
		detail: "첨부 파일 읽기 실패",
		updatedSnapshots,
		reusedCount
	};
	return {
		promptText: `${userPrompt}\n\n${blocks.join("\n\n")}`,
		detail: summaries.join(", "),
		updatedSnapshots,
		reusedCount
	};
}
//#endregion
//#region default-plugins/ai-assistant/tools.ts
var AGENT_TOOLS = [
	{
		type: "function",
		function: {
			name: "list_workspace_files",
			description: "현재 열려 있는 모드 워크스페이스 폴더 내 파일 목록(.ini, .hlsl, .dds, .buf 등)을 조회합니다. 사용자가 파일을 따로 첨부하지 않았을 때 폴더 구조를 파악하는 데 사용하세요.",
			parameters: {
				type: "object",
				properties: { pattern: {
					type: "string",
					description: "선택적 glob 필터 패턴 (예: \"**/*.ini\", \"**/*.hlsl\", 기본값 \"**/*\")"
				} },
				required: []
			}
		}
	},
	{
		type: "function",
		function: {
			name: "list_ini_sections",
			description: "지정한 INI 파일(생략 시 현재 열린 파일)에 선언된 모든 섹션 목록, 그룹, hash/key 속성, 라인 번호와 전역 변수 목록을 반환합니다.",
			parameters: {
				type: "object",
				properties: { file: {
					type: "string",
					description: "조회할 INI 파일명 또는 경로 (생략하면 현재 활성 파일)"
				} },
				required: []
			}
		}
	},
	{
		type: "function",
		function: {
			name: "read_ini_section",
			description: "INI 파일에서 특정 섹션 이름(예: CustomShaderRobinSheer, TextureOverrideBody, Constants)의 전체 원문을 읽어옵니다.",
			parameters: {
				type: "object",
				properties: {
					sectionName: {
						type: "string",
						description: "읽을 INI 섹션 이름 (대괄호 [] 제외)"
					},
					file: {
						type: "string",
						description: "대상 INI 파일명 또는 경로 (생략하면 현재 활성 파일 또는 첨부된 INI 파일)"
					}
				},
				required: ["sectionName"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "read_file_lines",
			description: "첨부된 파일, 열린 탭, 또는 워크스페이스 내 텍스트 파일(.hlsl, .ini, .py 등)의 지정된 라인 범위 내용을 줄 번호와 함께 읽습니다.",
			parameters: {
				type: "object",
				properties: {
					file: {
						type: "string",
						description: "읽을 파일명 또는 경로 (예: RobinSheerFabric.hlsl, mod.ini)"
					},
					startLine: {
						type: "integer",
						description: "시작 라인 번호 (1-based, 기본값 1)"
					},
					endLine: {
						type: "integer",
						description: "끝 라인 번호 (1-based, 최대 200줄씩 읽기 권장)"
					}
				},
				required: ["file"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "search_workspace",
			description: "열린 탭과 워크스페이스 폴더 전체에서 특정 문자열(해시, 변수명, 섹션명, 셰이더 파일명 등)을 검색합니다.",
			parameters: {
				type: "object",
				properties: { query: {
					type: "string",
					description: "검색할 문자열 또는 심볼명"
				} },
				required: ["query"]
			}
		}
	},
	{
		type: "function",
		function: {
			name: "get_mod_slots",
			description: "현재 열린 모드의 파츠(Body, Head, Dress 등), 각 파츠에 연결된 텍스처 슬롯(ps-t0, ps-t1, ZZMI SlotFix 등), 그리고 폴더에서 감지된 DDS 텍스처 파일 목록을 조회합니다.",
			parameters: {
				type: "object",
				properties: {},
				required: []
			}
		}
	},
	{
		type: "function",
		function: {
			name: "get_ini_symbols",
			description: "지정한 INI 파일(생략 시 현재 활성 파일)에 선언된 모든 전역/지역 변수($var), Resource 섹션, CommandList 섹션 목록을 요약 반환합니다.",
			parameters: {
				type: "object",
				properties: { file: {
					type: "string",
					description: "대상 INI 파일명 또는 경로 (생략하면 현재 활성 파일)"
				} },
				required: []
			}
		}
	}
];
async function resolveAndReadFile(context, requestedFile, attachedFiles, preferIni = false) {
	const activeFile = context.workspace.getCurrentFile();
	const activeName = activeFile?.name || "document.ini";
	const activePath = activeFile?.path || null;
	const norm = (p) => p.replace(/\\/g, "/").toLowerCase();
	const base = (p) => (p.replace(/\\/g, "/").split("/").pop() || p).toLowerCase();
	if (!requestedFile || !requestedFile.trim()) {
		if (preferIni && !/\.(ini|cfg)$/i.test(activeName)) {
			const attachedIni = attachedFiles.find((f) => /\.(ini|cfg)$/i.test(f.name));
			if (attachedIni && attachedIni.path && typeof context.workspace.readTextFile === "function") try {
				const text = await context.workspace.readTextFile(attachedIni.path);
				return {
					name: attachedIni.name,
					text
				};
			} catch {}
		}
		return {
			name: activeName,
			text: context.editor.getText()
		};
	}
	const target = requestedFile.trim();
	const targetNorm = norm(target);
	const targetBase = base(target);
	if (activePath && (norm(activePath) === targetNorm || norm(activePath).endsWith(`/${targetNorm}`)) || base(activeName) === targetBase) return {
		name: activeName,
		text: context.editor.getText()
	};
	const matchedAttached = attachedFiles.find((f) => f.path && (norm(f.path) === targetNorm || norm(f.path).endsWith(`/${targetNorm}`)) || base(f.name) === targetBase);
	if (matchedAttached?.path && typeof context.workspace.readTextFile === "function") try {
		const text = await context.workspace.readTextFile(matchedAttached.path);
		return {
			name: matchedAttached.name,
			text
		};
	} catch {}
	const matchedTab = (typeof context.workspace.getOpenTabs === "function" ? context.workspace.getOpenTabs() : []).find((t) => t.path && (norm(t.path) === targetNorm || norm(t.path).endsWith(`/${targetNorm}`)) || base(t.title) === targetBase);
	if (matchedTab?.path && typeof context.workspace.readTextFile === "function") try {
		const text = await context.workspace.readTextFile(matchedTab.path);
		return {
			name: matchedTab.title,
			text
		};
	} catch {}
	if (typeof context.workspace.readTextFile === "function") {
		try {
			const text = await context.workspace.readTextFile(target);
			return {
				name: target.split(/[\\/]/).pop() || target,
				text
			};
		} catch {}
		if (typeof context.workspace.findFiles === "function") try {
			const found = await context.workspace.findFiles(`**/${targetBase}`, { maxResults: 3 });
			if (found.length > 0) {
				const text = await context.workspace.readTextFile(found[0]);
				return {
					name: found[0].split(/[\\/]/).pop() || targetBase,
					text
				};
			}
		} catch {}
	}
	return null;
}
async function executeAgentTool(context, toolName, rawArgs, attachedFiles) {
	let args = {};
	try {
		args = rawArgs && rawArgs.trim() ? JSON.parse(rawArgs) : {};
	} catch {
		return {
			content: `도구 인자 JSON 파싱 실패: ${rawArgs}`,
			log: {
				toolName,
				argsSummary: rawArgs.slice(0, 60),
				resultSummary: "인자 파싱 오류",
				ok: false
			}
		};
	}
	if (toolName === "list_workspace_files") {
		const pattern = typeof args.pattern === "string" && args.pattern.trim() ? args.pattern.trim() : "**/*";
		const curFolder = typeof context.workspace.getCurrentFolder === "function" ? context.workspace.getCurrentFolder() : null;
		if (!curFolder || typeof context.workspace.findFiles !== "function") {
			const openTabs = typeof context.workspace.getOpenTabs === "function" ? context.workspace.getOpenTabs() : [];
			if (openTabs.length === 0) return {
				content: "현재 열려 있는 모드 폴더나 탭이 없습니다.",
				log: {
					toolName,
					argsSummary: pattern,
					resultSummary: "열린 폴더 없음",
					ok: false
				}
			};
			const tabList = openTabs.map((t) => `- ${t.title}${t.path ? ` (${t.path})` : ""}`).join("\n");
			return {
				content: `[열린 폴더 없음 — 현재 열린 탭 ${openTabs.length}개]\n${tabList}`,
				log: {
					toolName,
					argsSummary: pattern,
					resultSummary: `열린 탭 ${openTabs.length}개 반환`,
					ok: true
				}
			};
		}
		try {
			const files = await context.workspace.findFiles(pattern, { maxResults: 80 });
			const normFolder = curFolder.replace(/\\/g, "/").replace(/\/+$/, "");
			const relList = files.map((f) => {
				const nf = f.replace(/\\/g, "/");
				return nf.toLowerCase().startsWith(normFolder.toLowerCase() + "/") ? nf.slice(normFolder.length + 1) : nf;
			});
			return {
				content: `[워크스페이스 폴더: ${curFolder} — 패턴 "${pattern}" 일치 ${relList.length}개]\n${relList.join("\n") || "(파일 없음)"}`,
				log: {
					toolName,
					argsSummary: pattern,
					resultSummary: `${relList.length}개 파일 조회`,
					ok: true
				}
			};
		} catch (err) {
			return {
				content: `워크스페이스 파일 조회 실패: ${err?.message || err}`,
				log: {
					toolName,
					argsSummary: pattern,
					resultSummary: "조회 오류",
					ok: false
				}
			};
		}
	}
	if (toolName === "list_ini_sections") {
		const fileArg = typeof args.file === "string" ? args.file : void 0;
		const loaded = await resolveAndReadFile(context, fileArg, attachedFiles, true);
		if (!loaded) return {
			content: `파일을 찾을 수 없습니다: ${fileArg || "(현재 파일)"}`,
			log: {
				toolName,
				argsSummary: fileArg || "현재 파일",
				resultSummary: "파일 없음",
				ok: false
			}
		};
		const doc = context.ini.parse(loaded.text);
		const lines = doc.sections.map((s) => {
			const grp = context.ini.classifySection(s.name);
			const prop = s.properties["hash"] ? `hash=${s.properties["hash"]}` : s.properties["key"] ? `key=${s.properties["key"]}` : s.properties["ps"] ? `ps=${s.properties["ps"]}` : "";
			return `[${s.name}] (${grp}${prop ? `, ${prop}` : ""}, L${s.startLine}-${s.endLine})`;
		});
		return {
			content: `[${loaded.name} 섹션 목록 — 총 ${doc.sections.length}개]\n${lines.join("\n")}`,
			log: {
				toolName,
				argsSummary: loaded.name,
				resultSummary: `${doc.sections.length}개 섹션 목차 조회`,
				ok: true
			}
		};
	}
	if (toolName === "read_ini_section") {
		const sectionName = String(args.sectionName || "").trim().replace(/^\[|\]$/g, "");
		const fileArg = typeof args.file === "string" ? args.file : void 0;
		if (!sectionName) return {
			content: "sectionName 인자가 필요합니다.",
			log: {
				toolName,
				argsSummary: "(비어 있음)",
				resultSummary: "인자 누락",
				ok: false
			}
		};
		const loaded = await resolveAndReadFile(context, fileArg, attachedFiles, true);
		if (!loaded) return {
			content: `파일을 찾을 수 없습니다: ${fileArg || "(현재 파일)"}`,
			log: {
				toolName,
				argsSummary: `${fileArg || ""} [${sectionName}]`,
				resultSummary: "파일 없음",
				ok: false
			}
		};
		const doc = context.ini.parse(loaded.text);
		const lowerTarget = sectionName.toLowerCase();
		let found = doc.sections.find((s) => s.name.toLowerCase() === lowerTarget);
		if (!found) found = doc.sections.find((s) => s.name.toLowerCase().includes(lowerTarget));
		if (!found) {
			const similar = doc.sections.map((s) => s.name).filter((n) => n.toLowerCase().includes(lowerTarget.slice(0, 4))).slice(0, 8);
			return {
				content: `"${loaded.name}"에서 섹션 [${sectionName}]을 찾을 수 없습니다.${similar.length > 0 ? ` 유사 섹션: ${similar.join(", ")}` : ""}`,
				log: {
					toolName,
					argsSummary: `${loaded.name} [${sectionName}]`,
					resultSummary: "섹션 없음",
					ok: false
				}
			};
		}
		const lineCount = found.fullText.split("\n").length;
		return {
			content: `[${loaded.name} — [${found.name}] (L${found.startLine}-${found.endLine})]\n${found.fullText}`,
			log: {
				toolName,
				argsSummary: `${loaded.name} [${found.name}]`,
				resultSummary: `${lineCount}줄 읽음 (L${found.startLine}-${found.endLine})`,
				ok: true
			}
		};
	}
	if (toolName === "read_file_lines") {
		const fileArg = String(args.file || "").trim();
		const loaded = await resolveAndReadFile(context, fileArg, attachedFiles, false);
		if (!loaded) return {
			content: `파일을 찾을 수 없습니다: ${fileArg}`,
			log: {
				toolName,
				argsSummary: fileArg,
				resultSummary: "파일 없음",
				ok: false
			}
		};
		const allLines = loaded.text.split(/\r?\n/);
		const total = allLines.length;
		const start = Math.max(1, Number(args.startLine) || 1);
		const maxEnd = Math.min(total, start + 199);
		const end = args.endLine ? Math.min(maxEnd, Math.max(start, Number(args.endLine))) : Math.min(total, start + 149);
		const numbered = allLines.slice(start - 1, end).map((line, idx) => `${start + idx}: ${line}`).join("\n");
		return {
			content: `[${loaded.name} L${start}-${end} / 총 ${total}줄]\n${numbered}`,
			log: {
				toolName,
				argsSummary: `${loaded.name} L${start}-${end}`,
				resultSummary: `${end - start + 1}줄 읽음 (총 ${total}줄)`,
				ok: true
			}
		};
	}
	if (toolName === "search_workspace") {
		const query = String(args.query || "").trim();
		if (!query) return {
			content: "query 인자가 필요합니다.",
			log: {
				toolName,
				argsSummary: "(비어 있음)",
				resultSummary: "인자 누락",
				ok: false
			}
		};
		if (typeof context.workspace.search !== "function") return {
			content: "현재 환경에서는 워크스페이스 검색 API를 사용할 수 없습니다.",
			log: {
				toolName,
				argsSummary: query,
				resultSummary: "검색 미지원",
				ok: false
			}
		};
		try {
			const results = await context.workspace.search(query, { caseSensitive: false });
			const top = results.slice(0, 25);
			if (top.length === 0) return {
				content: `"${query}"에 대한 검색 결과가 없습니다.`,
				log: {
					toolName,
					argsSummary: query,
					resultSummary: "0건 일치",
					ok: true
				}
			};
			const formatted = top.map((r) => `${r.fileName}:${r.line}: ${r.lineContent.trim()}`).join("\n");
			return {
				content: `[워크스페이스 검색 "${query}" — 총 ${results.length}건 중 상위 ${top.length}건]\n${formatted}`,
				log: {
					toolName,
					argsSummary: query,
					resultSummary: `${results.length}건 발견`,
					ok: true
				}
			};
		} catch (err) {
			return {
				content: `검색 실패: ${err?.message || err}`,
				log: {
					toolName,
					argsSummary: query,
					resultSummary: "검색 오류",
					ok: false
				}
			};
		}
	}
	if (toolName === "get_mod_slots") {
		if (!context.slots || typeof context.slots.getSlots !== "function") return {
			content: "현재 환경에서는 모드 슬롯 정보를 조회할 수 없습니다.",
			log: {
				toolName,
				argsSummary: "slots",
				resultSummary: "슬롯 API 미지원",
				ok: false
			}
		};
		try {
			let slots = context.slots.getSlots();
			if ((!slots || slots.length === 0) && typeof context.slots.refreshSlots === "function") slots = await context.slots.refreshSlots();
			const textures = typeof context.slots.getDetectedTextureFiles === "function" ? context.slots.getDetectedTextureFiles() : [];
			const lines = [];
			lines.push(`[모드 파츠 및 텍스처 슬롯 분석 — 파츠 ${slots.length}개, 감지된 텍스처 ${textures.length}개]`);
			for (const s of slots) {
				const texList = (s.textureSlots || []).map((t) => `${t.slotId || t.slotType}=${t.textureFile || t.resourceRef || "?"}`).join(", ");
				const extra = [s.hash ? `hash=${s.hash}` : "", s.drawIndexed ? `drawindexed=${s.drawIndexed}` : ""].filter(Boolean).join(", ");
				lines.push(`- 파츠 "${s.partName || s.part}" [${s.sectionName || ""}]${extra ? ` (${extra})` : ""}${texList ? `: ${texList}` : ""}`);
			}
			if (textures.length > 0) lines.push(`- 감지된 텍스처 파일 (최대 30개): ${textures.slice(0, 30).join(", ")}`);
			return {
				content: lines.join("\n"),
				log: {
					toolName,
					argsSummary: "모드 슬롯",
					resultSummary: `파츠 ${slots.length}개, 텍스처 ${textures.length}개 조회`,
					ok: true
				}
			};
		} catch (err) {
			return {
				content: `슬롯 조회 실패: ${err?.message || err}`,
				log: {
					toolName,
					argsSummary: "모드 슬롯",
					resultSummary: "조회 오류",
					ok: false
				}
			};
		}
	}
	if (toolName === "get_ini_symbols") {
		const fileArg = typeof args.file === "string" ? args.file : void 0;
		const loaded = await resolveAndReadFile(context, fileArg, attachedFiles, true);
		if (!loaded) return {
			content: `파일을 찾을 수 없습니다: ${fileArg || "(현재 파일)"}`,
			log: {
				toolName,
				argsSummary: fileArg || "현재 파일",
				resultSummary: "파일 없음",
				ok: false
			}
		};
		const syms = context.ini.extractSymbols(loaded.text);
		const varList = Object.entries(syms.variables || {}).map(([k, v]) => `$${k}${v ? ` (${v})` : ""}`);
		return {
			content: [
				`[${loaded.name} 심볼 요약]`,
				`- 변수 (${varList.length}개): ${varList.slice(0, 40).join(", ") || "없음"}`,
				`- CommandList (${syms.commandLists.length}개): ${syms.commandLists.slice(0, 40).join(", ") || "없음"}`,
				`- Resource (${syms.resources.length}개): ${syms.resources.slice(0, 40).join(", ") || "없음"}`
			].join("\n"),
			log: {
				toolName,
				argsSummary: loaded.name,
				resultSummary: `변수 ${varList.length}, CL ${syms.commandLists.length}, Res ${syms.resources.length}`,
				ok: true
			}
		};
	}
	return {
		content: `알 수 없는 도구입니다: ${toolName}`,
		log: {
			toolName,
			argsSummary: rawArgs.slice(0, 40),
			resultSummary: "알 수 없는 도구",
			ok: false
		}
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
function buildUserMessageContent(text, images) {
	if (!images || images.length === 0) return text;
	const parts = [{
		type: "text",
		text
	}];
	for (const img of images) if (img?.dataUrl) parts.push({
		type: "image_url",
		image_url: { url: img.dataUrl }
	});
	return parts;
}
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
async function callSingleChatTurn(params) {
	const { context, apiUrl, apiKey, model, messages, tools, signal, onDelta, onRetryStep, onRetryWaitDone } = params;
	const headers = buildAuthHeaders(apiUrl, apiKey);
	const isReasoningModel = /^(?:o[134](?:-|$)|deepseek-reasoner)/i.test(model);
	const requestBody = {
		model,
		messages,
		stream: true
	};
	if (!isReasoningModel) requestBody.temperature = .3;
	if (tools && tools.length > 0) {
		requestBody.tools = tools;
		requestBody.tool_choice = "auto";
	}
	const maxRetries = 2;
	let attempt = 0;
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
				const toolCalls = Array.isArray(msg?.tool_calls) && msg.tool_calls.length > 0 ? msg.tool_calls.map((tc, i) => ({
					id: tc.id || `call_${Date.now()}_${i}`,
					type: "function",
					function: {
						name: tc.function?.name || "",
						arguments: typeof tc.function?.arguments === "string" ? tc.function.arguments : JSON.stringify(tc.function?.arguments || {})
					},
					...tc.extra_content ? { extra_content: tc.extra_content } : {}
				})) : void 0;
				const split = splitThinkingContent(rawContent);
				const finalReasoning = [rawReasoning, split.reasoning].filter(Boolean).join("\n\n").trim();
				const finalContent = split.content || (toolCalls ? "" : "(응답 없음)");
				if (!toolCalls && finalContent) onDelta?.(finalContent, finalReasoning);
				return {
					content: finalContent,
					reasoning: finalReasoning,
					toolCalls,
					...msg?.extra_content ? { extraContent: msg.extra_content } : {}
				};
			}
			const reader = res.body.getReader();
			const decoder = new TextDecoder("utf-8");
			let buffer = "";
			let rawContentAcc = "";
			let rawReasoningAcc = "";
			let messageExtraContent;
			const toolCallsMap = /* @__PURE__ */ new Map();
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
				let textUpdated = false;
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
							textUpdated = true;
						}
						const rChunk = typeof delta.reasoning_content === "string" ? delta.reasoning_content : typeof delta.reasoning === "string" ? delta.reasoning : "";
						if (rChunk.length > 0) {
							rawReasoningAcc += rChunk;
							textUpdated = true;
						}
						if (delta.extra_content && typeof delta.extra_content === "object") messageExtraContent = {
							...messageExtraContent || {},
							...delta.extra_content
						};
						if (Array.isArray(delta.tool_calls)) for (const tcDelta of delta.tool_calls) {
							const idx = typeof tcDelta.index === "number" ? tcDelta.index : toolCallsMap.size;
							let entry = toolCallsMap.get(idx);
							if (!entry) {
								entry = {
									id: tcDelta.id || `call_${Date.now()}_${idx}`,
									type: "function",
									function: {
										name: "",
										arguments: ""
									}
								};
								toolCallsMap.set(idx, entry);
							}
							if (tcDelta.id) entry.id = tcDelta.id;
							if (tcDelta.function?.name) entry.function.name += tcDelta.function.name;
							if (tcDelta.function?.arguments) entry.function.arguments += tcDelta.function.arguments;
							if (tcDelta.extra_content && typeof tcDelta.extra_content === "object") entry.extra_content = {
								...entry.extra_content || {},
								...tcDelta.extra_content,
								...tcDelta.extra_content.google ? { google: {
									...entry.extra_content?.google || {},
									...tcDelta.extra_content.google
								} } : {}
							};
						}
					} catch {}
				}
				if (textUpdated && onDelta) {
					const split = splitThinkingContent(rawContentAcc);
					const combinedReasoning = [rawReasoningAcc, split.reasoning].filter(Boolean).join("\n\n").trim();
					onDelta(split.content, combinedReasoning);
				}
			}
			const assembledToolCalls = Array.from(toolCallsMap.entries()).sort((a, b) => a[0] - b[0]).map(([, item]) => item).filter((tc) => Boolean(tc.function.name));
			const split = splitThinkingContent(rawContentAcc);
			const finalReasoning = [rawReasoningAcc, split.reasoning].filter(Boolean).join("\n\n").trim();
			return {
				content: split.content || (assembledToolCalls.length > 0 ? "" : "(응답 없음)"),
				reasoning: finalReasoning,
				toolCalls: assembledToolCalls.length > 0 ? assembledToolCalls : void 0,
				...messageExtraContent ? { extraContent: messageExtraContent } : {}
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
async function callAiChatApi(options) {
	const { context, apiUrl, apiKey, model, userPromptWithContext, images = [], history = [], attachedFiles = [], enableTools = true, signal, onDelta, onToolActivity, onRetryStep, onRetryWaitDone } = options;
	const userContent = buildUserMessageContent(userPromptWithContext, images);
	const messages = [
		{
			role: "system",
			content: SYSTEM_PROMPT
		},
		...history,
		{
			role: "user",
			content: userContent
		}
	];
	const MAX_TOOL_ROUNDS = 6;
	const toolLogs = [];
	let toolsEnabled = enableTools;
	const reasoningParts = [];
	context.logger?.info(`AI 에이전트 요청 전송: 모델=${model}, 히스토리=${history.length}개, 이미지=${images.length}장, 도구=${toolsEnabled ? "ON" : "OFF"}`);
	for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
		let turnRes;
		try {
			turnRes = await callSingleChatTurn({
				context,
				apiUrl,
				apiKey,
				model,
				messages,
				tools: toolsEnabled ? AGENT_TOOLS : void 0,
				signal,
				onDelta,
				onRetryStep,
				onRetryWaitDone
			});
		} catch (err) {
			const msg = String(err?.message || err);
			if (toolsEnabled && round === 0 && /API 오류 \((?:400|404|422)\)/i.test(msg) && /tool|function|unsupported|not support/i.test(msg)) {
				context.logger?.info(`모델(${model})이 Tool Calling을 지원하지 않아 일반 모드로 자동 폴백합니다.`);
				toolsEnabled = false;
				turnRes = await callSingleChatTurn({
					context,
					apiUrl,
					apiKey,
					model,
					messages,
					tools: void 0,
					signal,
					onDelta,
					onRetryStep,
					onRetryWaitDone
				});
			} else throw err;
		}
		if (turnRes.reasoning) reasoningParts.push(turnRes.reasoning);
		if (!turnRes.toolCalls || turnRes.toolCalls.length === 0) {
			context.logger?.info(`AI 응답 완료 (길이: ${turnRes.content.length}자, 도구 호출: ${toolLogs.length}회)`);
			return {
				content: turnRes.content,
				reasoning: reasoningParts.join("\n\n").trim(),
				toolLogs: toolLogs.length > 0 ? toolLogs : void 0
			};
		}
		messages.push({
			role: "assistant",
			content: turnRes.content || null,
			tool_calls: turnRes.toolCalls,
			...turnRes.extraContent ? { extra_content: turnRes.extraContent } : {}
		});
		for (const tc of turnRes.toolCalls) {
			if (signal.aborted) throw new DOMException("Aborted", "AbortError");
			onToolActivity?.("start", tc.function.name, tc.function.arguments);
			const execResult = await executeAgentTool(context, tc.function.name, tc.function.arguments, attachedFiles);
			toolLogs.push(execResult.log);
			onToolActivity?.("done", tc.function.name, `${execResult.log.argsSummary} → ${execResult.log.resultSummary}`);
			messages.push({
				role: "tool",
				tool_call_id: tc.id,
				name: tc.function.name,
				content: execResult.content
			});
		}
	}
	const finalRes = await callSingleChatTurn({
		context,
		apiUrl,
		apiKey,
		model,
		messages,
		tools: void 0,
		signal,
		onDelta,
		onRetryStep,
		onRetryWaitDone
	});
	if (finalRes.reasoning) reasoningParts.push(finalRes.reasoning);
	return {
		content: finalRes.content,
		reasoning: reasoningParts.join("\n\n").trim(),
		toolLogs: toolLogs.length > 0 ? toolLogs : void 0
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
var LANG_EXT_GROUPS = {
	ini: ["ini", "cfg"],
	cfg: ["ini", "cfg"],
	migoto: ["ini", "cfg"],
	hlsl: [
		"hlsl",
		"fx",
		"fxh",
		"psh",
		"vsh",
		"glsl"
	],
	fx: [
		"hlsl",
		"fx",
		"fxh"
	],
	glsl: ["glsl", "hlsl"],
	py: ["py"],
	python: ["py"],
	json: ["json"],
	js: [
		"js",
		"mjs",
		"cjs"
	],
	javascript: [
		"js",
		"mjs",
		"cjs"
	],
	ts: ["ts", "mts"],
	typescript: ["ts", "mts"],
	txt: ["txt", "md"]
};
function getFileExt(fileName) {
	const clean = fileName.split(/[\\/]/).pop() || fileName;
	const dot = clean.lastIndexOf(".");
	return dot !== -1 ? clean.slice(dot + 1).toLowerCase() : "";
}
function isIniFileName(fileName) {
	const ext = getFileExt(fileName);
	return ext === "ini" || ext === "cfg";
}
function isLangMatchingFile(lang, fileName) {
	const normLang = (lang || "").trim().toLowerCase();
	const ext = getFileExt(fileName);
	if (!normLang || !ext) return true;
	const exts = LANG_EXT_GROUPS[normLang];
	if (!exts) return ext === normLang;
	return exts.includes(ext);
}
function stripOuterCodeFence(raw) {
	const trimmed = raw.trim();
	const m = /^```[^\r\n]*\r?\n([\s\S]*?)```$/m.exec(trimmed);
	if (m && trimmed.startsWith("```") && trimmed.endsWith("```")) return m[1].trim();
	return trimmed;
}
function parseTagAttributes(attrStr) {
	const attrs = {};
	const re = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
	let m;
	while ((m = re.exec(attrStr)) !== null) attrs[m[1].toLowerCase()] = (m[2] ?? m[3] ?? m[4] ?? "").trim();
	return attrs;
}
/**
* AI 응답 텍스트를 사용자 코멘트 세그먼트와 구조화된 <migoto-edit> 작업 세그먼트로 분리합니다.
* 스트리밍 중 아직 닫히지 않은 <migoto-edit ...> 태그도 안전하게 처리합니다.
*/
function parseMigotoResponseSegments(text, isStreaming = false) {
	const segments = [];
	const completeRe = /<migoto-edit\b([^>]*)>([\s\S]*?)<\/migoto-edit>/gi;
	let lastIdx = 0;
	let match;
	while ((match = completeRe.exec(text)) !== null) {
		const before = text.slice(lastIdx, match.index);
		if (before.trim()) segments.push({
			type: "comment",
			text: before
		});
		const attrs = parseTagAttributes(match[1] || "");
		const file = attrs.file || "";
		const mode = attrs.mode === "replace" || attrs.mode === "merge" || attrs.mode === "patch" || attrs.mode === "create" ? attrs.mode : file && !isIniFileName(file) ? "replace" : "merge";
		const summary = attrs.summary || "";
		const code = stripOuterCodeFence(match[2] || "");
		segments.push({
			type: "edit",
			action: {
				file,
				mode,
				summary,
				code
			}
		});
		lastIdx = match.index + match[0].length;
	}
	const tail = text.slice(lastIdx);
	if (tail) {
		const openMatch = isStreaming ? /<migoto-edit\b([^>]*)>([\s\S]*)$/i.exec(tail) : null;
		if (openMatch) {
			const beforeOpen = tail.slice(0, openMatch.index);
			if (beforeOpen.trim()) segments.push({
				type: "comment",
				text: beforeOpen
			});
			const attrs = parseTagAttributes(openMatch[1] || "");
			const file = attrs.file || "";
			const mode = attrs.mode === "replace" || attrs.mode === "merge" || attrs.mode === "patch" || attrs.mode === "create" ? attrs.mode : file && !isIniFileName(file) ? "replace" : "merge";
			segments.push({
				type: "edit",
				action: {
					file,
					mode,
					summary: attrs.summary || "",
					code: (openMatch[2] || "").replace(/^\r?\n/, "")
				},
				isIncomplete: true
			});
		} else if (tail.trim()) {
			const cleanedTail = isStreaming ? tail.replace(/<migoto-edit\b[^>]*$/i, "") : tail;
			if (cleanedTail.trim()) segments.push({
				type: "comment",
				text: cleanedTail
			});
		}
	}
	return segments;
}
/**
* 코드 펜스 헤더(예: `hlsl:RobinSheerFabric.hlsl`), 직전 문맥, 첫 줄 주석에서 언어와 대상 파일명을 추론합니다.
*/
function parseCodeBlockMeta(fenceHeader, textBefore, codeContent) {
	const header = (fenceHeader || "").trim();
	let lang = "";
	let fileHint;
	if (header) {
		const colonIdx = header.indexOf(":");
		if (colonIdx !== -1) {
			lang = header.slice(0, colonIdx).trim().toLowerCase();
			fileHint = header.slice(colonIdx + 1).trim().replace(/^["'`]|["'`]$/g, "");
		} else if (/\s+/.test(header)) {
			const parts = header.split(/\s+/);
			lang = parts[0].toLowerCase();
			const second = parts[1]?.replace(/^["'`]|["'`]$/g, "");
			if (second && /\.[a-z0-9]{1,8}$/i.test(second)) fileHint = second;
		} else if (/\.[a-z0-9]{1,8}$/i.test(header)) {
			fileHint = header;
			lang = getFileExt(header);
		} else lang = header.toLowerCase();
	}
	if (!fileHint) {
		const firstLine = (codeContent.split(/\r?\n/, 1)[0] || "").trim();
		const commentMatch = /^(?:\/\/|;|#)\s*(?:file\s*:\s*)?([^\s"'`]+\.(?:ini|hlsl|fx|fxh|py|json|js|ts|txt|cfg))\b/i.exec(firstLine);
		if (commentMatch) fileHint = commentMatch[1];
	}
	if (!fileHint && textBefore) {
		const tailLines = textBefore.trim().split(/\r?\n/).slice(-2).join(" ");
		const mentionMatches = Array.from(tailLines.matchAll(/[`*]([a-zA-Z0-9_.\-\\/]+\.(?:ini|hlsl|fx|fxh|py|json|js|ts|txt|cfg))[`*]/gi));
		if (mentionMatches.length > 0) fileHint = mentionMatches[mentionMatches.length - 1][1];
	}
	if (!lang) {
		if (fileHint) lang = getFileExt(fileHint);
		else if (/^\s*\[(?:Constants|Key|Present|TextureOverride|ShaderOverride|Resource|CommandList|CustomShader)/im.test(codeContent)) lang = "ini";
		else if (/\b(?:float[234]|cbuffer|Texture2D|SamplerState|SV_Target|SV_Position|TEXCOORD\d*)\b/.test(codeContent)) lang = "hlsl";
	}
	return {
		lang,
		fileHint
	};
}
/**
* 코드 블록 또는 <migoto-edit>가 적용되어야 할 대상 파일을 첨부 파일 목록과 열린 탭에서 매칭합니다.
*/
function resolveTargetForCodeBlock(context, meta, attachedFiles = []) {
	const activeFile = context.workspace.getCurrentFile();
	const activeName = activeFile?.name || "document.ini";
	const activePath = activeFile?.path || null;
	const openTabs = typeof context.workspace.getOpenTabs === "function" ? context.workspace.getOpenTabs() : [];
	const norm = (p) => p.replace(/\\/g, "/").toLowerCase();
	const baseName = (p) => (p.replace(/\\/g, "/").split("/").pop() || p).toLowerCase();
	const findOpenTab = (path, name) => {
		const targetPath = path ? norm(path) : "";
		const targetBase = baseName(name);
		return openTabs.find((t) => {
			if (targetPath && t.path && norm(t.path) === targetPath) return true;
			if (baseName(t.title) === targetBase) return true;
			return false;
		});
	};
	const isSameAsActive = (path, name) => {
		if (path && activePath && norm(path) === norm(activePath)) return true;
		return baseName(name) === baseName(activeName);
	};
	const candidates = [];
	const seen = /* @__PURE__ */ new Set();
	for (const af of attachedFiles) {
		const key = norm(af.path || af.name);
		if (seen.has(key)) continue;
		seen.add(key);
		const tab = findOpenTab(af.path, af.name);
		candidates.push({
			name: af.name,
			path: af.path || tab?.path || null,
			tabId: tab?.id,
			isAttached: true
		});
	}
	for (const tab of openTabs) {
		if (tab.kind && tab.kind !== "text" && tab.kind !== "editor") continue;
		const key = norm(tab.path || tab.title);
		if (seen.has(key)) continue;
		seen.add(key);
		candidates.push({
			name: tab.title,
			path: tab.path,
			tabId: tab.id,
			isAttached: false
		});
	}
	if (meta.fileHint) {
		const hintNorm = norm(meta.fileHint);
		const hintBase = baseName(meta.fileHint);
		const matched = candidates.find((c) => c.path && (norm(c.path) === hintNorm || norm(c.path).endsWith(`/${hintNorm}`)) || baseName(c.name) === hintBase);
		if (matched) return {
			name: matched.name,
			path: matched.path,
			tabId: matched.tabId,
			isCurrentActive: isSameAsActive(matched.path, matched.name)
		};
		return {
			name: meta.fileHint.split(/[\\/]/).pop() || meta.fileHint,
			path: meta.fileHint,
			isCurrentActive: false
		};
	}
	if (meta.lang && !isLangMatchingFile(meta.lang, activeName)) {
		const langMatchedAttached = candidates.find((c) => c.isAttached && isLangMatchingFile(meta.lang, c.name));
		if (langMatchedAttached) return {
			name: langMatchedAttached.name,
			path: langMatchedAttached.path,
			tabId: langMatchedAttached.tabId,
			isCurrentActive: isSameAsActive(langMatchedAttached.path, langMatchedAttached.name)
		};
		const langMatchedTab = candidates.find((c) => isLangMatchingFile(meta.lang, c.name));
		if (langMatchedTab) return {
			name: langMatchedTab.name,
			path: langMatchedTab.path,
			tabId: langMatchedTab.tabId,
			isCurrentActive: isSameAsActive(langMatchedTab.path, langMatchedTab.name)
		};
		return {
			name: activeName,
			path: activePath,
			isCurrentActive: true,
			mismatchWarning: true
		};
	}
	return {
		name: activeName,
		path: activePath,
		isCurrentActive: true
	};
}
async function ensureTargetTabFocused(context, target, lang) {
	if (target.mismatchWarning) {
		if (!await context.ui.confirm({
			title: "대상 파일 형식 불일치",
			message: `이 코드(${lang.toUpperCase()})와 현재 열린 파일(${target.name})의 형식이 다릅니다.\n그래도 "${target.name}"에 적용할까요?`,
			confirmText: "적용",
			cancelText: "취소"
		})) return false;
	}
	if (!target.isCurrentActive) {
		if (target.tabId && typeof context.workspace.focusTab === "function") context.workspace.focusTab(target.tabId);
		else if (target.path && typeof context.workspace.openFile === "function") {
			let openPath = target.path;
			if (!openPath.includes("/") && !openPath.includes("\\") && typeof context.workspace.findFiles === "function") try {
				const found = await context.workspace.findFiles(`**/${openPath}`, { maxResults: 1 });
				if (found.length > 0) openPath = found[0];
			} catch {}
			await context.workspace.openFile(openPath);
		}
	}
	return true;
}
/**
* <<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE 형식의 부분 패치 블록을 원본 텍스트에 적용합니다.
*/
function applySearchReplacePatch(originalText, patchContent) {
	const eol = originalText.includes("\r\n") ? "\r\n" : "\n";
	let working = originalText.replace(/\r\n/g, "\n");
	const normPatch = patchContent.replace(/\r\n/g, "\n");
	const blockRe = /<<<<<<<\s*SEARCH\s*\n([\s\S]*?)\n=======\s*\n([\s\S]*?)\n>>>>>>>\s*REPLACE/g;
	let appliedCount = 0;
	let failedCount = 0;
	let m;
	while ((m = blockRe.exec(normPatch)) !== null) {
		const searchStr = m[1];
		const replaceStr = m[2];
		const exactIdx = working.indexOf(searchStr);
		if (exactIdx !== -1) {
			working = working.slice(0, exactIdx) + replaceStr + working.slice(exactIdx + searchStr.length);
			appliedCount++;
			continue;
		}
		const srcLines = working.split("\n");
		const searchLines = searchStr.split("\n").map((l) => l.trim());
		let matchedStart = -1;
		if (searchLines.length > 0 && searchLines.some((l) => l.length > 0)) for (let i = 0; i <= srcLines.length - searchLines.length; i++) {
			let allMatch = true;
			for (let j = 0; j < searchLines.length; j++) if (srcLines[i + j].trim() !== searchLines[j]) {
				allMatch = false;
				break;
			}
			if (allMatch) {
				matchedStart = i;
				break;
			}
		}
		if (matchedStart !== -1) {
			srcLines.splice(matchedStart, searchLines.length, ...replaceStr.split("\n"));
			working = srcLines.join("\n");
			appliedCount++;
		} else failedCount++;
	}
	return {
		newText: eol === "\r\n" ? working.replace(/\n/g, "\r\n") : working,
		appliedCount,
		failedCount
	};
}
function buildProposedTextForTarget(context, targetFileName, codeContent, explicitMode) {
	const currentText = context.editor.getText();
	if (explicitMode === "patch" || /<<<<<<<\s*SEARCH\b/.test(codeContent)) {
		const patchRes = applySearchReplacePatch(currentText, codeContent);
		return {
			newText: patchRes.newText,
			isIniMerge: false,
			replacedCount: 0,
			addedCount: 0,
			patchApplied: patchRes.appliedCount,
			patchFailed: patchRes.failedCount
		};
	}
	if (explicitMode === "merge" ? isIniFileName(targetFileName) : explicitMode === "replace" ? false : isIniFileName(targetFileName)) {
		const mergeResult = context.ini.merge(currentText, codeContent);
		return {
			newText: mergeResult.newText,
			isIniMerge: true,
			replacedCount: mergeResult.replacedSections.length,
			addedCount: mergeResult.addedSections.length
		};
	}
	return {
		newText: codeContent,
		isIniMerge: false,
		replacedCount: 0,
		addedCount: 0
	};
}
/**
* 대상 파일 탭으로 전환 후 에디터 메모리 버퍼에만 즉시 적용합니다 (디스크 자동 저장 안 함).
*/
async function executeSmartApply(context, codeContent, isAuto = false, meta, attachedFiles = []) {
	const target = resolveTargetForCodeBlock(context, meta || { lang: "" }, attachedFiles);
	if (!await ensureTargetTabFocused(context, target, meta?.lang || "")) return false;
	const built = buildProposedTextForTarget(context, target.name, codeContent, meta?.explicitMode);
	context.editor.setText(built.newText);
	const prefix = isAuto ? "[자동 반영] " : "";
	if (built.isIniMerge) {
		if (built.replacedCount > 0 && built.addedCount > 0) context.ui.showToast(`${prefix}${target.name}: ${built.replacedCount}개 섹션 교체, ${built.addedCount}개 추가 (저장: Ctrl+S)`, "info");
		else if (built.replacedCount > 0) context.ui.showToast(`${prefix}${target.name}: ${built.replacedCount}개 섹션 반영됨 (저장: Ctrl+S)`, "info");
		else if (built.addedCount > 0) context.ui.showToast(`${prefix}${target.name}: ${built.addedCount}개 섹션 추가됨 (저장: Ctrl+S)`, "info");
		else context.ui.showToast(`${prefix}${target.name} 내용이 갱신되었습니다. (저장: Ctrl+S)`, "info");
	} else context.ui.showToast(`${prefix}${target.name} 내용이 에디터에 반영되었습니다. (저장: Ctrl+S)`, "info");
	return true;
}
/**
* 대상 파일 탭으로 자동 전환한 뒤 에디터 인라인 Diff 리뷰로 제안합니다.
* 수락 시에도 에디터 메모리 내용만 변경되며, 디스크 저장은 사용자가 Ctrl+S로 따로 수행합니다.
*/
async function executeDiffReview(context, codeContent, meta, attachedFiles = []) {
	const target = resolveTargetForCodeBlock(context, meta || { lang: "" }, attachedFiles);
	if (!await ensureTargetTabFocused(context, target, meta?.lang || "")) return false;
	const currentText = context.editor.getText();
	const built = buildProposedTextForTarget(context, target.name, codeContent, meta?.explicitMode);
	if (built.patchFailed && built.patchFailed > 0 && !built.patchApplied) {
		context.ui.showToast(`"${target.name}"에서 패치할 원본 코드 위치를 찾지 못했습니다. (대상 파일 내용을 확인하세요)`, "warn");
		return false;
	}
	if (built.newText === currentText) {
		context.ui.showToast(`"${target.name}"의 현재 내용과 동일하여 변경할 항목이 없습니다.`, "info");
		return false;
	}
	if (typeof context.editor.proposeChanges === "function") {
		if ((await context.editor.proposeChanges(built.newText, { title: `AI 제안 변경 사항 검토 (${target.name})` }))?.accepted) {
			context.ui.showToast(`"${target.name}" 변경 사항이 에디터에 반영되었습니다. 저장하려면 Ctrl+S를 누르세요.`, "info");
			return true;
		}
		context.ui.showToast(`"${target.name}" 변경 사항이 취소되었습니다.`, "info");
		return false;
	}
	return await executeSmartApply(context, codeContent, false, meta, attachedFiles);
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
/**
* 워크스페이스 폴더에 새 파일을 생성하고 에디터 탭으로 엽니다.
* 이미 같은 경로에 파일이 존재하면 실수 덮어쓰기를 막기 위해 해당 파일을 열어 인라인 Diff 리뷰로 전환합니다.
*/
async function executeCreateFile(context, codeContent, relOrAbsPath) {
	const clean = (relOrAbsPath || "").trim().replace(/^["']|["']$/g, "").replace(/\\/g, "/").replace(/^\/+/, "");
	if (!clean) {
		context.ui.showToast("생성할 파일 경로가 지정되지 않았습니다.", "warn");
		return false;
	}
	const curFolder = typeof context.workspace.getCurrentFolder === "function" ? context.workspace.getCurrentFolder() : null;
	const targetPath = /^[a-zA-Z]:\//.test(clean) || relOrAbsPath.startsWith("/") ? relOrAbsPath.replace(/\\/g, "/") : curFolder ? `${curFolder.replace(/\\/g, "/").replace(/\/+$/, "")}/${clean}` : clean;
	let alreadyExists = false;
	if (typeof context.workspace.readTextFile === "function") try {
		await context.workspace.readTextFile(targetPath);
		alreadyExists = true;
	} catch {
		alreadyExists = false;
	}
	if (alreadyExists) {
		if (typeof context.workspace.openFile === "function") await context.workspace.openFile(targetPath);
		context.ui.showToast(`"${clean}" 파일이 이미 존재하여 인라인 Diff 리뷰로 전환합니다.`, "info");
		return await executeDiffReview(context, codeContent, {
			lang: getFileExt(clean),
			fileHint: targetPath,
			explicitMode: "replace"
		});
	}
	if (typeof context.workspace.writeTextFile !== "function") {
		context.ui.showToast("현재 환경에서는 파일 생성 API를 사용할 수 없습니다.", "warn");
		return false;
	}
	try {
		await context.workspace.writeTextFile(targetPath, codeContent);
		if (typeof context.workspace.openFile === "function") await context.workspace.openFile(targetPath);
		context.ui.showToast(`새 파일 "${clean}"이(가) 생성되어 열렸습니다.`, "info");
		return true;
	} catch (err) {
		context.ui.showToast(`파일 생성 실패: ${err?.message || err}`, "error");
		return false;
	}
}
/**
* 응답에서 자동 Diff 리뷰할 편집 작업 목록을 추출합니다.
* 구조화된 <migoto-edit> 블록을 우선 사용하고(mode="create"는 수동 확인용으로 제외), 없으면 마크다운 코드 블록으로 폴백합니다.
*/
function extractCodeBlocks(text) {
	const structuredEdits = parseMigotoResponseSegments(text, false).filter((s) => s.type === "edit" && Boolean(s.action.code) && s.action.mode !== "create").map((s) => ({
		code: s.action.code,
		meta: {
			lang: getFileExt(s.action.file),
			fileHint: s.action.file || void 0,
			explicitMode: s.action.mode,
			summary: s.action.summary || void 0
		}
	}));
	if (structuredEdits.length > 0) return structuredEdits;
	const blocks = [];
	const codeBlockRegex = /```([^\r\n]*)\r?\n([\s\S]*?)```/g;
	let lastIdx = 0;
	let match;
	while ((match = codeBlockRegex.exec(text)) !== null) {
		const textBefore = text.slice(lastIdx, match.index);
		const fenceHeader = match[1] || "";
		const code = match[2].trim();
		if (code) blocks.push({
			code,
			meta: parseCodeBlockMeta(fenceHeader, textBefore, code)
		});
		lastIdx = match.index + match[0].length;
	}
	return blocks;
}
function appendCodeActionBar(context, codeBox, codeContent, meta, resolvedTarget, onDiffReview, onSmartApply) {
	const btnBar = document.createElement("div");
	btnBar.className = "ai-code-bar";
	const targetBadge = document.createElement("span");
	targetBadge.className = `ai-code-target-badge${resolvedTarget.mismatchWarning ? " is-warn" : ""}`;
	targetBadge.textContent = resolvedTarget.mismatchWarning ? `⚠ ${resolvedTarget.name}` : `→ ${resolvedTarget.name}`;
	targetBadge.title = resolvedTarget.mismatchWarning ? `코드 형식(${meta.lang || "unknown"})과 현재 파일(${resolvedTarget.name})이 다릅니다` : `적용 대상 파일: ${resolvedTarget.path || resolvedTarget.name}`;
	const diffBtn = document.createElement("button");
	diffBtn.className = "small-btn ai-diff-btn";
	diffBtn.textContent = "Diff 리뷰";
	diffBtn.title = `"${resolvedTarget.name}" 파일에서 변경 구간을 Diff로 검토 후 수락/거절합니다 (메모리 반영, 별도 저장)`;
	diffBtn.onclick = () => {
		onDiffReview(codeContent, meta);
	};
	const applyBtn = document.createElement("button");
	applyBtn.className = "small-btn ai-apply-btn";
	applyBtn.textContent = "바로 적용";
	applyBtn.title = `"${resolvedTarget.name}" 파일의 에디터 메모리에 바로 반영합니다 (저장: Ctrl+S)`;
	applyBtn.onclick = () => {
		onSmartApply(codeContent, false, meta);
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
	btnBar.append(targetBadge, diffBtn, applyBtn, insertBtn, copyBtn);
	codeBox.append(btnBar);
}
function renderCommentWithMarkdownFallback(context, targetEl, text, attachedFiles, isStreaming, onDiffReview, onSmartApply) {
	const codeBlockRegex = /```([^\r\n]*)\r?\n([\s\S]*?)```/g;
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
		const fenceHeader = match[1] || "";
		const codeContent = match[2].trim();
		const meta = parseCodeBlockMeta(fenceHeader, textBefore, codeContent);
		const resolvedTarget = resolveTargetForCodeBlock(context, meta, attachedFiles);
		const codeBox = document.createElement("div");
		codeBox.className = "ai-code-block";
		const pre = document.createElement("pre");
		pre.textContent = codeContent;
		codeBox.append(pre);
		if (!isStreaming) appendCodeActionBar(context, codeBox, codeContent, meta, resolvedTarget, onDiffReview, onSmartApply);
		targetEl.append(codeBox);
		lastIdx = match.index + match[0].length;
	}
	const remaining = text.slice(lastIdx);
	if (remaining.trim()) {
		const openFenceIdx = isStreaming ? remaining.indexOf("```") : -1;
		if (openFenceIdx !== -1) {
			const beforeFence = remaining.slice(0, openFenceIdx).trim();
			if (beforeFence) {
				const mdDiv = document.createElement("div");
				mdDiv.className = "ai-md-content";
				mdDiv.innerHTML = parseMarkdownToHtml(beforeFence);
				targetEl.append(mdDiv);
			}
			const afterFence = remaining.slice(openFenceIdx + 3).replace(/^[^\r\n]*\r?\n?/, "");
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
}
function renderToolLogsBlock(targetEl, toolLogs) {
	if (!toolLogs || toolLogs.length === 0) return;
	const details = document.createElement("details");
	details.className = "ai-tools-box";
	const summary = document.createElement("summary");
	summary.className = "ai-tools-summary";
	summary.textContent = `에이전트 도구 실행 ${toolLogs.length}건`;
	const list = document.createElement("div");
	list.className = "ai-tools-list";
	for (const log of toolLogs) {
		const row = document.createElement("div");
		row.className = `ai-tools-item${log.ok ? "" : " is-err"}`;
		row.textContent = `${log.ok ? "✓" : "✕"} ${log.toolName}(${log.argsSummary}) → ${log.resultSummary}`;
		list.append(row);
	}
	details.append(summary, list);
	targetEl.append(details);
}
function renderAssistantContent(context, targetEl, text, options) {
	targetEl.replaceChildren();
	const isStreaming = Boolean(options?.isStreaming);
	const attachedFiles = options?.attachedFiles ?? [];
	const onSmartApply = options?.onSmartApply ?? ((c, a, m) => executeSmartApply(context, c, a, m, attachedFiles));
	const onDiffReview = options?.onDiffReview ?? ((c, m) => executeDiffReview(context, c, m, attachedFiles));
	if (options?.toolLogs && options.toolLogs.length > 0) renderToolLogsBlock(targetEl, options.toolLogs);
	if (options?.reasoning) renderThinkingBlock(targetEl, options.reasoning, isStreaming);
	const segments = parseMigotoResponseSegments(text, isStreaming);
	for (const seg of segments) {
		if (seg.type === "comment") {
			renderCommentWithMarkdownFallback(context, targetEl, seg.text, attachedFiles, isStreaming, onDiffReview, onSmartApply);
			continue;
		}
		const { action, isIncomplete } = seg;
		const meta = {
			lang: getFileExt(action.file),
			fileHint: action.file || void 0,
			explicitMode: action.mode,
			summary: action.summary || void 0
		};
		const resolvedTarget = resolveTargetForCodeBlock(context, meta, attachedFiles);
		const codeBox = document.createElement("div");
		codeBox.className = "ai-code-block ai-edit-card";
		const header = document.createElement("div");
		header.className = "ai-edit-card-header";
		const titleRow = document.createElement("div");
		titleRow.className = "ai-edit-card-title-row";
		const fileLabel = document.createElement("span");
		fileLabel.className = "ai-edit-card-file";
		fileLabel.textContent = isIncomplete ? `📝 ${action.file || resolvedTarget.name} 작성 중...` : action.mode === "create" ? `✨ ${action.file || "새 파일"}` : `📄 ${action.file || resolvedTarget.name}`;
		const modeBadge = document.createElement("span");
		modeBadge.className = `ai-edit-mode-badge ${action.mode === "replace" ? "is-replace" : action.mode === "patch" ? "is-patch" : action.mode === "create" ? "is-create" : "is-merge"}`;
		modeBadge.textContent = action.mode === "replace" ? "파일 교체" : action.mode === "patch" ? "부분 패치" : action.mode === "create" ? "새 파일 생성" : "섹션 병합";
		titleRow.append(fileLabel, modeBadge);
		header.append(titleRow);
		if (action.summary) {
			const summaryEl = document.createElement("div");
			summaryEl.className = "ai-edit-card-summary";
			summaryEl.textContent = action.summary;
			header.append(summaryEl);
		}
		codeBox.append(header);
		const pre = document.createElement("pre");
		pre.textContent = action.code;
		codeBox.append(pre);
		if (!isStreaming && !isIncomplete) {
			if (action.mode === "create") {
				const btnBar = document.createElement("div");
				btnBar.className = "ai-code-bar";
				const targetBadge = document.createElement("span");
				targetBadge.className = "ai-code-target-badge";
				targetBadge.textContent = `+ ${action.file || "새 파일"}`;
				targetBadge.title = `생성될 파일 경로: ${action.file}`;
				const createBtn = document.createElement("button");
				createBtn.className = "small-btn ai-create-btn";
				createBtn.textContent = "파일 생성 및 열기";
				createBtn.title = `워크스페이스에 "${action.file}" 파일을 생성하고 에디터에서 엽니다`;
				createBtn.onclick = () => {
					executeCreateFile(context, action.code, action.file);
				};
				const copyBtn = document.createElement("button");
				copyBtn.className = "small-btn";
				copyBtn.textContent = "복사";
				copyBtn.onclick = () => {
					navigator.clipboard.writeText(action.code);
					context.ui.showToast("클립보드에 복사되었습니다.", "info");
				};
				btnBar.append(targetBadge, createBtn, copyBtn);
				codeBox.append(btnBar);
			} else appendCodeActionBar(context, codeBox, action.code, meta, resolvedTarget, onDiffReview, onSmartApply);
		}
		targetEl.append(codeBox);
	}
	if (isStreaming) {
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
var STORAGE_ATTACHED_FILES = "attached_files";
var MAX_STORED_TURNS = 20;
var MAX_STORED_PAYLOAD_CHARS = 16e3;
var MAX_HISTORY_CHARS_PER_MSG = 12e3;
var IDLE_TIMEOUT_MS = 9e4;
var activeExternalHandler = null;
function dispatchAiEditorAction(promptText, attachCurrentFile = true) {
	if (!activeExternalHandler) return false;
	activeExternalHandler.prefillFromEditor(promptText, attachCurrentFile);
	return true;
}
function estimateTokens(turns) {
	let chars = 0;
	for (const t of turns.slice(-6)) chars += (t.sentPayload || t.prompt || "").length + (t.reply || "").length;
	return Math.round(chars / 3);
}
function formatTokenCount(tokens) {
	if (tokens <= 0) return "0 tok";
	if (tokens >= 1e3) return `~${(tokens / 1e3).toFixed(1)}k tok`;
	return `~${tokens} tok`;
}
var MAX_ATTACHED_IMAGES = 4;
var MAX_IMAGE_DIM = 1600;
/**
* 이미지 File/Blob을 최대 1600px로 자동 리사이즈·압축하여 data URL로 변환합니다.
*/
async function compressImageFile(file, fallbackName = "clipboard.png") {
	const name = file.name || fallbackName;
	const rawDataUrl = await new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result || ""));
		reader.onerror = () => reject(/* @__PURE__ */ new Error("이미지 읽기 실패"));
		reader.readAsDataURL(file);
	});
	if (typeof Image === "undefined" || typeof document === "undefined") return {
		id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
		name,
		dataUrl: rawDataUrl
	};
	return await new Promise((resolve) => {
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
			if (!needsResize && file.size <= 307200) {
				resolve({
					id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
					name,
					dataUrl: rawDataUrl,
					width: w,
					height: h
				});
				return;
			}
			try {
				const canvas = document.createElement("canvas");
				canvas.width = w;
				canvas.height = h;
				const ctx = canvas.getContext("2d");
				if (!ctx) {
					resolve({
						id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
						name,
						dataUrl: rawDataUrl,
						width: w,
						height: h
					});
					return;
				}
				ctx.drawImage(img, 0, 0, w, h);
				const compressed = canvas.toDataURL("image/jpeg", .86);
				resolve({
					id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
					name,
					dataUrl: compressed.length < rawDataUrl.length ? compressed : rawDataUrl,
					width: w,
					height: h
				});
			} catch {
				resolve({
					id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
					name,
					dataUrl: rawDataUrl,
					width: w,
					height: h
				});
			}
		};
		img.onerror = () => {
			resolve({
				id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
				name,
				dataUrl: rawDataUrl
			});
		};
		img.src = rawDataUrl;
	});
}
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
	const tokenBadge = document.createElement("span");
	tokenBadge.className = "ai-token-badge";
	tokenBadge.title = "현재 멀티턴 대화 히스토리의 대략적 컨텍스트 토큰 수";
	tokenBadge.textContent = formatTokenCount(estimateTokens(storedTurns));
	const btnNewChat = document.createElement("button");
	btnNewChat.type = "button";
	btnNewChat.className = "ai-subtab-action-btn";
	btnNewChat.textContent = "새 대화";
	btnNewChat.title = "현재 대화 히스토리를 비우고 새 세션을 시작합니다";
	const updateTokenBadge = () => {
		tokenBadge.textContent = formatTokenCount(estimateTokens(storedTurns));
	};
	subtabBar.append(btnTabAgent, btnTabSettings, tokenBadge, btnNewChat);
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
	function createUserTurnHeader(trimmedPrompt, sentPayload, contextDetail, images, imageNames) {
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
		if (images && images.length > 0) {
			const imgRow = document.createElement("div");
			imgRow.className = "ai-turn-images-row";
			for (const img of images) {
				const thumb = document.createElement("img");
				thumb.className = "ai-turn-image-thumb";
				thumb.src = img.dataUrl;
				thumb.alt = img.name;
				thumb.title = `${img.name}${img.width ? ` (${img.width}x${img.height})` : ""}`;
				imgRow.append(thumb);
			}
			userBubble.append(imgRow);
		} else if (imageNames && imageNames.length > 0) {
			const imgRow = document.createElement("div");
			imgRow.className = "ai-turn-images-row";
			for (const name of imageNames) {
				const pill = document.createElement("span");
				pill.className = "ai-turn-image-pill";
				pill.textContent = `🖼 ${name}`;
				imgRow.append(pill);
			}
			userBubble.append(imgRow);
		}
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
			const userBubble = createUserTurnHeader(turn.prompt, turn.sentPayload, turn.contextDetail, void 0, turn.imageNames);
			const assistantBubble = document.createElement("div");
			assistantBubble.className = "ai-assistant-bubble";
			const metaHeader = document.createElement("div");
			metaHeader.className = "ai-completion-meta";
			const metaLeft = document.createElement("span");
			metaLeft.textContent = `답변 완료 (${turn.elapsedSec}s)`;
			const metaRight = document.createElement("div");
			metaRight.className = "ai-meta-right";
			const metaModel = document.createElement("span");
			metaModel.textContent = `${turn.providerName} / ${turn.model}`;
			const regenBtn = document.createElement("button");
			regenBtn.type = "button";
			regenBtn.className = "ai-regen-btn";
			regenBtn.textContent = "↻ 재생성";
			regenBtn.title = "현재 선택된 모델로 이 질문을 다시 생성합니다";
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
			const replyBody = document.createElement("div");
			replyBody.className = "ai-reply-body";
			const turnAttachments = turn.attachedFiles || [];
			renderAssistantContent(context, replyBody, turn.reply, {
				reasoning: turn.reasoning,
				toolLogs: turn.toolLogs,
				attachedFiles: turnAttachments,
				onSmartApply: (code, isAuto, meta) => executeSmartApply(context, code, isAuto, meta, turnAttachments),
				onDiffReview: (code, meta) => executeDiffReview(context, code, meta, turnAttachments)
			});
			assistantBubble.append(replyBody);
			turnGroup.append(userBubble, assistantBubble);
			chatHistory.append(turnGroup);
		}
		chatHistory.scrollTop = chatHistory.scrollHeight;
	}
	let attachedFiles = (() => {
		const saved = context.storage.get(STORAGE_ATTACHED_FILES, []);
		return Array.isArray(saved) ? saved.filter((f) => f && typeof f.key === "string" && typeof f.name === "string") : [];
	})();
	const saveAttachments = () => {
		context.storage.set(STORAGE_ATTACHED_FILES, attachedFiles);
	};
	let attachedImages = [];
	const sentFileSnapshots = /* @__PURE__ */ new Map();
	const clearConversation = () => {
		abortActiveRequest("CLEAR");
		storedTurns = [];
		attachedImages = [];
		sentFileSnapshots.clear();
		saveTurns();
		updateTokenBadge();
		renderAttachChips();
		chatHistory.replaceChildren(emptyState);
		context.ui.showToast("대화 내역이 초기화되었습니다.", "info");
	};
	btnNewChat.onclick = clearConversation;
	const inputDock = document.createElement("div");
	inputDock.className = "ai-input-dock";
	const attachBar = document.createElement("div");
	attachBar.className = "ai-attach-bar";
	const attachAddWrap = document.createElement("div");
	attachAddWrap.className = "ai-attach-add-wrap";
	const attachAddBtn = document.createElement("button");
	attachAddBtn.type = "button";
	attachAddBtn.className = "ai-attach-add-btn";
	attachAddBtn.textContent = "+ 파일";
	attachAddBtn.title = "AI 요청에 첨부할 코드 파일을 선택합니다 (같은 대화에서 변경 없는 파일은 중복 전송 생략)";
	const imageFileInput = document.createElement("input");
	imageFileInput.type = "file";
	imageFileInput.accept = "image/*";
	imageFileInput.multiple = true;
	imageFileInput.hidden = true;
	const attachImgBtn = document.createElement("button");
	attachImgBtn.type = "button";
	attachImgBtn.className = "ai-attach-add-btn";
	attachImgBtn.textContent = "+ 이미지";
	attachImgBtn.title = "참고용 스크린샷/이미지를 첨부합니다 (입력창에 Ctrl+V 붙여넣기 및 드래그 앤 드롭도 지원)";
	attachImgBtn.onclick = () => imageFileInput.click();
	const addImageFiles = async (files) => {
		const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
		if (list.length === 0) return;
		for (const file of list) {
			if (attachedImages.length >= MAX_ATTACHED_IMAGES) {
				context.ui.showToast(`이미지는 한 번에 최대 ${MAX_ATTACHED_IMAGES}장까지 첨부할 수 있습니다.`, "warn");
				break;
			}
			try {
				const item = await compressImageFile(file);
				attachedImages.push(item);
			} catch {
				context.ui.showToast(`이미지 "${file.name}" 불러오기에 실패했습니다.`, "error");
			}
		}
		renderAttachChips();
	};
	imageFileInput.onchange = () => {
		if (imageFileInput.files && imageFileInput.files.length > 0) {
			addImageFiles(imageFileInput.files);
			imageFileInput.value = "";
		}
	};
	const attachMenu = document.createElement("div");
	attachMenu.className = "ai-attach-menu";
	attachMenu.hidden = true;
	const chipsContainer = document.createElement("div");
	chipsContainer.style.cssText = "display:contents;";
	const makeFileKey = (path, name) => path ? path.replace(/\\/g, "/").toLowerCase() : `mem:${name.toLowerCase()}`;
	const toggleAttachment = (item) => {
		const idx = attachedFiles.findIndex((f) => f.key === item.key);
		if (idx !== -1) attachedFiles.splice(idx, 1);
		else attachedFiles.push(item);
		saveAttachments();
		renderAttachChips();
	};
	function renderAttachChips() {
		chipsContainer.replaceChildren();
		for (const item of attachedFiles) {
			const isAlreadySent = sentFileSnapshots.has(item.key);
			const chip = document.createElement("span");
			chip.className = `ai-attach-chip${isAlreadySent ? " is-sent" : ""}`;
			chip.title = isAlreadySent ? `${item.path || item.name}\n(이 대화에 이미 전송됨 — 파일이 수정될 때만 다시 전송)` : `${item.path || item.name}\n(다음 요청에 첨부됨)`;
			const nameSpan = document.createElement("span");
			nameSpan.className = "ai-attach-chip-name";
			nameSpan.textContent = item.name;
			chip.append(nameSpan);
			if (isAlreadySent) {
				const tag = document.createElement("span");
				tag.className = "ai-attach-chip-tag";
				tag.textContent = "전송됨";
				chip.append(tag);
			}
			const removeBtn = document.createElement("button");
			removeBtn.type = "button";
			removeBtn.className = "ai-attach-chip-remove";
			removeBtn.textContent = "×";
			removeBtn.title = "첨부 제거";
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
			const chip = document.createElement("span");
			chip.className = "ai-attach-chip is-image";
			chip.title = `${img.name}${img.width ? ` (${img.width}x${img.height})` : ""}\n(다음 요청에 멀티모달 이미지로 전송됨)`;
			const thumb = document.createElement("img");
			thumb.className = "ai-attach-thumb";
			thumb.src = img.dataUrl;
			thumb.alt = img.name;
			const nameSpan = document.createElement("span");
			nameSpan.className = "ai-attach-chip-name";
			nameSpan.textContent = img.name;
			const removeBtn = document.createElement("button");
			removeBtn.type = "button";
			removeBtn.className = "ai-attach-chip-remove";
			removeBtn.textContent = "×";
			removeBtn.title = "이미지 첨부 제거";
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
		const candidates = [];
		const seenKeys = /* @__PURE__ */ new Set();
		const curFile = context.workspace.getCurrentFile();
		if (curFile) {
			const key = makeFileKey(curFile.path, curFile.name);
			seenKeys.add(key);
			candidates.push({
				group: "현재 파일",
				item: {
					key,
					name: curFile.name,
					path: curFile.path
				}
			});
		}
		const openTabs = typeof context.workspace.getOpenTabs === "function" ? context.workspace.getOpenTabs() : [];
		for (const tab of openTabs) {
			if (tab.kind && tab.kind !== "text" && tab.kind !== "editor") continue;
			const key = makeFileKey(tab.path, tab.title);
			if (seenKeys.has(key)) continue;
			seenKeys.add(key);
			candidates.push({
				group: "열린 탭",
				item: {
					key,
					name: tab.title,
					path: tab.path
				}
			});
		}
		if (typeof context.workspace.findFiles === "function") try {
			const wsFiles = await context.workspace.findFiles("**/*.{ini,hlsl,fx,fxh,py,txt,json}", { maxResults: 20 });
			for (const p of wsFiles) {
				const norm = p.replace(/\\/g, "/");
				const name = norm.split("/").pop() || norm;
				const key = makeFileKey(norm, name);
				if (seenKeys.has(key)) continue;
				seenKeys.add(key);
				candidates.push({
					group: "워크스페이스 파일",
					item: {
						key,
						name,
						path: norm
					}
				});
			}
		} catch {}
		if (candidates.length === 0) {
			const empty = document.createElement("div");
			empty.className = "ai-attach-menu-heading";
			empty.textContent = "첨부할 수 있는 열린 파일이 없습니다.";
			attachMenu.append(empty);
			return;
		}
		let lastGroup = "";
		for (const entry of candidates) {
			if (entry.group !== lastGroup) {
				lastGroup = entry.group;
				const heading = document.createElement("div");
				heading.className = "ai-attach-menu-heading";
				heading.textContent = entry.group;
				attachMenu.append(heading);
			}
			const isAttached = attachedFiles.some((f) => f.key === entry.item.key);
			const btn = document.createElement("button");
			btn.type = "button";
			btn.className = "ai-attach-menu-item";
			btn.title = entry.item.path || entry.item.name;
			const nameEl = document.createElement("span");
			nameEl.className = "ai-attach-menu-item-name";
			nameEl.textContent = entry.item.name;
			btn.append(nameEl);
			if (isAttached) {
				const check = document.createElement("span");
				check.className = "ai-attach-menu-check";
				check.textContent = "✓";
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
		if (!attachMenu.hidden) attachMenu.hidden = true;
		else openAttachMenu();
	};
	attachAddWrap.append(attachAddBtn, attachMenu);
	attachBar.append(attachAddWrap, attachImgBtn, imageFileInput, chipsContainer);
	const dockTop = document.createElement("div");
	dockTop.className = "ai-input-dock-top";
	const dockOptions = document.createElement("div");
	dockOptions.className = "ai-dock-options";
	const contextSelectWrap = document.createElement("div");
	contextSelectWrap.className = "ai-context-select-wrap";
	const contextSelect = document.createElement("select");
	contextSelect.className = "ai-context-select";
	contextSelect.title = "첨부된 파일을 AI에게 전달하는 방식을 선택합니다.";
	for (const co of [{
		value: "smart",
		label: "스마트"
	}, {
		value: "full",
		label: "파일 원본"
	}]) {
		const opt = document.createElement("option");
		opt.value = co.value;
		opt.textContent = co.label;
		contextSelect.append(opt);
	}
	contextSelect.value = context.storage.get("context_mode", "smart") === "full" ? "full" : "smart";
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
	dockTextarea.addEventListener("paste", (e) => {
		const items = e.clipboardData?.items;
		if (!items) return;
		const pastedImages = [];
		for (let i = 0; i < items.length; i++) if (items[i].type.startsWith("image/")) {
			const f = items[i].getAsFile();
			if (f) pastedImages.push(f);
		}
		if (pastedImages.length > 0) {
			e.preventDefault();
			addImageFiles(pastedImages);
			context.ui.showToast(`클립보드 이미지 ${pastedImages.length}장이 첨부되었습니다.`, "info");
		}
	});
	inputDock.addEventListener("dragover", (e) => {
		if (e.dataTransfer?.types?.includes("Files")) {
			e.preventDefault();
			inputDock.classList.add("is-drag-over");
		}
	});
	inputDock.addEventListener("dragleave", () => {
		inputDock.classList.remove("is-drag-over");
	});
	inputDock.addEventListener("drop", (e) => {
		inputDock.classList.remove("is-drag-over");
		const files = e.dataTransfer?.files;
		if (files && files.length > 0) {
			const imgs = Array.from(files).filter((f) => f.type.startsWith("image/"));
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
	renderAttachChips();
	renderStoredTurns();
	updateTokenBadge();
	activeExternalHandler = { prefillFromEditor: (promptText, attachCurrentFile = true) => {
		btnTabAgent.classList.add("active");
		btnTabSettings.classList.remove("active");
		agentPane.hidden = false;
		settings.pane.hidden = true;
		if (attachCurrentFile) {
			const curFile = context.workspace.getCurrentFile();
			if (curFile) {
				const key = makeFileKey(curFile.path, curFile.name);
				if (!attachedFiles.some((f) => f.key === key)) {
					attachedFiles.push({
						key,
						name: curFile.name,
						path: curFile.path
					});
					saveAttachments();
					renderAttachChips();
				}
			}
		}
		dockTextarea.value = promptText;
		adjustTextareaHeight();
		dockTextarea.focus();
	} };
	const onDocClick = (e) => {
		if (!templateMenu.hidden && !templateWrap.contains(e.target)) templateMenu.hidden = true;
		if (!attachMenu.hidden && !attachAddWrap.contains(e.target)) attachMenu.hidden = true;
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
			const rawUserMsg = t.sentPayload || t.prompt;
			const uText = rawUserMsg.length > MAX_HISTORY_CHARS_PER_MSG ? rawUserMsg.slice(0, MAX_HISTORY_CHARS_PER_MSG) + "\n...(생략)" : rawUserMsg;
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
		const turnImages = [...attachedImages];
		attachedImages = [];
		renderAttachChips();
		const ctxResult = await buildAttachmentsContext(context, trimmedPrompt, contextSelect.value === "full" ? "full" : "smart", attachedFiles, sentFileSnapshots);
		const promptWithContext = ctxResult.promptText;
		const historyMessages = buildHistoryMessages();
		const historyInfo = historyMessages.length > 0 ? ` + 이전 대화 ${historyMessages.length / 2}턴` : "";
		const imageInfo = turnImages.length > 0 ? ` + 이미지 ${turnImages.length}장` : "";
		const contextDetailText = `${ctxResult.detail}${imageInfo}${historyInfo}`;
		const turnGroup = document.createElement("div");
		turnGroup.className = "ai-turn-group";
		const userBubble = createUserTurnHeader(trimmedPrompt, promptWithContext, contextDetailText, turnImages);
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
				images: turnImages,
				history: historyMessages,
				attachedFiles,
				enableTools: true,
				signal: abortController.signal,
				onToolActivity: (phase, toolName, detail) => {
					resetIdleTimer();
					if (phase === "start") {
						status.setStatusTitle(`도구 실행 중 (${toolName})...`);
						status.updateStep(2, "active", `도구 호출: ${toolName}`, detail.slice(0, 120));
					} else status.updateStep(2, "active", `도구 완료: ${toolName}`, detail.slice(0, 140));
				},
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
			const turnId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
			const metaHeader = document.createElement("div");
			metaHeader.className = "ai-completion-meta";
			const metaLeft = document.createElement("span");
			metaLeft.textContent = `답변 완료 (${totalSec}s)`;
			const metaRight = document.createElement("div");
			metaRight.className = "ai-meta-right";
			const metaModel = document.createElement("span");
			metaModel.textContent = `${providerName} / ${model}`;
			const regenBtn = document.createElement("button");
			regenBtn.type = "button";
			regenBtn.className = "ai-regen-btn";
			regenBtn.textContent = "↻ 재생성";
			regenBtn.title = "현재 선택된 모델로 이 질문을 다시 생성합니다";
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
				onDiffReview: (code, meta) => executeDiffReview(context, code, meta, turnAttachments)
			});
			for (const [k, snap] of ctxResult.updatedSnapshots.entries()) sentFileSnapshots.set(k, snap);
			renderAttachChips();
			const storedPayload = promptWithContext.length > MAX_STORED_PAYLOAD_CHARS ? promptWithContext.slice(0, MAX_STORED_PAYLOAD_CHARS) + "\n...(저장 용량 제한으로 일부 생략됨)" : promptWithContext;
			storedTurns.push({
				id: turnId,
				prompt: trimmedPrompt,
				sentPayload: storedPayload,
				contextDetail: contextDetailText,
				attachedFiles: turnAttachments,
				imageNames: turnImages.length > 0 ? turnImages.map((img) => img.name) : void 0,
				toolLogs: response.toolLogs,
				reply: response.content,
				reasoning: response.reasoning || void 0,
				providerName,
				model,
				elapsedSec: totalSec,
				timestamp: Date.now()
			});
			saveTurns();
			updateTokenBadge();
			if (isAutoReview) {
				const blocks = extractCodeBlocks(response.content);
				if (blocks.length > 0) (async () => {
					for (const block of blocks) await executeDiffReview(context, block.code, block.meta, turnAttachments);
				})().catch(() => {});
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
		activeExternalHandler = null;
		if (activeAbortController) activeAbortController.abort("UNMOUNT");
		window.removeEventListener("mousemove", onResizerMouseMove);
		window.removeEventListener("mouseup", onResizerMouseUp);
		document.removeEventListener("click", onDocClick);
	};
}
//#endregion
//#region default-plugins/ai-assistant/index.ts
function ensureAiSidebarOpen() {
	if (typeof document === "undefined") return;
	const tabBtn = document.getElementById("act-ai-assistant");
	if (tabBtn && !tabBtn.classList.contains("active")) tabBtn.click();
}
function buildSelectionPrompt(context, instruction) {
	const selected = (context.editor.getSelectedText?.() || "").trim();
	const fileName = context.workspace.getCurrentFile()?.name || "현재 파일";
	if (selected) return `${instruction}\n\n[${fileName} 선택 코드]\n\`\`\`\n${selected}\n\`\`\``;
	return `${fileName} ${context.editor.getCursor().lineNumber}번 줄 주변 코드를 기준으로 ${instruction}`;
}
/**
* AI 모딩 에이전트 플러그인
* - 실시간 SSE 스트리밍, Tool Calling 자율 탐색, 멀티턴 대화, 인라인 Diff 리뷰, 에디터 우클릭 연동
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
		if (typeof context.editor.registerContextMenuAction === "function") {
			context.editor.registerContextMenuAction({
				id: "ask-explain",
				label: "AI 에이전트: 선택 코드 설명 요청",
				contextMenuGroupId: "navigation",
				contextMenuOrder: 90,
				onClick: () => {
					ensureAiSidebarOpen();
					dispatchAiEditorAction(buildSelectionPrompt(context, "이 코드의 동작과 역할을 한국어로 알기 쉽게 설명해 줘."), true);
				}
			});
			context.editor.registerContextMenuAction({
				id: "ask-improve",
				label: "AI 에이전트: 선택 코드 수정/개선 요청",
				contextMenuGroupId: "navigation",
				contextMenuOrder: 91,
				onClick: () => {
					ensureAiSidebarOpen();
					dispatchAiEditorAction(buildSelectionPrompt(context, "이 코드에 문제가 있거나 개선할 점이 있다면 수정안을 제안해 줘."), true);
				}
			});
		}
	},
	deactivate() {}
};
//#endregion
export { plugin as default };
