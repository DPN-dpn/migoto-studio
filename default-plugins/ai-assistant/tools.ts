/**
 * tools.ts
 * AI 모딩 에이전트용 OpenAI 호환 Function Calling 도구 정의 및 실행기
 * - list_ini_sections: INI 파일 섹션 목차 조회
 * - read_ini_section: 특정 INI 섹션 원문 정밀 읽기
 * - read_file_lines: HLSL/INI/Python 등 임의 파일의 특정 라인 범위 읽기
 * - search_workspace: 워크스페이스 전체 심볼/해시/텍스트 검색
 */

import type { PluginContext } from '../../src/plugins/types.ts';
import type { AttachedFileItem } from './context-builder.ts';

export interface AgentToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, any>;
  };
}

export interface AgentToolLog {
  toolName: string;
  argsSummary: string;
  resultSummary: string;
  ok: boolean;
}

export const AGENT_TOOLS: AgentToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'list_workspace_files',
      description:
        '현재 열려 있는 모드 워크스페이스 폴더 내 파일 목록(.ini, .hlsl, .dds, .buf 등)을 조회합니다. 사용자가 파일을 따로 첨부하지 않았을 때 폴더 구조를 파악하는 데 사용하세요.',
      parameters: {
        type: 'object',
        properties: {
          pattern: {
            type: 'string',
            description: '선택적 glob 필터 패턴 (예: "**/*.ini", "**/*.hlsl", 기본값 "**/*")',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_ini_sections',
      description:
        '지정한 INI 파일(생략 시 현재 열린 파일)에 선언된 모든 섹션 목록, 그룹, hash/key 속성, 라인 번호와 전역 변수 목록을 반환합니다.',
      parameters: {
        type: 'object',
        properties: {
          file: {
            type: 'string',
            description: '조회할 INI 파일명 또는 경로 (생략하면 현재 활성 파일)',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_ini_section',
      description:
        'INI 파일에서 특정 섹션 이름(예: CustomShaderRobinSheer, TextureOverrideBody, Constants)의 전체 원문을 읽어옵니다.',
      parameters: {
        type: 'object',
        properties: {
          sectionName: {
            type: 'string',
            description: '읽을 INI 섹션 이름 (대괄호 [] 제외)',
          },
          file: {
            type: 'string',
            description: '대상 INI 파일명 또는 경로 (생략하면 현재 활성 파일 또는 첨부된 INI 파일)',
          },
        },
        required: ['sectionName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file_lines',
      description:
        '첨부된 파일, 열린 탭, 또는 워크스페이스 내 텍스트 파일(.hlsl, .ini, .py 등)의 지정된 라인 범위 내용을 줄 번호와 함께 읽습니다.',
      parameters: {
        type: 'object',
        properties: {
          file: {
            type: 'string',
            description: '읽을 파일명 또는 경로 (예: RobinSheerFabric.hlsl, mod.ini)',
          },
          startLine: {
            type: 'integer',
            description: '시작 라인 번호 (1-based, 기본값 1)',
          },
          endLine: {
            type: 'integer',
            description: '끝 라인 번호 (1-based, 최대 200줄씩 읽기 권장)',
          },
        },
        required: ['file'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_workspace',
      description:
        '열린 탭과 워크스페이스 폴더 전체에서 특정 문자열(해시, 변수명, 섹션명, 셰이더 파일명 등)을 검색합니다.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '검색할 문자열 또는 심볼명',
          },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_mod_slots',
      description:
        '현재 열린 모드의 파츠(Body, Head, Dress 등), 각 파츠에 연결된 텍스처 슬롯(ps-t0, ps-t1, ZZMI SlotFix 등), 그리고 폴더에서 감지된 DDS 텍스처 파일 목록을 조회합니다.',
      parameters: {
        type: 'object',
        properties: {},
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_ini_symbols',
      description:
        '지정한 INI 파일(생략 시 현재 활성 파일)에 선언된 모든 전역/지역 변수($var), Resource 섹션, CommandList 섹션 목록을 요약 반환합니다.',
      parameters: {
        type: 'object',
        properties: {
          file: {
            type: 'string',
            description: '대상 INI 파일명 또는 경로 (생략하면 현재 활성 파일)',
          },
        },
        required: [],
      },
    },
  },
];

async function resolveAndReadFile(
  context: PluginContext,
  requestedFile: string | undefined,
  attachedFiles: AttachedFileItem[],
  preferIni = false,
): Promise<{ name: string; text: string } | null> {
  const activeFile = context.workspace.getCurrentFile();
  const activeName = activeFile?.name || 'document.ini';
  const activePath = activeFile?.path || null;
  const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
  const base = (p: string) => (p.replace(/\\/g, '/').split('/').pop() || p).toLowerCase();

  // 파일명이 생략된 경우
  if (!requestedFile || !requestedFile.trim()) {
    if (preferIni && !/\.(ini|cfg)$/i.test(activeName)) {
      const attachedIni = attachedFiles.find((f) => /\.(ini|cfg)$/i.test(f.name));
      if (attachedIni && attachedIni.path && typeof context.workspace.readTextFile === 'function') {
        try {
          const text = await context.workspace.readTextFile(attachedIni.path);
          return { name: attachedIni.name, text };
        } catch {}
      }
    }
    return { name: activeName, text: context.editor.getText() };
  }

  const target = requestedFile.trim();
  const targetNorm = norm(target);
  const targetBase = base(target);

  // 1. 현재 활성 파일과 일치하면 에디터 최신 메모리 내용 반환
  if (
    (activePath && (norm(activePath) === targetNorm || norm(activePath).endsWith(`/${targetNorm}`))) ||
    base(activeName) === targetBase
  ) {
    return { name: activeName, text: context.editor.getText() };
  }

  // 2. 첨부 파일 목록에서 탐색
  const matchedAttached = attachedFiles.find(
    (f) =>
      (f.path && (norm(f.path) === targetNorm || norm(f.path).endsWith(`/${targetNorm}`))) ||
      base(f.name) === targetBase,
  );
  if (matchedAttached?.path && typeof context.workspace.readTextFile === 'function') {
    try {
      const text = await context.workspace.readTextFile(matchedAttached.path);
      return { name: matchedAttached.name, text };
    } catch {}
  }

  // 3. 열린 탭에서 탐색
  const openTabs = typeof context.workspace.getOpenTabs === 'function' ? context.workspace.getOpenTabs() : [];
  const matchedTab = openTabs.find(
    (t) =>
      (t.path && (norm(t.path) === targetNorm || norm(t.path).endsWith(`/${targetNorm}`))) ||
      base(t.title) === targetBase,
  );
  if (matchedTab?.path && typeof context.workspace.readTextFile === 'function') {
    try {
      const text = await context.workspace.readTextFile(matchedTab.path);
      return { name: matchedTab.title, text };
    } catch {}
  }

  // 4. 워크스페이스 파일 직접 읽기 시도
  if (typeof context.workspace.readTextFile === 'function') {
    try {
      const text = await context.workspace.readTextFile(target);
      return { name: target.split(/[\\/]/).pop() || target, text };
    } catch {}

    // 워크스페이스 findFiles로 상대/파일명 검색
    if (typeof context.workspace.findFiles === 'function') {
      try {
        const found = await context.workspace.findFiles(`**/${targetBase}`, { maxResults: 3 });
        if (found.length > 0) {
          const text = await context.workspace.readTextFile(found[0]);
          return { name: found[0].split(/[\\/]/).pop() || targetBase, text };
        }
      } catch {}
    }
  }

  return null;
}

export async function executeAgentTool(
  context: PluginContext,
  toolName: string,
  rawArgs: string,
  attachedFiles: AttachedFileItem[],
): Promise<{ content: string; log: AgentToolLog }> {
  let args: Record<string, any> = {};
  try {
    args = rawArgs && rawArgs.trim() ? JSON.parse(rawArgs) : {};
  } catch {
    return {
      content: `도구 인자 JSON 파싱 실패: ${rawArgs}`,
      log: { toolName, argsSummary: rawArgs.slice(0, 60), resultSummary: '인자 파싱 오류', ok: false },
    };
  }

  if (toolName === 'list_workspace_files') {
    const pattern = typeof args.pattern === 'string' && args.pattern.trim() ? args.pattern.trim() : '**/*';
    const curFolder = typeof context.workspace.getCurrentFolder === 'function' ? context.workspace.getCurrentFolder() : null;
    if (!curFolder || typeof context.workspace.findFiles !== 'function') {
      const openTabs = typeof context.workspace.getOpenTabs === 'function' ? context.workspace.getOpenTabs() : [];
      if (openTabs.length === 0) {
        return {
          content: '현재 열려 있는 모드 폴더나 탭이 없습니다.',
          log: { toolName, argsSummary: pattern, resultSummary: '열린 폴더 없음', ok: false },
        };
      }
      const tabList = openTabs.map((t) => `- ${t.title}${t.path ? ` (${t.path})` : ''}`).join('\n');
      return {
        content: `[열린 폴더 없음 — 현재 열린 탭 ${openTabs.length}개]\n${tabList}`,
        log: { toolName, argsSummary: pattern, resultSummary: `열린 탭 ${openTabs.length}개 반환`, ok: true },
      };
    }

    try {
      const files = await context.workspace.findFiles(pattern, { maxResults: 80 });
      const normFolder = curFolder.replace(/\\/g, '/').replace(/\/+$/, '');
      const relList = files.map((f) => {
        const nf = f.replace(/\\/g, '/');
        return nf.toLowerCase().startsWith(normFolder.toLowerCase() + '/')
          ? nf.slice(normFolder.length + 1)
          : nf;
      });
      return {
        content: `[워크스페이스 폴더: ${curFolder} — 패턴 "${pattern}" 일치 ${relList.length}개]\n${relList.join('\n') || '(파일 없음)'}`,
        log: { toolName, argsSummary: pattern, resultSummary: `${relList.length}개 파일 조회`, ok: true },
      };
    } catch (err: any) {
      return {
        content: `워크스페이스 파일 조회 실패: ${err?.message || err}`,
        log: { toolName, argsSummary: pattern, resultSummary: '조회 오류', ok: false },
      };
    }
  }

  if (toolName === 'list_ini_sections') {
    const fileArg = typeof args.file === 'string' ? args.file : undefined;
    const loaded = await resolveAndReadFile(context, fileArg, attachedFiles, true);
    if (!loaded) {
      return {
        content: `파일을 찾을 수 없습니다: ${fileArg || '(현재 파일)'}`,
        log: { toolName, argsSummary: fileArg || '현재 파일', resultSummary: '파일 없음', ok: false },
      };
    }
    const doc = context.ini.parse(loaded.text);
    const lines = doc.sections.map((s) => {
      const grp = context.ini.classifySection(s.name);
      const prop = s.properties['hash']
        ? `hash=${s.properties['hash']}`
        : s.properties['key']
          ? `key=${s.properties['key']}`
          : s.properties['ps']
            ? `ps=${s.properties['ps']}`
            : '';
      return `[${s.name}] (${grp}${prop ? `, ${prop}` : ''}, L${s.startLine}-${s.endLine})`;
    });
    const content = `[${loaded.name} 섹션 목록 — 총 ${doc.sections.length}개]\n${lines.join('\n')}`;
    return {
      content,
      log: { toolName, argsSummary: loaded.name, resultSummary: `${doc.sections.length}개 섹션 목차 조회`, ok: true },
    };
  }

  if (toolName === 'read_ini_section') {
    const sectionName = String(args.sectionName || '').trim().replace(/^\[|\]$/g, '');
    const fileArg = typeof args.file === 'string' ? args.file : undefined;
    if (!sectionName) {
      return {
        content: 'sectionName 인자가 필요합니다.',
        log: { toolName, argsSummary: '(비어 있음)', resultSummary: '인자 누락', ok: false },
      };
    }

    const loaded = await resolveAndReadFile(context, fileArg, attachedFiles, true);
    if (!loaded) {
      return {
        content: `파일을 찾을 수 없습니다: ${fileArg || '(현재 파일)'}`,
        log: { toolName, argsSummary: `${fileArg || ''} [${sectionName}]`, resultSummary: '파일 없음', ok: false },
      };
    }

    const doc = context.ini.parse(loaded.text);
    const lowerTarget = sectionName.toLowerCase();
    let found = doc.sections.find((s) => s.name.toLowerCase() === lowerTarget);
    if (!found) {
      found = doc.sections.find((s) => s.name.toLowerCase().includes(lowerTarget));
    }

    if (!found) {
      const similar = doc.sections
        .map((s) => s.name)
        .filter((n) => n.toLowerCase().includes(lowerTarget.slice(0, 4)))
        .slice(0, 8);
      return {
        content: `"${loaded.name}"에서 섹션 [${sectionName}]을 찾을 수 없습니다.${similar.length > 0 ? ` 유사 섹션: ${similar.join(', ')}` : ''}`,
        log: { toolName, argsSummary: `${loaded.name} [${sectionName}]`, resultSummary: '섹션 없음', ok: false },
      };
    }

    const lineCount = found.fullText.split('\n').length;
    return {
      content: `[${loaded.name} — [${found.name}] (L${found.startLine}-${found.endLine})]\n${found.fullText}`,
      log: {
        toolName,
        argsSummary: `${loaded.name} [${found.name}]`,
        resultSummary: `${lineCount}줄 읽음 (L${found.startLine}-${found.endLine})`,
        ok: true,
      },
    };
  }

  if (toolName === 'read_file_lines') {
    const fileArg = String(args.file || '').trim();
    const loaded = await resolveAndReadFile(context, fileArg, attachedFiles, false);
    if (!loaded) {
      return {
        content: `파일을 찾을 수 없습니다: ${fileArg}`,
        log: { toolName, argsSummary: fileArg, resultSummary: '파일 없음', ok: false },
      };
    }

    const allLines = loaded.text.split(/\r?\n/);
    const total = allLines.length;
    const start = Math.max(1, Number(args.startLine) || 1);
    const maxEnd = Math.min(total, start + 199);
    const end = args.endLine ? Math.min(maxEnd, Math.max(start, Number(args.endLine))) : Math.min(total, start + 149);

    const numbered = allLines
      .slice(start - 1, end)
      .map((line, idx) => `${start + idx}: ${line}`)
      .join('\n');

    return {
      content: `[${loaded.name} L${start}-${end} / 총 ${total}줄]\n${numbered}`,
      log: {
        toolName,
        argsSummary: `${loaded.name} L${start}-${end}`,
        resultSummary: `${end - start + 1}줄 읽음 (총 ${total}줄)`,
        ok: true,
      },
    };
  }

  if (toolName === 'search_workspace') {
    const query = String(args.query || '').trim();
    if (!query) {
      return {
        content: 'query 인자가 필요합니다.',
        log: { toolName, argsSummary: '(비어 있음)', resultSummary: '인자 누락', ok: false },
      };
    }

    if (typeof context.workspace.search !== 'function') {
      return {
        content: '현재 환경에서는 워크스페이스 검색 API를 사용할 수 없습니다.',
        log: { toolName, argsSummary: query, resultSummary: '검색 미지원', ok: false },
      };
    }

    try {
      const results = await context.workspace.search(query, { caseSensitive: false });
      const top = results.slice(0, 25);
      if (top.length === 0) {
        return {
          content: `"${query}"에 대한 검색 결과가 없습니다.`,
          log: { toolName, argsSummary: query, resultSummary: '0건 일치', ok: true },
        };
      }
      const formatted = top
        .map((r) => `${r.fileName}:${r.line}: ${r.lineContent.trim()}`)
        .join('\n');
      return {
        content: `[워크스페이스 검색 "${query}" — 총 ${results.length}건 중 상위 ${top.length}건]\n${formatted}`,
        log: { toolName, argsSummary: query, resultSummary: `${results.length}건 발견`, ok: true },
      };
    } catch (err: any) {
      return {
        content: `검색 실패: ${err?.message || err}`,
        log: { toolName, argsSummary: query, resultSummary: '검색 오류', ok: false },
      };
    }
  }

  if (toolName === 'get_mod_slots') {
    if (!context.slots || typeof context.slots.getSlots !== 'function') {
      return {
        content: '현재 환경에서는 모드 슬롯 정보를 조회할 수 없습니다.',
        log: { toolName, argsSummary: 'slots', resultSummary: '슬롯 API 미지원', ok: false },
      };
    }
    try {
      let slots = context.slots.getSlots();
      if ((!slots || slots.length === 0) && typeof context.slots.refreshSlots === 'function') {
        slots = await context.slots.refreshSlots();
      }
      const textures =
        typeof context.slots.getDetectedTextureFiles === 'function'
          ? context.slots.getDetectedTextureFiles()
          : [];
      const lines: string[] = [];
      lines.push(`[모드 파츠 및 텍스처 슬롯 분석 — 파츠 ${slots.length}개, 감지된 텍스처 ${textures.length}개]`);
      for (const s of slots) {
        const texList = (s.textureSlots || [])
          .map((t) => `${t.slotId || t.slotType}=${t.textureFile || t.resourceRef || '?'}`)
          .join(', ');
        const extra = [s.hash ? `hash=${s.hash}` : '', s.drawIndexed ? `drawindexed=${s.drawIndexed}` : '']
          .filter(Boolean)
          .join(', ');
        lines.push(
          `- 파츠 "${s.partName || s.part}" [${s.sectionName || ''}]${extra ? ` (${extra})` : ''}${texList ? `: ${texList}` : ''}`,
        );
      }
      if (textures.length > 0) {
        lines.push(`- 감지된 텍스처 파일 (최대 30개): ${textures.slice(0, 30).join(', ')}`);
      }
      return {
        content: lines.join('\n'),
        log: {
          toolName,
          argsSummary: '모드 슬롯',
          resultSummary: `파츠 ${slots.length}개, 텍스처 ${textures.length}개 조회`,
          ok: true,
        },
      };
    } catch (err: any) {
      return {
        content: `슬롯 조회 실패: ${err?.message || err}`,
        log: { toolName, argsSummary: '모드 슬롯', resultSummary: '조회 오류', ok: false },
      };
    }
  }

  if (toolName === 'get_ini_symbols') {
    const fileArg = typeof args.file === 'string' ? args.file : undefined;
    const loaded = await resolveAndReadFile(context, fileArg, attachedFiles, true);
    if (!loaded) {
      return {
        content: `파일을 찾을 수 없습니다: ${fileArg || '(현재 파일)'}`,
        log: { toolName, argsSummary: fileArg || '현재 파일', resultSummary: '파일 없음', ok: false },
      };
    }
    const syms = context.ini.extractSymbols(loaded.text);
    const varList = Object.entries(syms.variables || {}).map(([k, v]) => `$${k}${v ? ` (${v})` : ''}`);
    const content = [
      `[${loaded.name} 심볼 요약]`,
      `- 변수 (${varList.length}개): ${varList.slice(0, 40).join(', ') || '없음'}`,
      `- CommandList (${syms.commandLists.length}개): ${syms.commandLists.slice(0, 40).join(', ') || '없음'}`,
      `- Resource (${syms.resources.length}개): ${syms.resources.slice(0, 40).join(', ') || '없음'}`,
    ].join('\n');
    return {
      content,
      log: {
        toolName,
        argsSummary: loaded.name,
        resultSummary: `변수 ${varList.length}, CL ${syms.commandLists.length}, Res ${syms.resources.length}`,
        ok: true,
      },
    };
  }

  return {
    content: `알 수 없는 도구입니다: ${toolName}`,
    log: { toolName, argsSummary: rawArgs.slice(0, 40), resultSummary: '알 수 없는 도구', ok: false },
  };
}
