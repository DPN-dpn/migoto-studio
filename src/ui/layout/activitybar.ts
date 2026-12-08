import { getSettings, updateSettings, onSettingsChange } from '../../core/workspace/settings';
import type { OutlinePanel } from '../panels/outline';
import { renderPluginIcon } from '../../plugins/types';

export type ActivityPanel = 'explorer' | 'search' | 'outline' | 'templates' | 'plugins' | 'slots' | string;

export interface DynamicTab {
  id: string;
  pluginId?: string;
  icon: string;
  title: string;
  panelEl: HTMLElement;
}

/**
 * VS Code-style vertical Activity Bar on the far left.
 * Lets users switch between Explorer, Outline, Templates, Plugins, Slots, and dynamic plugin tabs,
 * or toggle the entire sidebar by clicking the active icon.
 * Bottom icons provide quick access to Settings and Help.
 */
export class ActivityBar {
  private activePanel: ActivityPanel = 'explorer';
  private dynamicTabs: Map<string, DynamicTab & { btnEl: HTMLElement }> = new Map();

  constructor(
    private barEl: HTMLElement,
    private explorerBtn: HTMLElement,
    private searchBtn: HTMLElement,
    private outlineBtn: HTMLElement,
    private templatesBtn: HTMLElement,
    private pluginsBtn: HTMLElement,
    private panelExplorer: HTMLElement,
    private panelSearch: HTMLElement,
    private panelOutline: HTMLElement,
    private panelTemplates: HTMLElement,
    private panelPlugins: HTMLElement,
    private outline: OutlinePanel,
    private onOpenSettings: () => void,
    private slotsBtn?: HTMLElement,
    private panelSlots?: HTMLElement,
  ) {
    this.bindEvents();
    this.updateActiveUi();

    onSettingsChange(() => {
      this.syncWithSidebarVisibility();
    });
  }

  registerDynamicTab(tab: DynamicTab): { dispose: () => void } {
    if (this.dynamicTabs.has(tab.id)) {
      this.unregisterDynamicTab(tab.id);
    }

    const btn = document.createElement('button');
    btn.className = 'activity-bar-btn';
    btn.id = `act-${tab.id}`;
    btn.title = tab.title;
    btn.setAttribute('aria-label', tab.title);
    btn.innerHTML = `<span>${renderPluginIcon(tab.icon)}</span>`;
    btn.addEventListener('click', () => this.handlePanelClick(tab.id));

    // Place into custom plugins container in activity-bar-top (below explorer/plugins with separator)
    let container = this.barEl.querySelector<HTMLElement>('#act-plugins-custom');
    let separator = this.barEl.querySelector<HTMLElement>('#act-plugins-separator');

    if (!container) {
      const actTop = this.barEl.querySelector<HTMLElement>('.activity-bar-top');
      if (actTop) {
        if (!separator) {
          separator = document.createElement('div');
          separator.id = 'act-plugins-separator';
          separator.className = 'activity-bar-separator';
          actTop.appendChild(separator);
        }
        container = document.createElement('div');
        container.id = 'act-plugins-custom';
        container.className = 'activity-bar-custom-plugins';
        actTop.appendChild(container);
      } else {
        container = this.barEl;
      }
    }

    container.appendChild(btn);
    if (separator) {
      separator.hidden = false;
    }

    this.dynamicTabs.set(tab.id, { ...tab, btnEl: btn });
    this.updateActiveUi();

    return {
      dispose: () => this.unregisterDynamicTab(tab.id),
    };
  }

  unregisterDynamicTab(id: string) {
    const entry = this.dynamicTabs.get(id);
    if (!entry) return;
    entry.btnEl.remove();
    this.dynamicTabs.delete(id);

    if (this.dynamicTabs.size === 0) {
      const separator = this.barEl.querySelector<HTMLElement>('#act-plugins-separator');
      if (separator) {
        separator.hidden = true;
      }
    }

    if (this.activePanel === id) {
      this.switchTo('explorer');
    } else {
      this.updateActiveUi();
    }
  }

  reorderDynamicTabs(order: string[]) {
    const container = this.barEl.querySelector<HTMLElement>('#act-plugins-custom');
    if (!container) return;

    const placedTabIds = new Set<string>();

    for (const targetId of order) {
      for (const [tabId, entry] of this.dynamicTabs.entries()) {
        if (placedTabIds.has(tabId)) continue;
        if (entry.pluginId === targetId || tabId === targetId) {
          if (entry.btnEl) {
            container.appendChild(entry.btnEl);
          }
          placedTabIds.add(tabId);
        }
      }
    }

    // Append any remaining tabs that were not matched in the order array
    for (const [tabId, entry] of this.dynamicTabs.entries()) {
      if (!placedTabIds.has(tabId) && entry.btnEl) {
        container.appendChild(entry.btnEl);
      }
    }
  }

  get currentPanel(): ActivityPanel {
    return this.activePanel;
  }

  get isSidebarVisible(): boolean {
    return getSettings().showOutline;
  }

  private bindEvents() {
    this.explorerBtn.addEventListener('click', () => this.handlePanelClick('explorer'));
    this.searchBtn.addEventListener('click', () => this.handlePanelClick('search'));
    this.outlineBtn.addEventListener('click', () => this.handlePanelClick('outline'));
    this.templatesBtn.addEventListener('click', () => this.handlePanelClick('templates'));
    this.pluginsBtn.addEventListener('click', () => this.handlePanelClick('plugins'));
    this.slotsBtn?.addEventListener('click', () => this.handlePanelClick('slots'));

    const settingsBtn = this.barEl.querySelector('#act-settings');
    settingsBtn?.addEventListener('click', () => this.onOpenSettings());
  }

  handlePanelClick(panel: ActivityPanel) {
    const isShowing = getSettings().showOutline;

    if (isShowing && this.activePanel === panel) {
      // Toggle sidebar off (VS Code behavior: clicking active tab collapses sidebar)
      updateSettings({ showOutline: false });
    } else {
      // Switch panel and ensure sidebar is visible
      this.activePanel = panel;
      if (!isShowing) {
        updateSettings({ showOutline: true });
      } else {
        this.updateActiveUi();
      }
    }
  }

  switchTo(panel: ActivityPanel) {
    this.activePanel = panel;
    if (!getSettings().showOutline) {
      updateSettings({ showOutline: true });
    } else {
      this.updateActiveUi();
    }
  }

  /**
   * 플러그인 재구성 후 이전 사이드바 패널 선택 및 표시 상태를 복원합니다.
   * 사이드바가 원래 닫혀 있었다면 강제로 열지 않고 활성 패널만 복원합니다.
   */
  restorePanel(panel: ActivityPanel, wasVisible: boolean) {
    this.activePanel = panel;
    if (wasVisible && !getSettings().showOutline) {
      updateSettings({ showOutline: true });
    } else if (!wasVisible && getSettings().showOutline) {
      updateSettings({ showOutline: false });
    } else {
      this.updateActiveUi();
    }
  }

  toggleSidebar() {
    updateSettings({ showOutline: !getSettings().showOutline });
  }

  private syncWithSidebarVisibility() {
    this.updateActiveUi();
  }

  private updateActiveUi() {
    const isShowing = getSettings().showOutline;

    const isExp = isShowing && this.activePanel === 'explorer';
    const isSrc = isShowing && this.activePanel === 'search';
    const isOut = isShowing && this.activePanel === 'outline';
    const isTpl = isShowing && this.activePanel === 'templates';
    const isPlg = isShowing && this.activePanel === 'plugins';
    const isSlt = isShowing && this.activePanel === 'slots';

    this.explorerBtn.classList.toggle('active', isExp);
    this.explorerBtn.setAttribute('aria-pressed', String(isExp));

    this.searchBtn.classList.toggle('active', isSrc);
    this.searchBtn.setAttribute('aria-pressed', String(isSrc));

    this.outlineBtn.classList.toggle('active', isOut);
    this.outlineBtn.setAttribute('aria-pressed', String(isOut));

    this.templatesBtn.classList.toggle('active', isTpl);
    this.templatesBtn.setAttribute('aria-pressed', String(isTpl));

    this.pluginsBtn.classList.toggle('active', isPlg);
    this.pluginsBtn.setAttribute('aria-pressed', String(isPlg));

    if (this.slotsBtn) {
      this.slotsBtn.classList.toggle('active', isSlt);
      this.slotsBtn.setAttribute('aria-pressed', String(isSlt));
    }

    // Show/hide sub-panels inside the sidebar
    this.panelExplorer.hidden = this.activePanel !== 'explorer';
    this.panelSearch.hidden = this.activePanel !== 'search';
    this.panelOutline.hidden = this.activePanel !== 'outline';
    this.panelTemplates.hidden = this.activePanel !== 'templates';
    this.panelPlugins.hidden = this.activePanel !== 'plugins';
    if (this.panelSlots) {
      this.panelSlots.hidden = this.activePanel !== 'slots';
    }

    // Show/hide dynamic tabs
    for (const [id, tab] of this.dynamicTabs) {
      const isActive = isShowing && this.activePanel === id;
      tab.btnEl.classList.toggle('active', isActive);
      tab.btnEl.setAttribute('aria-pressed', String(isActive));
      tab.panelEl.hidden = this.activePanel !== id;
    }
  }
}
