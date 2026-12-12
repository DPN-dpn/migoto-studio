import type { PluginContext, IniSection } from '../../src/plugins/types.ts';

export type ContextMode = 'smart' | 'full';

export interface AttachedFileItem {
  key: string;
  name: string;
  path: string | null;
}

export interface SentFileSnapshot {
  hash: string;
  mode: ContextMode;
}

export interface PromptTemplateItem {
  label: string;
  text?: string;
  isAction?: boolean;
}

export const AI_TEMPLATES: PromptTemplateItem[] = [
  {
    label: '[모딩] 인게임 오류 진단 (스크린샷 기반)',
    text: '첨부한 스크린샷과 현재 모드 폴더의 INI/HLSL 파일을 분석해 렌더링 이상(투명도/노멀/슬롯/컬링 등)의 원인을 진단하고 수정안을 제안해 줘.',
  },
  {
    label: '[모딩] 파츠별 토글 키 세트 자동 구성',
    text: '현재 모드의 파츠 및 슬롯 구조를 파악한 뒤, 파츠별로 켜고 끌 수 있는 [Constants], [KeyToggle], [TextureOverride] 섹션 세트를 구성해 줘.',
  },
  {
    label: '[모딩] 반투명 / TTL / CustomShader 적용',
    text: '현재 모드에서 반투명(CustomShader 또는 ZZMI TTL)을 적용할 대상 섹션을 찾아 알파 블렌딩 및 셰이더 연동 수정안을 만들어 줘.',
  },
  {
    label: '[분석] INI 문법·네임스페이스·슬롯 종합 점검',
    text: '현재 모드 INI 파일의 문법 오류, 미선언 변수, 네임스페이스, 텍스처 슬롯 구성을 3DMigoto/XXMI(ZZMI·SRMI·help.ini 포함) 규격 기준으로 점검해 줘.',
  },
  {
    label: '[수정] 첨부 코드 개선/설명',
    text: '첨부된 코드의 동작을 설명하고, 버그나 개선할 점이 있다면 수정된 코드를 제안해 줘.',
  },
  {
    label: '[주석] 섹션 한글 상세 주석',
    text: '현재 INI 파일의 각 섹션 위에 어떤 역할을 하는지 한국어로 상세한 주석을 달아줘.',
  },
  {
    label: '---',
  },
  {
    label: '[지우기] 대화 내역 초기화',
    isAction: true,
  },
];

const SMART_FULL_INCLUDE_LINE_LIMIT = 300;
const SMART_EXCERPT_MAX_LINES = 280;
const SMART_EXCERPT_MAX_SECTIONS = 12;

/** Fast deterministic FNV-1a 32-bit hash for detecting unchanged file content across turns */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16)}_${text.length}`;
}

export function detectCodeFenceLang(fileName: string): string {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  if (ext === 'hlsl' || ext === 'fx' || ext === 'fxh' || ext === 'psh' || ext === 'vsh') return 'hlsl';
  if (ext === 'py') return 'python';
  if (ext === 'json') return 'json';
  if (ext === 'js' || ext === 'ts') return ext;
  if (ext === 'ini' || ext === 'cfg') return 'ini';
  return ext || 'text';
}

function buildDocumentOutline(context: PluginContext, fullText: string): string {
  const doc = context.ini.parse(fullText);
  if (doc.sections.length === 0) return '';
  const outlineLines: string[] = [];
  outlineLines.push(`[문서 구조 요약 - 총 ${doc.sections.length}개 섹션 선언됨]`);

  for (const s of doc.sections) {
    const grp = context.ini.classifySection(s.name);
    const keyProp = s.properties['hash']
      ? `hash=${s.properties['hash']}`
      : s.properties['key']
        ? `key=${s.properties['key']}`
        : s.properties['type']
          ? `type=${s.properties['type']}`
          : '';
    outlineLines.push(`- [${s.name}] (${grp}${keyProp ? `, ${keyProp}` : ''}, 라인 ${s.startLine}~${s.endLine})`);
  }

  const constSecForVars = doc.getSection('Constants');
  const varNames = constSecForVars ? Object.keys(constSecForVars.variables) : [];
  if (varNames.length > 0) {
    outlineLines.push(`- 선언된 전역 변수: ${varNames.slice(0, 15).join(', ')}${varNames.length > 15 ? ' 외...' : ''}`);
  }

  return outlineLines.join('\n');
}

/**
 * 질문 문자열과 함께 첨부된 다른 파일명에서 검색용 키워드 토큰을 추출합니다.
 */
function extractQueryKeywords(userPrompt: string, siblingFileNames: string[]): string[] {
  const tokens = new Set<string>();
  const stopWords = new Set([
    '이거', '이것', '파일', '코드', '수정', '변경', '해줘', '해주세요', '알려줘', '설명',
    'the', 'and', 'for', 'with', 'this', 'that', 'from', 'into', 'please', 'help',
  ]);

  const rawMatches = userPrompt.toLowerCase().match(/\$?[a-z0-9_.\-\\]{2,}|[가-힣]{2,}/g) || [];
  for (const t of rawMatches) {
    if (!stopWords.has(t)) tokens.add(t);
  }

  // 함께 첨부된 다른 파일명(예: RobinSheerFabric.hlsl -> robinsheerfabric.hlsl, robinsheerfabric)도 핵심 키워드로 포함
  for (const name of siblingFileNames) {
    const lower = name.toLowerCase();
    tokens.add(lower);
    const stem = lower.replace(/\.[^.]+$/, '');
    if (stem.length >= 2) tokens.add(stem);
  }

  return Array.from(tokens);
}

/**
 * 대형 INI 파일에서 질문·첨부 파일·커서 위치와 가장 관련 높은 섹션들을 점수화하고,
 * 참조하는 CommandList/Resource/Constants까지 1-hop 확장하여 유실 없이 발췌합니다.
 */
function selectRelevantIniSections(
  sections: IniSection[],
  userPrompt: string,
  siblingFileNames: string[],
  cursorSection?: IniSection,
): { selected: IniSection[]; reasons: Map<string, string> } {
  const lowerPrompt = userPrompt.toLowerCase();
  const keywords = extractQueryKeywords(userPrompt, siblingFileNames);

  const isShaderIntent = /shader|hlsl|셰이더|반투명|투명|alpha|blend|ttl|transparency|drawindexed|ps|vs|cs/i.test(lowerPrompt) ||
    siblingFileNames.some((n) => /\.(hlsl|fx|fxh)$/i.test(n));
  const isToggleIntent = /토글|toggle|키|key|변수|cycle|hold|\$|상수|constants/i.test(lowerPrompt);
  const isTextureIntent = /텍스처|texture|dds|슬롯|slot|ps-t|vb0|ib|리소스|resource|해시|hash/i.test(lowerPrompt);

  const scores = new Map<string, number>();
  const reasons = new Map<string, string>();
  const sectionByLowerName = new Map<string, IniSection>();

  for (const s of sections) {
    sectionByLowerName.set(s.name.toLowerCase(), s);
    let score = 0;
    const lowerName = s.name.toLowerCase();
    const lowerBody = (s.fullText || '').toLowerCase();

    if (cursorSection && s.name === cursorSection.name) {
      score += 12;
      reasons.set(s.name, '커서 위치');
    }

    // 1. 키워드가 섹션 이름 또는 본문에 등장하는지 점수화
    let kwHits = 0;
    for (const kw of keywords) {
      if (lowerName.includes(kw)) {
        score += 10;
        kwHits++;
      } else if (lowerBody.includes(kw)) {
        score += 7;
        kwHits++;
      }
    }
    if (kwHits > 0 && !reasons.has(s.name)) {
      reasons.set(s.name, '키워드 연관');
    }

    // 2. 도메인 의도(셰이더/반투명, 토글/키, 텍스처/슬롯) 기반 섹션 가중치
    if (isShaderIntent) {
      if (lowerName.startsWith('customshader') || lowerName.startsWith('shaderoverride')) {
        score += 12;
        if (!reasons.has(s.name)) reasons.set(s.name, '셰이더 섹션');
      }
      if (/\b(?:drawindexed|customshader|blend|ttl\\)\b/i.test(lowerBody)) {
        score += 6;
        if (!reasons.has(s.name)) reasons.set(s.name, '드로우/셰이더 호출');
      }
    }

    if (isToggleIntent) {
      if (lowerName === 'constants' || lowerName.startsWith('key') || lowerName === 'present') {
        score += 9;
        if (!reasons.has(s.name)) reasons.set(s.name, '토글/변수 섹션');
      }
    }

    if (isTextureIntent) {
      if (lowerName.startsWith('textureoverride') || /\bps-t\d+\s*=/i.test(lowerBody)) {
        score += 6;
        if (!reasons.has(s.name)) reasons.set(s.name, '텍스처/슬롯 섹션');
      }
    }

    scores.set(s.name, score);
  }

  // 스코어 순 정렬 (0점 초과 섹션 우선)
  const ranked = [...sections]
    .filter((s) => (scores.get(s.name) || 0) > 0)
    .sort((a, b) => (scores.get(b.name) || 0) - (scores.get(a.name) || 0));

  const pickedNames = new Set<string>();
  const picked: IniSection[] = [];
  let usedLines = 0;

  const tryAdd = (sec: IniSection, reason?: string): boolean => {
    if (pickedNames.has(sec.name)) return false;
    const secLines = (sec.fullText || '').split('\n').length;
    if (picked.length > 0 && (picked.length >= SMART_EXCERPT_MAX_SECTIONS || usedLines + secLines > SMART_EXCERPT_MAX_LINES)) {
      return false;
    }
    pickedNames.add(sec.name);
    picked.push(sec);
    usedLines += secLines;
    if (reason && !reasons.has(sec.name)) {
      reasons.set(sec.name, reason);
    }
    return true;
  };

  for (const s of ranked) {
    tryAdd(s);
  }

  // 3. 1-hop 참조 확장: 선택된 섹션이 `run = CommandList...` 또는 `CustomShader...`를 호출하면 대상 섹션도 자동 포함
  for (const s of [...picked]) {
    const body = s.fullText || '';
    const refMatches = body.matchAll(/\b(?:run|ps-t\d+|vb\d+|ib|this)\s*=\s*([a-zA-Z0-9_.\-\\]+)/gi);
    for (const m of refMatches) {
      const refName = (m[1] || '').trim().toLowerCase();
      const targetSec = sectionByLowerName.get(refName);
      if (targetSec) {
        tryAdd(targetSec, '참조 대상');
      }
    }
    // 변수를 사용 중이면 [Constants]도 함께 포함
    if (/\$[a-zA-Z_][a-zA-Z0-9_]*/.test(body)) {
      const constSec = sectionByLowerName.get('constants');
      if (constSec) {
        tryAdd(constSec, '전역 변수 선언');
      }
    }
  }

  // 4. 질문이 광범위해서 특정 키워드 매칭이 0개였던 경우:
  //    첫 섹션 1개만 던지지 않고, 핵심 로직 섹션(Constants, Key, Present, CustomShader, CommandList, TextureOverride)을 예산 내 최대한 포함
  if (picked.length === 0) {
    const priorityOrder = (name: string): number => {
      const l = name.toLowerCase();
      if (l === 'constants') return 1;
      if (l.startsWith('key')) return 2;
      if (l === 'present') return 3;
      if (l.startsWith('customshader') || l.startsWith('shaderoverride')) return 4;
      if (l.startsWith('commandlist')) return 5;
      if (l.startsWith('textureoverride')) return 6;
      return 7;
    };
    const coreOrdered = [...sections].sort((a, b) => priorityOrder(a.name) - priorityOrder(b.name));
    for (const s of coreOrdered) {
      tryAdd(s, '핵심 섹션');
    }
  }

  // 파일 원래 순서대로 정렬해서 AI가 문맥을 자연스럽게 읽도록 반환
  picked.sort((a, b) => a.startLine - b.startLine);
  return { selected: picked, reasons };
}

function formatSingleFileContext(
  context: PluginContext,
  fileName: string,
  fullText: string,
  userPrompt: string,
  mode: ContextMode,
  isActiveEditor: boolean,
  siblingFileNames: string[] = [],
): { body: string; summary: string } {
  const lang = detectCodeFenceLang(fileName);
  const allLines = fullText.split('\n');
  const totalLines = allLines.length;

  if (!fullText.trim()) {
    return {
      body: `[첨부 파일: ${fileName} (내용 비어 있음)]`,
      summary: `${fileName}(비어 있음)`,
    };
  }

  if (mode === 'full') {
    return {
      body: `[첨부 파일: ${fileName} (원본 전체 ${totalLines}줄)]\n\`\`\`${lang}\n${fullText}\n\`\`\``,
      summary: `${fileName}(원본 ${totalLines}줄)`,
    };
  }

  // --- [스마트 모드] ---
  const doc = context.ini.parse(fullText);
  const cursorLine = isActiveEditor ? context.editor.getCursor()?.lineNumber || 1 : 1;
  const selectedText = isActiveEditor ? (context.editor.getSelectedText?.() || '').trim() : '';

  // 1) 300줄 이하 파일은 내용 유실 없이 전체를 그대로 첨부!
  if (totalLines <= SMART_FULL_INCLUDE_LINE_LIMIT) {
    const selBlock = selectedText
      ? `\n\n[선택된 코드]\n\`\`\`${lang}\n${selectedText}\n\`\`\``
      : '';
    return {
      body: `[첨부 파일: ${fileName} (${totalLines}줄 전체)]\n\`\`\`${lang}\n${fullText}\n\`\`\`${selBlock}`,
      summary: `${fileName}(${totalLines}줄 전체)`,
    };
  }

  // 2) 300줄 초과 비-INI 파일(HLSL, Python 등): 커서 주변 ±80줄 + 파일 상단 선언부(40줄) 발췌
  if (doc.sections.length === 0) {
    const headLines = allLines.slice(0, 40).join('\n');
    const startIdx = Math.max(40, cursorLine - 81);
    const endIdx = Math.min(totalLines, cursorLine + 80);
    const bodySnippet = allLines.slice(startIdx, endIdx).join('\n');
    const selBlock = selectedText
      ? `\n\n[선택된 코드]\n\`\`\`${lang}\n${selectedText}\n\`\`\``
      : '';
    return {
      body: [
        `[첨부 파일: ${fileName} (총 ${totalLines}줄 중 상단 1~40줄 + ${startIdx + 1}~${endIdx}줄 발췌)]`,
        `\`\`\`${lang}`,
        headLines,
        startIdx > 40 ? `\n// ... (${startIdx - 40}줄 생략) ...\n` : '',
        bodySnippet,
        '```',
      ].filter(Boolean).join('\n') + selBlock,
      summary: `${fileName}(발췌 ${40 + (endIdx - startIdx)}/${totalLines}줄)`,
    };
  }

  // 3) 300줄 초과 대형 INI 파일: 본문 키워드 + 첨부 파일명 + 의도 스코어링 + 1-hop 참조 확장 발췌
  const cursorSection = isActiveEditor
    ? doc.sections.find((s) => cursorLine >= s.startLine && cursorLine <= s.endLine)
    : undefined;

  const { selected, reasons } = selectRelevantIniSections(
    doc.sections,
    userPrompt,
    siblingFileNames,
    cursorSection,
  );

  const outlineText = buildDocumentOutline(context, fullText);
  const excerptBlocks: string[] = [];

  if (selectedText) {
    excerptBlocks.push(`; [선택된 코드]\n${selectedText}`);
  }
  for (const sec of selected) {
    const tag = reasons.get(sec.name) || '관련 섹션';
    excerptBlocks.push(`; [${tag}: ${sec.name}]\n${sec.fullText}`);
  }

  const smartContextBody = [
    `[첨부 파일: ${fileName} - 스마트 발췌 (${selected.length}/${doc.sections.length}개 섹션, 추가 섹션이 필요하면 read_ini_section 도구를 호출하세요)]`,
    outlineText,
    '',
    '[관련 섹션 본문]',
    `\`\`\`ini`,
    excerptBlocks.join('\n\n'),
    '```',
  ].join('\n');

  const sentLines = smartContextBody.split('\n').length;
  const savingsPercent = totalLines > 0 ? Math.max(0, Math.round(((totalLines - sentLines) / totalLines) * 100)) : 0;

  return {
    body: smartContextBody,
    summary: `${fileName}(스마트 ${selected.length}/${doc.sections.length}섹션, ${savingsPercent}% 절감)`,
  };
}

const WORKSPACE_MAP_KEY = '__workspace_map__';

async function buildWorkspaceMapText(context: PluginContext): Promise<{ text: string; shortDetail: string }> {
  const curFolder =
    typeof context.workspace.getCurrentFolder === 'function' ? context.workspace.getCurrentFolder() : null;
  const curFile = context.workspace.getCurrentFile();
  const openTabs = typeof context.workspace.getOpenTabs === 'function' ? context.workspace.getOpenTabs() : [];

  const lines: string[] = [];
  const headerParts: string[] = [];
  if (curFolder) headerParts.push(`모드 폴더: ${curFolder}`);
  if (curFile) headerParts.push(`현재 활성 탭: ${curFile.name}`);
  if (headerParts.length === 0 && openTabs.length === 0) {
    return { text: '', shortDetail: '' };
  }

  lines.push(`[워크스페이스 지도: ${headerParts.join(' | ') || '열린 탭'}]`);

  if (openTabs.length > 0) {
    const tabNames = openTabs
      .filter((t) => !t.kind || t.kind === 'text' || t.kind === 'editor')
      .map((t) => t.title)
      .slice(0, 15);
    if (tabNames.length > 0) {
      lines.push(`- 열린 탭: ${tabNames.join(', ')}`);
    }
  }

  let fileCount = 0;
  if (curFolder && typeof context.workspace.findFiles === 'function') {
    try {
      const found = await context.workspace.findFiles('**/*.{ini,hlsl,fx,fxh,py,json,txt}', { maxResults: 35 });
      const normFolder = curFolder.replace(/\\/g, '/').replace(/\/+$/, '');
      const relList = found.map((f) => {
        const nf = f.replace(/\\/g, '/');
        return nf.toLowerCase().startsWith(normFolder.toLowerCase() + '/')
          ? nf.slice(normFolder.length + 1)
          : nf;
      });
      fileCount = relList.length;
      if (relList.length > 0) {
        lines.push(`- 폴더 주요 파일 (${relList.length}개): ${relList.join(', ')}`);
      }
    } catch {}
  }

  lines.push(
    '- 추가 파일/섹션이 필요하면 list_workspace_files, search_workspace, list_ini_sections, read_ini_section, read_file_lines 도구를 호출하세요.',
  );

  const shortDetail = fileCount > 0 ? `워크스페이스 ${fileCount}개 파일 지도` : curFile ? `활성: ${curFile.name}` : '';
  return { text: lines.join('\n'), shortDetail };
}

/**
 * 명시적으로 첨부된 파일 목록과 가벼운 워크스페이스 지도를 기반으로 프롬프트 컨텍스트를 생성합니다.
 * 같은 대화 세션 내에서 이미 동일한 내용을 전송한 파일(및 워크스페이스 지도)은 중복 전송을 생략하여 토큰을 절약합니다.
 */
export async function buildAttachmentsContext(
  context: PluginContext,
  userPrompt: string,
  mode: ContextMode,
  attachments: AttachedFileItem[],
  sentSnapshots: Map<string, SentFileSnapshot>,
): Promise<{
  promptText: string;
  detail: string;
  updatedSnapshots: Map<string, SentFileSnapshot>;
  reusedCount: number;
}> {
  const updatedSnapshots = new Map<string, SentFileSnapshot>();
  const blocks: string[] = [];
  const summaries: string[] = [];
  let reusedCount = 0;

  // 1. 가벼운 워크스페이스 지도 (동일 대화에서 변경 없을 시 중복 생략)
  const wsMap = await buildWorkspaceMapText(context);
  if (wsMap.text) {
    const mapHash = hashText(wsMap.text);
    const prevMap = sentSnapshots.get(WORKSPACE_MAP_KEY);
    if (!prevMap || prevMap.hash !== mapHash) {
      blocks.push(wsMap.text);
      updatedSnapshots.set(WORKSPACE_MAP_KEY, { hash: mapHash, mode: 'smart' });
    }
  }

  if (!attachments || attachments.length === 0) {
    if (blocks.length > 0) {
      return {
        promptText: `${userPrompt}\n\n${blocks.join('\n\n')}`,
        detail: `첨부 없음 (${wsMap.shortDetail || '폴더 도구 탐색 가능'})`,
        updatedSnapshots,
        reusedCount: 0,
      };
    }
    return {
      promptText: userPrompt,
      detail: '첨부 파일 없음 (대화만 전송)',
      updatedSnapshots,
      reusedCount: 0,
    };
  }

  const activeFile = context.workspace.getCurrentFile();
  const activePathNorm = (activeFile?.path || '').replace(/\\/g, '/').toLowerCase();

  for (const item of attachments) {
    const itemPathNorm = (item.path || '').replace(/\\/g, '/').toLowerCase();
    const isActiveEditor =
      (!item.path && !activeFile?.path) ||
      (!!itemPathNorm && itemPathNorm === activePathNorm) ||
      (!item.path && item.name === activeFile?.name);

    let fullText = '';
    try {
      if (isActiveEditor) {
        fullText = context.editor.getText();
      } else if (item.path && typeof context.workspace.readTextFile === 'function') {
        fullText = await context.workspace.readTextFile(item.path);
      } else {
        fullText = context.editor.getText();
      }
    } catch {
      summaries.push(`${item.name}(읽기 실패)`);
      continue;
    }

    const contentHash = hashText(fullText);
    const prev = sentSnapshots.get(item.key);

    const alreadyCovered =
      !!prev &&
      prev.hash === contentHash &&
      (prev.mode === 'full' || prev.mode === mode);

    if (alreadyCovered) {
      reusedCount++;
      blocks.push(`[참고 파일: ${item.name} — 이전 대화에서 전달한 내용과 동일(변경 없음, 중복 생략)]`);
      summaries.push(`${item.name}(변경없음·생략)`);
      continue;
    }

    const siblingNames = attachments.filter((a) => a.key !== item.key).map((a) => a.name);
    const formatted = formatSingleFileContext(
      context,
      item.name,
      fullText,
      userPrompt,
      mode,
      isActiveEditor,
      siblingNames,
    );
    blocks.push(formatted.body);
    summaries.push(formatted.summary);
    updatedSnapshots.set(item.key, { hash: contentHash, mode });
  }

  if (blocks.length === 0) {
    return {
      promptText: userPrompt,
      detail: '첨부 파일 읽기 실패',
      updatedSnapshots,
      reusedCount,
    };
  }

  return {
    promptText: `${userPrompt}\n\n${blocks.join('\n\n')}`,
    detail: summaries.join(', '),
    updatedSnapshots,
    reusedCount,
  };
}

/**
 * 하위 호환용 단일 파일 컨텍스트 빌더 (테스트 및 외부 호출 호환)
 */
export function buildPromptContext(
  context: PluginContext,
  userPrompt: string,
  mode: ContextMode,
): {
  promptText: string;
  detail: string;
} {
  const file = context.workspace.getCurrentFile();
  const currentFileName = file?.name || 'document.ini';
  const fullText = context.editor.getText();
  const res = formatSingleFileContext(context, currentFileName, fullText, userPrompt, mode, true, []);
  return {
    promptText: `${userPrompt}\n\n${res.body}`,
    detail: res.summary,
  };
}
