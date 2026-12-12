/**
 * message-renderer.ts
 * AI 응답 프로토콜(<migoto-edit> 구조화 작업 블록 + 사용자 설명 코멘트) 파싱,
 * 대상 파일 자동 전환, 인라인 Diff 리뷰/바로 적용 및 에러 카드 렌더링
 */

import type { PluginContext } from '../../src/plugins/types.ts';
import { parseMarkdownToHtml } from './markdown.ts';
import { detectProviderPreset } from './api.ts';
import type { AttachedFileItem } from './context-builder.ts';
import type { AgentToolLog } from './tools.ts';

export type EditApplyMode = 'merge' | 'patch' | 'replace' | 'create';

export interface CodeBlockMeta {
  lang: string;
  fileHint?: string;
  explicitMode?: EditApplyMode;
  summary?: string;
}

export interface ParsedEditAction {
  file: string;
  mode: EditApplyMode;
  summary: string;
  code: string;
}

export type ResponseSegment =
  | { type: 'comment'; text: string }
  | { type: 'edit'; action: ParsedEditAction; isIncomplete?: boolean };

export interface ResolvedCodeTarget {
  name: string;
  path: string | null;
  tabId?: string;
  isCurrentActive: boolean;
  mismatchWarning?: boolean;
}

const LANG_EXT_GROUPS: Record<string, string[]> = {
  ini: ['ini', 'cfg'],
  cfg: ['ini', 'cfg'],
  migoto: ['ini', 'cfg'],
  hlsl: ['hlsl', 'fx', 'fxh', 'psh', 'vsh', 'glsl'],
  fx: ['hlsl', 'fx', 'fxh'],
  glsl: ['glsl', 'hlsl'],
  py: ['py'],
  python: ['py'],
  json: ['json'],
  js: ['js', 'mjs', 'cjs'],
  javascript: ['js', 'mjs', 'cjs'],
  ts: ['ts', 'mts'],
  typescript: ['ts', 'mts'],
  txt: ['txt', 'md'],
};

function getFileExt(fileName: string): string {
  const clean = fileName.split(/[\\/]/).pop() || fileName;
  const dot = clean.lastIndexOf('.');
  return dot !== -1 ? clean.slice(dot + 1).toLowerCase() : '';
}

export function isIniFileName(fileName: string): boolean {
  const ext = getFileExt(fileName);
  return ext === 'ini' || ext === 'cfg';
}

export function isLangMatchingFile(lang: string, fileName: string): boolean {
  const normLang = (lang || '').trim().toLowerCase();
  const ext = getFileExt(fileName);
  if (!normLang || !ext) return true;
  const exts = LANG_EXT_GROUPS[normLang];
  if (!exts) return ext === normLang;
  return exts.includes(ext);
}

function stripOuterCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const m = /^```[^\r\n]*\r?\n([\s\S]*?)```$/m.exec(trimmed);
  if (m && trimmed.startsWith('```') && trimmed.endsWith('```')) {
    return m[1].trim();
  }
  return trimmed;
}

function parseTagAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1].toLowerCase()] = (m[2] ?? m[3] ?? m[4] ?? '').trim();
  }
  return attrs;
}

/**
 * AI 응답 텍스트를 사용자 코멘트 세그먼트와 구조화된 <migoto-edit> 작업 세그먼트로 분리합니다.
 * 스트리밍 중 아직 닫히지 않은 <migoto-edit ...> 태그도 안전하게 처리합니다.
 */
export function parseMigotoResponseSegments(text: string, isStreaming = false): ResponseSegment[] {
  const segments: ResponseSegment[] = [];
  const completeRe = /<migoto-edit\b([^>]*)>([\s\S]*?)<\/migoto-edit>/gi;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = completeRe.exec(text)) !== null) {
    const before = text.slice(lastIdx, match.index);
    if (before.trim()) {
      segments.push({ type: 'comment', text: before });
    }

    const attrs = parseTagAttributes(match[1] || '');
    const file = attrs.file || '';
    const mode: EditApplyMode =
      attrs.mode === 'replace' || attrs.mode === 'merge' || attrs.mode === 'patch' || attrs.mode === 'create'
        ? attrs.mode
        : file && !isIniFileName(file)
          ? 'replace'
          : 'merge';
    const summary = attrs.summary || '';
    const code = stripOuterCodeFence(match[2] || '');

    segments.push({
      type: 'edit',
      action: { file, mode, summary, code },
    });

    lastIdx = match.index + match[0].length;
  }

  const tail = text.slice(lastIdx);
  if (tail) {
    // Handle in-progress unclosed <migoto-edit ...> during streaming
    const openMatch = isStreaming ? /<migoto-edit\b([^>]*)>([\s\S]*)$/i.exec(tail) : null;
    if (openMatch) {
      const beforeOpen = tail.slice(0, openMatch.index);
      if (beforeOpen.trim()) {
        segments.push({ type: 'comment', text: beforeOpen });
      }
      const attrs = parseTagAttributes(openMatch[1] || '');
      const file = attrs.file || '';
      const mode: EditApplyMode =
        attrs.mode === 'replace' || attrs.mode === 'merge' || attrs.mode === 'patch' || attrs.mode === 'create'
          ? attrs.mode
          : file && !isIniFileName(file)
            ? 'replace'
            : 'merge';
      segments.push({
        type: 'edit',
        action: {
          file,
          mode,
          summary: attrs.summary || '',
          code: (openMatch[2] || '').replace(/^\r?\n/, ''),
        },
        isIncomplete: true,
      });
    } else if (tail.trim()) {
      // Hide partially typed opening tag like `<migoto-ed` at the end of a stream
      const cleanedTail = isStreaming ? tail.replace(/<migoto-edit\b[^>]*$/i, '') : tail;
      if (cleanedTail.trim()) {
        segments.push({ type: 'comment', text: cleanedTail });
      }
    }
  }

  return segments;
}

/**
 * 코드 펜스 헤더(예: `hlsl:RobinSheerFabric.hlsl`), 직전 문맥, 첫 줄 주석에서 언어와 대상 파일명을 추론합니다.
 */
export function parseCodeBlockMeta(
  fenceHeader: string,
  textBefore: string,
  codeContent: string,
): CodeBlockMeta {
  const header = (fenceHeader || '').trim();
  let lang = '';
  let fileHint: string | undefined;

  if (header) {
    const colonIdx = header.indexOf(':');
    if (colonIdx !== -1) {
      lang = header.slice(0, colonIdx).trim().toLowerCase();
      fileHint = header.slice(colonIdx + 1).trim().replace(/^["'`]|["'`]$/g, '');
    } else if (/\s+/.test(header)) {
      const parts = header.split(/\s+/);
      lang = parts[0].toLowerCase();
      const second = parts[1]?.replace(/^["'`]|["'`]$/g, '');
      if (second && /\.[a-z0-9]{1,8}$/i.test(second)) {
        fileHint = second;
      }
    } else if (/\.[a-z0-9]{1,8}$/i.test(header)) {
      fileHint = header;
      lang = getFileExt(header);
    } else {
      lang = header.toLowerCase();
    }
  }

  if (!fileHint) {
    const firstLine = (codeContent.split(/\r?\n/, 1)[0] || '').trim();
    const commentMatch = /^(?:\/\/|;|#)\s*(?:file\s*:\s*)?([^\s"'`]+\.(?:ini|hlsl|fx|fxh|py|json|js|ts|txt|cfg))\b/i.exec(firstLine);
    if (commentMatch) {
      fileHint = commentMatch[1];
    }
  }

  if (!fileHint && textBefore) {
    const tailLines = textBefore.trim().split(/\r?\n/).slice(-2).join(' ');
    const mentionMatches = Array.from(
      tailLines.matchAll(/[`*]([a-zA-Z0-9_.\-\\/]+\.(?:ini|hlsl|fx|fxh|py|json|js|ts|txt|cfg))[`*]/gi),
    );
    if (mentionMatches.length > 0) {
      fileHint = mentionMatches[mentionMatches.length - 1][1];
    }
  }

  if (!lang) {
    if (fileHint) {
      lang = getFileExt(fileHint);
    } else if (/^\s*\[(?:Constants|Key|Present|TextureOverride|ShaderOverride|Resource|CommandList|CustomShader)/im.test(codeContent)) {
      lang = 'ini';
    } else if (/\b(?:float[234]|cbuffer|Texture2D|SamplerState|SV_Target|SV_Position|TEXCOORD\d*)\b/.test(codeContent)) {
      lang = 'hlsl';
    }
  }

  return { lang, fileHint };
}

/**
 * 코드 블록 또는 <migoto-edit>가 적용되어야 할 대상 파일을 첨부 파일 목록과 열린 탭에서 매칭합니다.
 */
export function resolveTargetForCodeBlock(
  context: PluginContext,
  meta: CodeBlockMeta,
  attachedFiles: AttachedFileItem[] = [],
): ResolvedCodeTarget {
  const activeFile = context.workspace.getCurrentFile();
  const activeName = activeFile?.name || 'document.ini';
  const activePath = activeFile?.path || null;
  const openTabs = typeof context.workspace.getOpenTabs === 'function' ? context.workspace.getOpenTabs() : [];

  const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
  const baseName = (p: string) => (p.replace(/\\/g, '/').split('/').pop() || p).toLowerCase();

  const findOpenTab = (path: string | null, name: string) => {
    const targetPath = path ? norm(path) : '';
    const targetBase = baseName(name);
    return openTabs.find((t) => {
      if (targetPath && t.path && norm(t.path) === targetPath) return true;
      if (baseName(t.title) === targetBase) return true;
      return false;
    });
  };

  const isSameAsActive = (path: string | null, name: string) => {
    if (path && activePath && norm(path) === norm(activePath)) return true;
    return baseName(name) === baseName(activeName);
  };

  const candidates: Array<{ name: string; path: string | null; tabId?: string; isAttached: boolean }> = [];
  const seen = new Set<string>();

  for (const af of attachedFiles) {
    const key = norm(af.path || af.name);
    if (seen.has(key)) continue;
    seen.add(key);
    const tab = findOpenTab(af.path, af.name);
    candidates.push({
      name: af.name,
      path: af.path || tab?.path || null,
      tabId: tab?.id,
      isAttached: true,
    });
  }

  for (const tab of openTabs) {
    if (tab.kind && tab.kind !== 'text' && tab.kind !== 'editor') continue;
    const key = norm(tab.path || tab.title);
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({
      name: tab.title,
      path: tab.path,
      tabId: tab.id,
      isAttached: false,
    });
  }

  // 1순위: fileHint(또는 <migoto-edit file="...">)와 정확히 일치하는 파일
  if (meta.fileHint) {
    const hintNorm = norm(meta.fileHint);
    const hintBase = baseName(meta.fileHint);
    const matched = candidates.find(
      (c) =>
        (c.path && (norm(c.path) === hintNorm || norm(c.path).endsWith(`/${hintNorm}`))) ||
        baseName(c.name) === hintBase,
    );
    if (matched) {
      return {
        name: matched.name,
        path: matched.path,
        tabId: matched.tabId,
        isCurrentActive: isSameAsActive(matched.path, matched.name),
      };
    }

    // 아직 탭으로 열리지 않았지만 워크스페이스 폴더 내 파일일 수 있음 (openFile 시 자동 탐색)
    return {
      name: meta.fileHint.split(/[\\/]/).pop() || meta.fileHint,
      path: meta.fileHint,
      isCurrentActive: false,
    };
  }

  // 2순위: 코드 블록 언어가 현재 활성 탭과 다를 때, 첨부/열린 탭 중 해당 언어와 일치하는 파일 매칭
  if (meta.lang && !isLangMatchingFile(meta.lang, activeName)) {
    const langMatchedAttached = candidates.find((c) => c.isAttached && isLangMatchingFile(meta.lang, c.name));
    if (langMatchedAttached) {
      return {
        name: langMatchedAttached.name,
        path: langMatchedAttached.path,
        tabId: langMatchedAttached.tabId,
        isCurrentActive: isSameAsActive(langMatchedAttached.path, langMatchedAttached.name),
      };
    }
    const langMatchedTab = candidates.find((c) => isLangMatchingFile(meta.lang, c.name));
    if (langMatchedTab) {
      return {
        name: langMatchedTab.name,
        path: langMatchedTab.path,
        tabId: langMatchedTab.tabId,
        isCurrentActive: isSameAsActive(langMatchedTab.path, langMatchedTab.name),
      };
    }

    return {
      name: activeName,
      path: activePath,
      isCurrentActive: true,
      mismatchWarning: true,
    };
  }

  // 3순위: 현재 활성 탭
  return {
    name: activeName,
    path: activePath,
    isCurrentActive: true,
  };
}

async function ensureTargetTabFocused(
  context: PluginContext,
  target: ResolvedCodeTarget,
  lang: string,
): Promise<boolean> {
  if (target.mismatchWarning) {
    const ok = await context.ui.confirm({
      title: '대상 파일 형식 불일치',
      message: `이 코드(${lang.toUpperCase()})와 현재 열린 파일(${target.name})의 형식이 다릅니다.\n그래도 "${target.name}"에 적용할까요?`,
      confirmText: '적용',
      cancelText: '취소',
    });
    if (!ok) return false;
  }

  if (!target.isCurrentActive) {
    if (target.tabId && typeof context.workspace.focusTab === 'function') {
      context.workspace.focusTab(target.tabId);
    } else if (target.path && typeof context.workspace.openFile === 'function') {
      let openPath = target.path;
      // 상대 파일명만 넘어온 경우 워크스페이스에서 실제 경로 탐색
      if (
        !openPath.includes('/') &&
        !openPath.includes('\\') &&
        typeof context.workspace.findFiles === 'function'
      ) {
        try {
          const found = await context.workspace.findFiles(`**/${openPath}`, { maxResults: 1 });
          if (found.length > 0) openPath = found[0];
        } catch {}
      }
      await context.workspace.openFile(openPath);
    }
  }
  return true;
}

/**
 * <<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE 형식의 부분 패치 블록을 원본 텍스트에 적용합니다.
 */
export function applySearchReplacePatch(
  originalText: string,
  patchContent: string,
): { newText: string; appliedCount: number; failedCount: number } {
  const eol = originalText.includes('\r\n') ? '\r\n' : '\n';
  let working = originalText.replace(/\r\n/g, '\n');
  const normPatch = patchContent.replace(/\r\n/g, '\n');

  const blockRe = /<<<<<<<\s*SEARCH\s*\n([\s\S]*?)\n=======\s*\n([\s\S]*?)\n>>>>>>>\s*REPLACE/g;
  let appliedCount = 0;
  let failedCount = 0;
  let m: RegExpExecArray | null;

  while ((m = blockRe.exec(normPatch)) !== null) {
    const searchStr = m[1];
    const replaceStr = m[2];

    // 1. 정확 일치
    const exactIdx = working.indexOf(searchStr);
    if (exactIdx !== -1) {
      working = working.slice(0, exactIdx) + replaceStr + working.slice(exactIdx + searchStr.length);
      appliedCount++;
      continue;
    }

    // 2. 줄별 좌우 공백 무시(trimmed line) 관용 매칭 폴백
    const srcLines = working.split('\n');
    const searchLines = searchStr.split('\n').map((l) => l.trim());
    let matchedStart = -1;
    if (searchLines.length > 0 && searchLines.some((l) => l.length > 0)) {
      for (let i = 0; i <= srcLines.length - searchLines.length; i++) {
        let allMatch = true;
        for (let j = 0; j < searchLines.length; j++) {
          if (srcLines[i + j].trim() !== searchLines[j]) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          matchedStart = i;
          break;
        }
      }
    }

    if (matchedStart !== -1) {
      srcLines.splice(matchedStart, searchLines.length, ...replaceStr.split('\n'));
      working = srcLines.join('\n');
      appliedCount++;
    } else {
      failedCount++;
    }
  }

  return {
    newText: eol === '\r\n' ? working.replace(/\n/g, '\r\n') : working,
    appliedCount,
    failedCount,
  };
}

function buildProposedTextForTarget(
  context: PluginContext,
  targetFileName: string,
  codeContent: string,
  explicitMode?: EditApplyMode,
): {
  newText: string;
  isIniMerge: boolean;
  replacedCount: number;
  addedCount: number;
  patchApplied?: number;
  patchFailed?: number;
} {
  const currentText = context.editor.getText();

  if (explicitMode === 'patch' || /<<<<<<<\s*SEARCH\b/.test(codeContent)) {
    const patchRes = applySearchReplacePatch(currentText, codeContent);
    return {
      newText: patchRes.newText,
      isIniMerge: false,
      replacedCount: 0,
      addedCount: 0,
      patchApplied: patchRes.appliedCount,
      patchFailed: patchRes.failedCount,
    };
  }

  const useIniMerge =
    explicitMode === 'merge'
      ? isIniFileName(targetFileName)
      : explicitMode === 'replace'
        ? false
        : isIniFileName(targetFileName);

  if (useIniMerge) {
    const mergeResult = context.ini.merge(currentText, codeContent);
    return {
      newText: mergeResult.newText,
      isIniMerge: true,
      replacedCount: mergeResult.replacedSections.length,
      addedCount: mergeResult.addedSections.length,
    };
  }

  return {
    newText: codeContent,
    isIniMerge: false,
    replacedCount: 0,
    addedCount: 0,
  };
}

/**
 * 대상 파일 탭으로 전환 후 에디터 메모리 버퍼에만 즉시 적용합니다 (디스크 자동 저장 안 함).
 */
export async function executeSmartApply(
  context: PluginContext,
  codeContent: string,
  isAuto = false,
  meta?: CodeBlockMeta,
  attachedFiles: AttachedFileItem[] = [],
): Promise<boolean> {
  const target = resolveTargetForCodeBlock(context, meta || { lang: '' }, attachedFiles);
  const proceed = await ensureTargetTabFocused(context, target, meta?.lang || '');
  if (!proceed) return false;

  const built = buildProposedTextForTarget(context, target.name, codeContent, meta?.explicitMode);
  context.editor.setText(built.newText);

  const prefix = isAuto ? '[자동 반영] ' : '';
  if (built.isIniMerge) {
    if (built.replacedCount > 0 && built.addedCount > 0) {
      context.ui.showToast(
        `${prefix}${target.name}: ${built.replacedCount}개 섹션 교체, ${built.addedCount}개 추가 (저장: Ctrl+S)`,
        'info',
      );
    } else if (built.replacedCount > 0) {
      context.ui.showToast(
        `${prefix}${target.name}: ${built.replacedCount}개 섹션 반영됨 (저장: Ctrl+S)`,
        'info',
      );
    } else if (built.addedCount > 0) {
      context.ui.showToast(
        `${prefix}${target.name}: ${built.addedCount}개 섹션 추가됨 (저장: Ctrl+S)`,
        'info',
      );
    } else {
      context.ui.showToast(`${prefix}${target.name} 내용이 갱신되었습니다. (저장: Ctrl+S)`, 'info');
    }
  } else {
    context.ui.showToast(`${prefix}${target.name} 내용이 에디터에 반영되었습니다. (저장: Ctrl+S)`, 'info');
  }
  return true;
}

/**
 * 대상 파일 탭으로 자동 전환한 뒤 에디터 인라인 Diff 리뷰로 제안합니다.
 * 수락 시에도 에디터 메모리 내용만 변경되며, 디스크 저장은 사용자가 Ctrl+S로 따로 수행합니다.
 */
export async function executeDiffReview(
  context: PluginContext,
  codeContent: string,
  meta?: CodeBlockMeta,
  attachedFiles: AttachedFileItem[] = [],
): Promise<boolean> {
  const target = resolveTargetForCodeBlock(context, meta || { lang: '' }, attachedFiles);
  const proceed = await ensureTargetTabFocused(context, target, meta?.lang || '');
  if (!proceed) return false;

  const currentText = context.editor.getText();
  const built = buildProposedTextForTarget(context, target.name, codeContent, meta?.explicitMode);

  if (built.patchFailed && built.patchFailed > 0 && !built.patchApplied) {
    context.ui.showToast(
      `"${target.name}"에서 패치할 원본 코드 위치를 찾지 못했습니다. (대상 파일 내용을 확인하세요)`,
      'warn',
    );
    return false;
  }

  if (built.newText === currentText) {
    context.ui.showToast(`"${target.name}"의 현재 내용과 동일하여 변경할 항목이 없습니다.`, 'info');
    return false;
  }

  if (typeof context.editor.proposeChanges === 'function') {
    const res = await context.editor.proposeChanges(built.newText, {
      title: `AI 제안 변경 사항 검토 (${target.name})`,
    });
    if (res?.accepted) {
      context.ui.showToast(`"${target.name}" 변경 사항이 에디터에 반영되었습니다. 저장하려면 Ctrl+S를 누르세요.`, 'info');
      return true;
    }
    context.ui.showToast(`"${target.name}" 변경 사항이 취소되었습니다.`, 'info');
    return false;
  }

  return await executeSmartApply(context, codeContent, false, meta, attachedFiles);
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

/**
 * 워크스페이스 폴더에 새 파일을 생성하고 에디터 탭으로 엽니다.
 * 이미 같은 경로에 파일이 존재하면 실수 덮어쓰기를 막기 위해 해당 파일을 열어 인라인 Diff 리뷰로 전환합니다.
 */
export async function executeCreateFile(
  context: PluginContext,
  codeContent: string,
  relOrAbsPath: string,
): Promise<boolean> {
  const clean = (relOrAbsPath || '').trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean) {
    context.ui.showToast('생성할 파일 경로가 지정되지 않았습니다.', 'warn');
    return false;
  }

  const curFolder =
    typeof context.workspace.getCurrentFolder === 'function' ? context.workspace.getCurrentFolder() : null;
  const isAbs = /^[a-zA-Z]:\//.test(clean) || relOrAbsPath.startsWith('/');
  const targetPath = isAbs
    ? relOrAbsPath.replace(/\\/g, '/')
    : curFolder
      ? `${curFolder.replace(/\\/g, '/').replace(/\/+$/, '')}/${clean}`
      : clean;

  // 이미 존재하는 파일인지 확인 -> 존재하면 덮어쓰지 않고 열어서 Diff 리뷰로 안전하게 전환
  let alreadyExists = false;
  if (typeof context.workspace.readTextFile === 'function') {
    try {
      await context.workspace.readTextFile(targetPath);
      alreadyExists = true;
    } catch {
      alreadyExists = false;
    }
  }

  if (alreadyExists) {
    if (typeof context.workspace.openFile === 'function') {
      await context.workspace.openFile(targetPath);
    }
    context.ui.showToast(`"${clean}" 파일이 이미 존재하여 인라인 Diff 리뷰로 전환합니다.`, 'info');
    return await executeDiffReview(context, codeContent, {
      lang: getFileExt(clean),
      fileHint: targetPath,
      explicitMode: 'replace',
    });
  }

  if (typeof context.workspace.writeTextFile !== 'function') {
    context.ui.showToast('현재 환경에서는 파일 생성 API를 사용할 수 없습니다.', 'warn');
    return false;
  }

  try {
    await context.workspace.writeTextFile(targetPath, codeContent);
    if (typeof context.workspace.openFile === 'function') {
      await context.workspace.openFile(targetPath);
    }
    context.ui.showToast(`새 파일 "${clean}"이(가) 생성되어 열렸습니다.`, 'info');
    return true;
  } catch (err: any) {
    context.ui.showToast(`파일 생성 실패: ${err?.message || err}`, 'error');
    return false;
  }
}

/**
 * 응답에서 자동 Diff 리뷰할 편집 작업 목록을 추출합니다.
 * 구조화된 <migoto-edit> 블록을 우선 사용하고(mode="create"는 수동 확인용으로 제외), 없으면 마크다운 코드 블록으로 폴백합니다.
 */
export function extractCodeBlocks(
  text: string,
): Array<{ code: string; meta: CodeBlockMeta }> {
  const segments = parseMigotoResponseSegments(text, false);
  const structuredEdits = segments
    .filter(
      (s): s is Extract<ResponseSegment, { type: 'edit' }> =>
        s.type === 'edit' && Boolean(s.action.code) && s.action.mode !== 'create',
    )
    .map((s) => ({
      code: s.action.code,
      meta: {
        lang: getFileExt(s.action.file),
        fileHint: s.action.file || undefined,
        explicitMode: s.action.mode,
        summary: s.action.summary || undefined,
      } as CodeBlockMeta,
    }));

  if (structuredEdits.length > 0) {
    return structuredEdits;
  }

  // Fallback: standard markdown fenced code blocks
  const blocks: Array<{ code: string; meta: CodeBlockMeta }> = [];
  const codeBlockRegex = /```([^\r\n]*)\r?\n([\s\S]*?)```/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = codeBlockRegex.exec(text)) !== null) {
    const textBefore = text.slice(lastIdx, match.index);
    const fenceHeader = match[1] || '';
    const code = match[2].trim();
    if (code) {
      blocks.push({
        code,
        meta: parseCodeBlockMeta(fenceHeader, textBefore, code),
      });
    }
    lastIdx = match.index + match[0].length;
  }
  return blocks;
}

function appendCodeActionBar(
  context: PluginContext,
  codeBox: HTMLElement,
  codeContent: string,
  meta: CodeBlockMeta,
  resolvedTarget: ResolvedCodeTarget,
  onDiffReview: (code: string, meta?: CodeBlockMeta) => Promise<boolean>,
  onSmartApply: (code: string, isAuto?: boolean, meta?: CodeBlockMeta) => Promise<boolean> | boolean,
) {
  const btnBar = document.createElement('div');
  btnBar.className = 'ai-code-bar';

  const targetBadge = document.createElement('span');
  targetBadge.className = `ai-code-target-badge${resolvedTarget.mismatchWarning ? ' is-warn' : ''}`;
  targetBadge.textContent = resolvedTarget.mismatchWarning
    ? `⚠ ${resolvedTarget.name}`
    : `→ ${resolvedTarget.name}`;
  targetBadge.title = resolvedTarget.mismatchWarning
    ? `코드 형식(${meta.lang || 'unknown'})과 현재 파일(${resolvedTarget.name})이 다릅니다`
    : `적용 대상 파일: ${resolvedTarget.path || resolvedTarget.name}`;

  const diffBtn = document.createElement('button');
  diffBtn.className = 'small-btn ai-diff-btn';
  diffBtn.textContent = 'Diff 리뷰';
  diffBtn.title = `"${resolvedTarget.name}" 파일에서 변경 구간을 Diff로 검토 후 수락/거절합니다 (메모리 반영, 별도 저장)`;
  diffBtn.onclick = () => {
    onDiffReview(codeContent, meta);
  };

  const applyBtn = document.createElement('button');
  applyBtn.className = 'small-btn ai-apply-btn';
  applyBtn.textContent = '바로 적용';
  applyBtn.title = `"${resolvedTarget.name}" 파일의 에디터 메모리에 바로 반영합니다 (저장: Ctrl+S)`;
  applyBtn.onclick = () => {
    onSmartApply(codeContent, false, meta);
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

  btnBar.append(targetBadge, diffBtn, applyBtn, insertBtn, copyBtn);
  codeBox.append(btnBar);
}

function renderCommentWithMarkdownFallback(
  context: PluginContext,
  targetEl: HTMLElement,
  text: string,
  attachedFiles: AttachedFileItem[],
  isStreaming: boolean,
  onDiffReview: (code: string, meta?: CodeBlockMeta) => Promise<boolean>,
  onSmartApply: (code: string, isAuto?: boolean, meta?: CodeBlockMeta) => Promise<boolean> | boolean,
) {
  const codeBlockRegex = /```([^\r\n]*)\r?\n([\s\S]*?)```/g;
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

    const fenceHeader = match[1] || '';
    const codeContent = match[2].trim();
    const meta = parseCodeBlockMeta(fenceHeader, textBefore, codeContent);
    const resolvedTarget = resolveTargetForCodeBlock(context, meta, attachedFiles);

    const codeBox = document.createElement('div');
    codeBox.className = 'ai-code-block';

    const pre = document.createElement('pre');
    pre.textContent = codeContent;
    codeBox.append(pre);

    if (!isStreaming) {
      appendCodeActionBar(context, codeBox, codeContent, meta, resolvedTarget, onDiffReview, onSmartApply);
    }

    targetEl.append(codeBox);
    lastIdx = match.index + match[0].length;
  }

  const remaining = text.slice(lastIdx);
  if (remaining.trim()) {
    const openFenceIdx = isStreaming ? remaining.indexOf('```') : -1;
    if (openFenceIdx !== -1) {
      const beforeFence = remaining.slice(0, openFenceIdx).trim();
      if (beforeFence) {
        const mdDiv = document.createElement('div');
        mdDiv.className = 'ai-md-content';
        mdDiv.innerHTML = parseMarkdownToHtml(beforeFence);
        targetEl.append(mdDiv);
      }
      const afterFence = remaining.slice(openFenceIdx + 3).replace(/^[^\r\n]*\r?\n?/, '');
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
}

export function renderToolLogsBlock(targetEl: HTMLElement, toolLogs?: AgentToolLog[]): void {
  if (!toolLogs || toolLogs.length === 0) return;
  const details = document.createElement('details');
  details.className = 'ai-tools-box';

  const summary = document.createElement('summary');
  summary.className = 'ai-tools-summary';
  summary.textContent = `에이전트 도구 실행 ${toolLogs.length}건`;

  const list = document.createElement('div');
  list.className = 'ai-tools-list';
  for (const log of toolLogs) {
    const row = document.createElement('div');
    row.className = `ai-tools-item${log.ok ? '' : ' is-err'}`;
    row.textContent = `${log.ok ? '✓' : '✕'} ${log.toolName}(${log.argsSummary}) → ${log.resultSummary}`;
    list.append(row);
  }

  details.append(summary, list);
  targetEl.append(details);
}

export function renderAssistantContent(
  context: PluginContext,
  targetEl: HTMLElement,
  text: string,
  options?: {
    reasoning?: string;
    toolLogs?: AgentToolLog[];
    isStreaming?: boolean;
    attachedFiles?: AttachedFileItem[];
    onSmartApply?: (code: string, isAuto?: boolean, meta?: CodeBlockMeta) => Promise<boolean> | boolean;
    onDiffReview?: (code: string, meta?: CodeBlockMeta) => Promise<boolean>;
  },
) {
  targetEl.replaceChildren();

  const isStreaming = Boolean(options?.isStreaming);
  const attachedFiles = options?.attachedFiles ?? [];
  const onSmartApply =
    options?.onSmartApply ?? ((c, a, m) => executeSmartApply(context, c, a, m, attachedFiles));
  const onDiffReview =
    options?.onDiffReview ?? ((c, m) => executeDiffReview(context, c, m, attachedFiles));

  if (options?.toolLogs && options.toolLogs.length > 0) {
    renderToolLogsBlock(targetEl, options.toolLogs);
  }

  if (options?.reasoning) {
    renderThinkingBlock(targetEl, options.reasoning, isStreaming);
  }

  const segments = parseMigotoResponseSegments(text, isStreaming);

  for (const seg of segments) {
    if (seg.type === 'comment') {
      renderCommentWithMarkdownFallback(
        context,
        targetEl,
        seg.text,
        attachedFiles,
        isStreaming,
        onDiffReview,
        onSmartApply,
      );
      continue;
    }

    // Structured <migoto-edit> card
    const { action, isIncomplete } = seg;
    const meta: CodeBlockMeta = {
      lang: getFileExt(action.file),
      fileHint: action.file || undefined,
      explicitMode: action.mode,
      summary: action.summary || undefined,
    };
    const resolvedTarget = resolveTargetForCodeBlock(context, meta, attachedFiles);

    const codeBox = document.createElement('div');
    codeBox.className = 'ai-code-block ai-edit-card';

    const header = document.createElement('div');
    header.className = 'ai-edit-card-header';

    const titleRow = document.createElement('div');
    titleRow.className = 'ai-edit-card-title-row';

    const fileLabel = document.createElement('span');
    fileLabel.className = 'ai-edit-card-file';
    fileLabel.textContent = isIncomplete
      ? `📝 ${action.file || resolvedTarget.name} 작성 중...`
      : action.mode === 'create'
        ? `✨ ${action.file || '새 파일'}`
        : `📄 ${action.file || resolvedTarget.name}`;

    const modeBadge = document.createElement('span');
    modeBadge.className = `ai-edit-mode-badge ${
      action.mode === 'replace'
        ? 'is-replace'
        : action.mode === 'patch'
          ? 'is-patch'
          : action.mode === 'create'
            ? 'is-create'
            : 'is-merge'
    }`;
    modeBadge.textContent =
      action.mode === 'replace'
        ? '파일 교체'
        : action.mode === 'patch'
          ? '부분 패치'
          : action.mode === 'create'
            ? '새 파일 생성'
            : '섹션 병합';

    titleRow.append(fileLabel, modeBadge);
    header.append(titleRow);

    if (action.summary) {
      const summaryEl = document.createElement('div');
      summaryEl.className = 'ai-edit-card-summary';
      summaryEl.textContent = action.summary;
      header.append(summaryEl);
    }

    codeBox.append(header);

    const pre = document.createElement('pre');
    pre.textContent = action.code;
    codeBox.append(pre);

    if (!isStreaming && !isIncomplete) {
      if (action.mode === 'create') {
        const btnBar = document.createElement('div');
        btnBar.className = 'ai-code-bar';

        const targetBadge = document.createElement('span');
        targetBadge.className = 'ai-code-target-badge';
        targetBadge.textContent = `+ ${action.file || '새 파일'}`;
        targetBadge.title = `생성될 파일 경로: ${action.file}`;

        const createBtn = document.createElement('button');
        createBtn.className = 'small-btn ai-create-btn';
        createBtn.textContent = '파일 생성 및 열기';
        createBtn.title = `워크스페이스에 "${action.file}" 파일을 생성하고 에디터에서 엽니다`;
        createBtn.onclick = () => {
          executeCreateFile(context, action.code, action.file);
        };

        const copyBtn = document.createElement('button');
        copyBtn.className = 'small-btn';
        copyBtn.textContent = '복사';
        copyBtn.onclick = () => {
          navigator.clipboard.writeText(action.code);
          context.ui.showToast('클립보드에 복사되었습니다.', 'info');
        };

        btnBar.append(targetBadge, createBtn, copyBtn);
        codeBox.append(btnBar);
      } else {
        appendCodeActionBar(context, codeBox, action.code, meta, resolvedTarget, onDiffReview, onSmartApply);
      }
    }

    targetEl.append(codeBox);
  }

  if (isStreaming) {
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
