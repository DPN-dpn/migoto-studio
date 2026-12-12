import type { PluginContext } from '../../src/plugins/types.ts';

export type ContextMode = 'smart' | 'selection' | 'full' | 'none';

export interface PromptTemplateItem {
  label: string;
  text?: string;
  isAction?: boolean;
}

export const AI_TEMPLATES: PromptTemplateItem[] = [
  {
    label: '[분석] 문법 및 오류 분석',
    text: '현재 INI 파일의 문법적 오류나 권장되지 않는 작성 방식을 3DMigoto/XXMI(ZZMI·SRMI·help.ini 포함) 규격 기준으로 검사하고 개선안을 제시해 줘.',
  },
  {
    label: '[수정] 선택한 코드 개선/설명',
    text: '에디터에서 선택한 코드의 동작을 설명하고, 버그나 개선할 점이 있다면 수정된 섹션 코드를 제안해 줘.',
  },
  {
    label: '[생성] 토글 키 섹션 생성',
    text: 'F1 키를 누르면 텍스처를 켜고 끄는 완전한 [KeyToggle] 및 관련 [Constants], [TextureOverride] 섹션을 만들어 줘.',
  },
  {
    label: '[주석] 섹션 한글 상세 주석',
    text: '현재 파일의 각 섹션 위에 어떤 역할을 하는지 한국어로 상세한 주석을 달아줘.',
  },
  {
    label: '[생성] 텍스처 오버라이드 기본형',
    text: '해시 값을 기반으로 텍스처를 교체하는 표준 [TextureOverride] 섹션 템플릿을 작성해 줘.',
  },
  {
    label: '[생성] 상수 및 커맨드리스트 생성',
    text: '조건 분기 및 변수 제어를 위한 [Constants] 및 [CommandList] 섹션 예제를 만들어 줘.',
  },
  {
    label: '---',
  },
  {
    label: '[지우기] 대화 내역 초기화',
    isAction: true,
  },
];

function detectCodeFenceLang(fileName: string): string {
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
    outlineLines.push(`- 선언된 전역 변수: ${varNames.slice(0, 12).join(', ')}${varNames.length > 12 ? ' 외...' : ''}`);
  }

  return outlineLines.join('\n');
}

export function buildPromptContext(
  context: PluginContext,
  userPrompt: string,
  mode: ContextMode,
): {
  promptText: string;
  detail: string;
} {
  if (mode === 'none') {
    return {
      promptText: userPrompt,
      detail: '단독 질의 모드 (에디터 코드 제외)',
    };
  }

  const file = context.workspace.getCurrentFile();
  const currentFileName = file?.name || 'document.ini';
  const lang = detectCodeFenceLang(currentFileName);
  const fullText = context.editor.getText();
  const allLines = fullText.split('\n');
  const totalLines = allLines.length;
  const selectedText = (context.editor.getSelectedText?.() || '').trim();

  if (!fullText.trim()) {
    return {
      promptText: `${userPrompt}\n\n[현재 열린 파일: ${currentFileName} (파일 내용이 비어 있습니다)]`,
      detail: `${currentFileName} (비어 있는 파일)`,
    };
  }

  if (mode === 'selection') {
    if (selectedText) {
      const selLines = selectedText.split('\n').length;
      const outline = buildDocumentOutline(context, fullText);
      const parts = [`[현재 열린 파일: ${currentFileName} - 선택 코드 집중 컨텍스트]`];
      if (outline) {
        parts.push(outline, '');
      }
      parts.push(
        `[사용자가 에디터에서 선택한 코드 (${selLines}줄)]`,
        `\`\`\`${lang}`,
        selectedText,
        '```',
      );
      return {
        promptText: `${userPrompt}\n\n${parts.join('\n')}`,
        detail: `${currentFileName} (선택 코드 ${selLines}줄 첨부)`,
      };
    }
    // 선택된 코드가 없으면 스마트 모드로 자동 폴백
  }

  if (mode === 'full') {
    return {
      promptText: `${userPrompt}\n\n[현재 열린 파일: ${currentFileName} (전체 코드 ${totalLines}줄)]\n\`\`\`${lang}\n${fullText}\n\`\`\``,
      detail: `${currentFileName} (${totalLines}줄 전체 첨부)`,
    };
  }

  // --- [스마트 모드] ---
  const doc = context.ini.parse(fullText);
  const cursor = context.editor.getCursor();
  const cursorLine = cursor?.lineNumber || 1;
  const fallbackNote = mode === 'selection' ? '선택 영역 없음 → ' : '';

  // 비-INI 파일(HLSL, Python 등 섹션이 없는 파일) 또는 120줄 이하의 짧은 파일은
  // 빈 개요만 보내지 않도록 본문 전체(긴 비-INI 파일은 커서 주변 ±60줄)를 직접 첨부
  if (doc.sections.length === 0 || totalLines <= 120) {
    if (totalLines <= 160) {
      const selBlock = selectedText
        ? `\n\n[사용자가 에디터에서 선택한 코드]\n\`\`\`${lang}\n${selectedText}\n\`\`\``
        : '';
      return {
        promptText: `${userPrompt}\n\n[현재 열린 파일: ${currentFileName} (${totalLines}줄 전체 첨부)]\n\`\`\`${lang}\n${fullText}\n\`\`\`${selBlock}`,
        detail: `${fallbackNote}${currentFileName} (${totalLines}줄 전체 첨부${selectedText ? ' + 선택 영역' : ''})`,
      };
    }

    // 긴 비-INI 파일(160줄 초과): 커서 주변 ±60줄 발췌
    const startIdx = Math.max(0, cursorLine - 61);
    const endIdx = Math.min(totalLines, cursorLine + 60);
    const snippet = allLines.slice(startIdx, endIdx).join('\n');
    const selBlock = selectedText
      ? `\n\n[사용자가 에디터에서 선택한 코드]\n\`\`\`${lang}\n${selectedText}\n\`\`\``
      : '';
    return {
      promptText: `${userPrompt}\n\n[현재 열린 파일: ${currentFileName} (총 ${totalLines}줄 중 커서 주변 ${startIdx + 1}~${endIdx}줄 발췌)]\n\`\`\`${lang}\n${snippet}\n\`\`\`${selBlock}`,
      detail: `${fallbackNote}${currentFileName} (커서 주변 ${startIdx + 1}~${endIdx}줄 / 총 ${totalLines}줄 발췌)`,
    };
  }

  // 1. 현재 커서가 위치한 섹션 탐색
  const cursorSection = doc.sections.find(
    (s) => cursorLine >= s.startLine && cursorLine <= s.endLine,
  );

  // 2. 사용자 질문 키워드와 매칭되는 관련 섹션 선별
  const lowerPrompt = userPrompt.toLowerCase();
  const matchedSections: typeof doc.sections = [];

  for (const s of doc.sections) {
    if (cursorSection && s.name === cursorSection.name) continue;
    const lowerName = s.name.toLowerCase();

    const hasNameMatch = lowerPrompt.includes(lowerName);
    const hasPartMatch =
      ((lowerPrompt.includes('hair') || lowerPrompt.includes('헤어')) && lowerName.includes('hair')) ||
      ((lowerPrompt.includes('face') || lowerPrompt.includes('얼굴')) && lowerName.includes('face')) ||
      ((lowerPrompt.includes('body') || lowerPrompt.includes('바디') || lowerPrompt.includes('몸')) && lowerName.includes('body')) ||
      ((lowerPrompt.includes('skirt') || lowerPrompt.includes('치마')) && lowerName.includes('skirt')) ||
      ((lowerPrompt.includes('dress') || lowerPrompt.includes('드레스') || lowerPrompt.includes('옷')) && (lowerName.includes('dress') || lowerName.includes('body'))) ||
      ((lowerPrompt.includes('toggle') || lowerPrompt.includes('토글') || lowerPrompt.includes('키')) && (lowerName.startsWith('key') || lowerName.startsWith('constants'))) ||
      ((lowerPrompt.includes('command') || lowerPrompt.includes('커맨드')) && lowerName.startsWith('commandlist'));

    if (hasNameMatch || hasPartMatch) {
      matchedSections.push(s);
      if (matchedSections.length >= 3) break;
    }
  }

  // 변수나 토글 관련 질문일 경우 Constants 섹션 우선 보강
  const isVariableRelated =
    lowerPrompt.includes('토글') ||
    lowerPrompt.includes('toggle') ||
    lowerPrompt.includes('키') ||
    lowerPrompt.includes('key') ||
    lowerPrompt.includes('변수') ||
    lowerPrompt.includes('$');

  if (isVariableRelated) {
    const constSec = doc.getSection('Constants');
    if (constSec && constSec !== cursorSection && !matchedSections.includes(constSec)) {
      matchedSections.unshift(constSec);
    }
  }

  // 3. 파일 전체 구조 요약본 (Outline) 생성
  const outlineText = buildDocumentOutline(context, fullText);

  // 4. 발췌 섹션 본문 묶음 생성
  const excerptBlocks: string[] = [];

  if (selectedText) {
    excerptBlocks.push(`; [사용자가 에디터에서 선택한 코드]\n${selectedText}`);
  }

  if (cursorSection) {
    excerptBlocks.push(`; [현재 에디터 커서 위치 섹션 (${cursorSection.name})]\n${cursorSection.fullText}`);
  }

  for (const ms of matchedSections) {
    excerptBlocks.push(`; [질문과 연관된 참고 섹션 (${ms.name})]\n${ms.fullText}`);
  }

  if (excerptBlocks.length === 0 && doc.sections.length > 0) {
    const firstSec = doc.sections[0];
    excerptBlocks.push(`; [파일 첫 번째 섹션 (${firstSec.name})]\n${firstSec.fullText}`);
  }

  const smartContextBody = [
    `[현재 열린 파일: ${currentFileName} - 스마트 요약 및 발췌 컨텍스트]`,
    outlineText,
    '',
    '[수정 및 질문과 관련된 주요 섹션 본문 발췌]',
    excerptBlocks.join('\n\n'),
  ].join('\n');

  const sentLines = smartContextBody.split('\n').length;
  const savingsPercent = totalLines > 0 ? Math.max(0, Math.round(((totalLines - sentLines) / totalLines) * 100)) : 0;

  const targetNames: string[] = [];
  if (selectedText) targetNames.push(`선택:${selectedText.split('\n').length}줄`);
  if (cursorSection) targetNames.push(`커서:[${cursorSection.name}]`);
  matchedSections.forEach((m) => targetNames.push(`연관:[${m.name}]`));

  const detail = `${fallbackNote}${currentFileName} (스마트 발췌: ${sentLines}줄 전달, 원본 ${totalLines}줄 대비 ${savingsPercent}% 토큰 절감, ${targetNames.join(', ') || '개요 전송'})`;

  return {
    promptText: `${userPrompt}\n\n${smartContextBody}`,
    detail,
  };
}
