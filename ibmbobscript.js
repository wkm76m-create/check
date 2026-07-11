// ==UserScript==
// @name         StockTitan Professional News Filter
// @namespace    https://www.stocktitan.net/
// @version      1.1.0
// @description  Mobile-friendly keyword highlighter and bullish/bearish rule filter for StockTitan news pages.
// @author       Codex
// @match        https://www.stocktitan.net/news/today*
// @match        https://www.stocktitan.net/news/live.html*
// @match   https://www.stocktitan.net/news/2026*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

(function () {
  'use strict';

  const APP_ID = 'stnf-root';
  const STYLE_ID = 'stnf-page-style';
  const STORAGE_KEY = 'stnf.settings.v1';
  const CARD_SELECTOR = '.news-row[data-news-id], .news-row';
  const TITLE_SELECTOR = '[name="title"], .feed-news-title, a[id^="news-title"]';
  const TICKER_SELECTOR = '[name="tickers"], .news-list-tickers';
  const TAG_SELECTOR = '[name="tags"], .news-list-tags';

  const DEFAULT_SETTINGS = {
    enabled: true,
    activeTab: 'keywords',
    panelOpen: true,
    keywordScope: 'cards',
    autoRefresh: true,
    keywords: [],
    rules: [],
    logs: []
  };

  const DEFAULT_KEYWORD = {
    id: '',
    text: '',
    description: '',
    enabled: true,
    caseSensitive: false,
    wholeWord: false,
    highlight: true,
    background: '#ffe66d',
    color: '#111827',
    enlarge: false,
    scale: 1.16
  };

  const DEFAULT_RULE = {
    id: '',
    name: '',
    type: 'bullish',
    enabled: true,
    priority: false,
    terms: '',
    logic: '',
    caseSensitive: false,
    wholeWord: false,
    criteriaMode: 'all',
    targets: {
      title: true,
      tickers: true,
      tags: true,
      card: true
    },
    titleFilters: {
      enabled: false,
      wordEnabled: false,
      wordMin: '',
      wordMax: '',
      charEnabled: false,
      charMin: '',
      charMax: ''
    },
    actions: {
      highlightCard: true,
      cardAccent: '#31d07f',
      cardBackground: 'rgba(49, 208, 127, 0.12)',
      highlightText: false,
      textBackground: '#ffe66d',
      colorText: false,
      textColor: '#ffffff',
      enlargeText: false,
      textScale: 1.08,
      highlightWords: true,
      wordBackground: '#ffe66d',
      wordColor: '#101828',
      enlargeWords: false,
      wordScale: 1.14,
      dimCard: false,
      dimOpacity: 0.34,
      hideCard: false
    },
    readAloud: false
  };

  const runtime = {
    settings: null,
    shadow: null,
    host: null,
    observer: null,
    applyTimer: 0,
    applying: false,
    keywordMatches: new Map(),
    keywordIndex: new Map(),
    ruleMatches: new Map(),
    ruleIndex: new Map(),
    cardSeenCounter: 0,
    currentTarget: null,
    currentTargets: [],
    spokenCardIds: new Set(),
    summary: {
      cards: 0,
      hidden: 0,
      dimmed: 0,
      bullish: 0,
      bearish: 0,
      keywordHits: 0
    }
  };

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function createId(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function normalizeSettings(input) {
    const saved = input && typeof input === 'object' ? input : {};
    const settings = Object.assign(clone(DEFAULT_SETTINGS), saved);
    settings.keywords = Array.isArray(saved.keywords)
      ? saved.keywords.map(normalizeKeyword).filter((item) => item.text)
      : [];
    settings.rules = Array.isArray(saved.rules)
      ? saved.rules.map(normalizeRule)
      : [];
    settings.logs = Array.isArray(saved.logs) ? saved.logs : [];
    settings.activeTab = ['keywords', 'rules', 'options', 'logs'].includes(settings.activeTab)
      ? settings.activeTab
      : 'keywords';
    settings.keywordScope = settings.keywordScope === 'page' ? 'page' : 'cards';
    settings.enabled = settings.enabled !== false;
    settings.panelOpen = settings.panelOpen !== false;
    settings.autoRefresh = settings.autoRefresh !== false;
    return settings;
  }

  function normalizeKeyword(item) {
    const keyword = Object.assign(clone(DEFAULT_KEYWORD), item || {});
    keyword.id = keyword.id || createId('kw');
    keyword.text = String(keyword.text || '').trim();
    keyword.description = String(keyword.description || '');
    keyword.scale = clampNumber(keyword.scale, 1, 1.8, DEFAULT_KEYWORD.scale);
    keyword.background = sanitizeColor(keyword.background, DEFAULT_KEYWORD.background);
    keyword.color = sanitizeColor(keyword.color, DEFAULT_KEYWORD.color);
    return keyword;
  }

  function normalizeRule(item) {
    const rule = Object.assign(clone(DEFAULT_RULE), item || {});
    rule.id = rule.id || createId('rule');
    rule.name = String(rule.name || '').trim() || (rule.type === 'bearish' ? 'Bearish rule' : 'Bullish rule');
    rule.type = rule.type === 'bearish' ? 'bearish' : 'bullish';
    rule.priority = rule.priority === true;
    rule.readAloud = rule.readAloud === true;
    rule.criteriaMode = rule.criteriaMode === 'any' ? 'any' : 'all';
    rule.targets = Object.assign(clone(DEFAULT_RULE.targets), item && item.targets ? item.targets : {});
    rule.titleFilters = Object.assign(clone(DEFAULT_RULE.titleFilters), item && item.titleFilters ? item.titleFilters : {});
    rule.actions = Object.assign(clone(DEFAULT_RULE.actions), item && item.actions ? item.actions : {});
    if (rule.type === 'bearish' && (!item || !item.actions)) {
      rule.actions.highlightCard = false;
      rule.actions.highlightWords = true;
      rule.actions.dimCard = true;
      rule.actions.cardAccent = '#ff6b6b';
      rule.actions.cardBackground = 'rgba(255, 107, 107, 0.12)';
      rule.actions.wordBackground = '#ffb3b3';
    }
    rule.actions.cardAccent = sanitizeColor(rule.actions.cardAccent, rule.type === 'bearish' ? '#ff6b6b' : '#31d07f');
    rule.actions.textBackground = sanitizeColor(rule.actions.textBackground, '#ffe66d');
    rule.actions.wordBackground = sanitizeColor(rule.actions.wordBackground, rule.type === 'bearish' ? '#ffb3b3' : '#ffe66d');
    rule.actions.textColor = sanitizeColor(rule.actions.textColor, '#ffffff');
    rule.actions.wordColor = sanitizeColor(rule.actions.wordColor, '#101828');
    rule.actions.textScale = clampNumber(rule.actions.textScale, 1, 1.8, 1.08);
    rule.actions.wordScale = clampNumber(rule.actions.wordScale, 1, 1.8, 1.14);
    rule.actions.dimOpacity = clampNumber(rule.actions.dimOpacity, 0.08, 0.95, 0.34);
    rule.titleFilters.wordMin = normalizeCountLimit(rule.titleFilters.wordMin);
    rule.titleFilters.wordMax = normalizeCountLimit(rule.titleFilters.wordMax);
    rule.titleFilters.charMin = normalizeCountLimit(rule.titleFilters.charMin);
    rule.titleFilters.charMax = normalizeCountLimit(rule.titleFilters.charMax);
    rule.terms = String(rule.terms || '');
    rule.logic = String(rule.logic || '');
    return rule;
  }

  function normalizeCountLimit(value) {
    if (value === '' || value === null || value === undefined) return '';
    const number = Math.floor(Number(value));
    if (!Number.isFinite(number)) return '';
    return String(Math.max(0, number));
  }

  function clampNumber(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, number));
  }

  function sanitizeColor(value, fallback) {
    const text = String(value || '').trim();
    if (/^#[0-9a-f]{3,8}$/i.test(text)) return text;
    if (/^rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/i.test(text)) return text;
    return fallback;
  }

  function loadSettings() {
    try {
      if (typeof GM_getValue === 'function') {
        return normalizeSettings(GM_getValue(STORAGE_KEY, DEFAULT_SETTINGS));
      }
    } catch (error) {
      console.warn('[StockTitan Filter] GM_getValue failed, falling back to localStorage.', error);
    }

    try {
      return normalizeSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'));
    } catch (error) {
      console.warn('[StockTitan Filter] localStorage load failed.', error);
      return normalizeSettings(DEFAULT_SETTINGS);
    }
  }

  function saveSettings() {
    const data = normalizeSettings(runtime.settings);
    runtime.settings = data;

    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(STORAGE_KEY, data);
        return;
      }
    } catch (error) {
      console.warn('[StockTitan Filter] GM_setValue failed, falling back to localStorage.', error);
    }

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (error) {
      console.warn('[StockTitan Filter] localStorage save failed.', error);
    }
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function escapeAttribute(value) {
    return escapeHtml(value).replaceAll('`', '&#096;');
  }

  function init() {
    runtime.settings = loadSettings();
    injectPageStyles();
    createPanel();
    renderPanel();
    bindPanelEvents();
    document.addEventListener('click', handleDocumentClick, true);
    document.addEventListener('dblclick', handleDocumentDblClick, true);
    document.addEventListener('keydown', handleDocumentKeyDown, true);
    scheduleApply(60);
    startObserver();
  }

  function injectPageStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .stnf-mark {
        border-radius: 0.28em;
        box-decoration-break: clone;
        -webkit-box-decoration-break: clone;
        padding: 0 0.12em;
        transition: background-color 140ms ease, box-shadow 140ms ease, color 140ms ease;
      }

      .stnf-keyword-mark {
        background: var(--stnf-mark-bg, #ffe66d) !important;
        color: var(--stnf-mark-color, #101828) !important;
        font-weight: 750;
        font-size: var(--stnf-mark-size, inherit);
      }

      .stnf-keyword-mark[data-stnf-keyword-id] {
        cursor: pointer;
      }

      .stnf-rule-word-mark {
        background: var(--stnf-rule-word-bg, rgba(49, 208, 127, 0.78)) !important;
        color: var(--stnf-rule-word-color, inherit) !important;
        font-weight: 750;
        font-size: var(--stnf-rule-word-size, inherit);
      }

      .stnf-current-target {
        outline: 2px solid #ffffff !important;
        outline-offset: 2px;
        box-shadow: 0 0 0 5px rgba(39, 125, 255, 0.55), 0 0 24px rgba(39, 125, 255, 0.75) !important;
        position: relative;
        z-index: 20;
      }

      .stnf-card-highlight {
        border-color: var(--stnf-card-accent, #31d07f) !important;
        box-shadow: inset 4px 0 0 var(--stnf-card-accent, #31d07f), 0 0 0 1px rgba(255,255,255,0.08), 0 12px 34px rgba(0,0,0,0.22) !important;
        background: var(--stnf-card-background, rgba(49, 208, 127, 0.12)) !important;
      }

      .stnf-card-dim {
        opacity: var(--stnf-dim-opacity, 0.34) !important;
        filter: grayscale(0.45) saturate(0.65);
        transition: opacity 120ms ease, filter 120ms ease;
      }

      .stnf-card-hidden {
        display: none !important;
      }

      .stnf-card-hidden.stnf-current-target {
        display: flex !important;
      }

      .stnf-text-highlight {
        background: var(--stnf-text-bg, rgba(255, 230, 109, 0.28)) !important;
        border-radius: 6px;
        box-decoration-break: clone;
        -webkit-box-decoration-break: clone;
      }

      .stnf-text-color,
      .stnf-text-color a {
        color: var(--stnf-text-color, #ffffff) !important;
      }

      .stnf-text-enlarge {
        font-size: var(--stnf-text-size, 1.08em) !important;
        line-height: 1.35 !important;
      }
    `;
    document.head.appendChild(style);
  }

  function createPanel() {
    let host = document.getElementById(APP_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = APP_ID;
      document.documentElement.appendChild(host);
    }
    runtime.host = host;
    runtime.shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
  }

  function bindPanelEvents() {
    runtime.shadow.addEventListener('click', handlePanelClick);
    runtime.shadow.addEventListener('change', handlePanelChange);
    runtime.shadow.addEventListener('input', handlePanelInput);
  }

  function panelStyles() {
    return `
      :host {
        all: initial;
        color-scheme: dark;
        --panel-bg: #101522;
        --panel-bg-soft: #151b2b;
        --panel-bg-raised: #1b2335;
        --panel-border: rgba(255,255,255,0.12);
        --panel-border-strong: rgba(255,255,255,0.22);
        --panel-text: #eef4ff;
        --panel-muted: #9ba9bf;
        --panel-accent: #51a9ff;
        --panel-positive: #31d07f;
        --panel-negative: #ff6b6b;
        --panel-warning: #ffe66d;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }

      *, *::before, *::after {
        box-sizing: border-box;
      }

      button, input, select, textarea {
        font: inherit;
      }

      .stnf-fab {
        position: fixed;
        right: max(14px, env(safe-area-inset-right));
        bottom: max(16px, env(safe-area-inset-bottom));
        z-index: 2147483647;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-height: 44px;
        padding: 10px 14px;
        border: 1px solid rgba(255,255,255,0.18);
        border-radius: 999px;
        background: linear-gradient(135deg, #182033, #101522);
        color: var(--panel-text);
        box-shadow: 0 16px 38px rgba(0,0,0,0.34);
        cursor: pointer;
      }

      .stnf-panel {
        position: fixed;
        z-index: 2147483647;
        right: max(14px, env(safe-area-inset-right));
        bottom: max(14px, env(safe-area-inset-bottom));
        width: min(440px, calc(100vw - 28px));
        max-height: min(82vh, 820px);
        display: grid;
        grid-template-rows: auto auto minmax(0, 1fr);
        overflow: hidden;
        border: 1px solid var(--panel-border);
        border-radius: 14px;
        background: rgba(16, 21, 34, 0.98);
        box-shadow: 0 24px 64px rgba(0,0,0,0.46);
        color: var(--panel-text);
      }

      .stnf-header {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 12px;
        padding: 14px 14px 12px;
        border-bottom: 1px solid var(--panel-border);
      }

      .stnf-title {
        min-width: 0;
      }

      .stnf-title strong {
        display: block;
        font-size: 15px;
        line-height: 1.2;
        letter-spacing: 0;
      }

      .stnf-title span {
        display: block;
        margin-top: 4px;
        color: var(--panel-muted);
        font-size: 12px;
        line-height: 1.35;
      }

      .stnf-header-actions {
        display: flex;
        gap: 6px;
        align-items: start;
      }

      .stnf-tabs {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 6px;
        padding: 10px 12px;
        border-bottom: 1px solid var(--panel-border);
        background: rgba(255,255,255,0.025);
      }

      .stnf-tab {
        min-height: 36px;
        border-radius: 8px;
        border: 1px solid transparent;
        background: transparent;
        color: var(--panel-muted);
        cursor: pointer;
      }

      .stnf-tab[aria-selected="true"] {
        background: var(--panel-bg-raised);
        border-color: var(--panel-border);
        color: var(--panel-text);
      }

      .stnf-body {
        overflow: auto;
        overscroll-behavior: contain;
        padding: 12px;
      }

      .stnf-row {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }

      .stnf-stack {
        display: grid;
        gap: 10px;
      }

      .stnf-section {
        display: grid;
        gap: 10px;
        padding: 12px;
        border: 1px solid var(--panel-border);
        border-radius: 10px;
        background: rgba(255,255,255,0.035);
      }

      .stnf-section-title {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin: 0;
        color: var(--panel-text);
        font-size: 13px;
        font-weight: 750;
      }

      .stnf-help {
        color: var(--panel-muted);
        font-size: 12px;
        line-height: 1.4;
      }

      .stnf-input,
      .stnf-select,
      .stnf-textarea {
        width: 100%;
        min-height: 38px;
        border: 1px solid var(--panel-border);
        border-radius: 8px;
        background: #0b101c;
        color: var(--panel-text);
        padding: 8px 10px;
        outline: none;
      }

      .stnf-textarea {
        min-height: 82px;
        resize: vertical;
        line-height: 1.35;
      }

      .stnf-input:focus,
      .stnf-select:focus,
      .stnf-textarea:focus {
        border-color: rgba(81,169,255,0.85);
        box-shadow: 0 0 0 3px rgba(81,169,255,0.18);
      }

      .stnf-button,
      .stnf-icon-button {
        min-height: 36px;
        border: 1px solid var(--panel-border);
        border-radius: 8px;
        background: var(--panel-bg-raised);
        color: var(--panel-text);
        cursor: pointer;
      }

      .stnf-button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 7px 11px;
        white-space: nowrap;
      }

      .stnf-button.primary {
        background: #1f65b7;
        border-color: rgba(115,178,255,0.56);
      }

      .stnf-button.positive {
        background: rgba(49, 208, 127, 0.18);
        border-color: rgba(49, 208, 127, 0.45);
      }

      .stnf-button.negative {
        background: rgba(255, 107, 107, 0.16);
        border-color: rgba(255, 107, 107, 0.42);
      }

      .stnf-icon-button {
        width: 36px;
        padding: 0;
      }

      .stnf-button:hover,
      .stnf-icon-button:hover,
      .stnf-tab:hover {
        border-color: var(--panel-border-strong);
      }

      .stnf-chip {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-height: 24px;
        padding: 2px 8px;
        border: 1px solid var(--panel-border);
        border-radius: 999px;
        color: var(--panel-muted);
        font-size: 12px;
        white-space: nowrap;
      }

      .stnf-chip.positive {
        color: #b8ffd8;
        border-color: rgba(49,208,127,0.34);
        background: rgba(49,208,127,0.08);
      }

      .stnf-chip.negative {
        color: #ffc5c5;
        border-color: rgba(255,107,107,0.34);
        background: rgba(255,107,107,0.08);
      }

      .stnf-grid-2 {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
      }

      .stnf-grid-3 {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
      }

      .stnf-field {
        display: grid;
        gap: 5px;
        min-width: 0;
      }

      .stnf-label {
        color: var(--panel-muted);
        font-size: 11px;
        line-height: 1.25;
      }

      .stnf-toggle {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        min-height: 32px;
        color: var(--panel-text);
        font-size: 12px;
        line-height: 1.25;
      }

      .stnf-toggle input {
        width: 16px;
        height: 16px;
        accent-color: var(--panel-accent);
        flex: 0 0 auto;
      }

      .stnf-color {
        width: 100%;
        height: 38px;
        border: 1px solid var(--panel-border);
        border-radius: 8px;
        padding: 4px;
        background: #0b101c;
      }

      .stnf-keyword-card,
      .stnf-rule-card {
        display: grid;
        gap: 10px;
        padding: 10px;
        border: 1px solid var(--panel-border);
        border-radius: 10px;
        background: rgba(255,255,255,0.035);
      }

      .stnf-ui-focus {
        border-color: rgba(81,169,255,0.9);
        box-shadow: 0 0 0 3px rgba(81,169,255,0.18);
      }

      .stnf-keyword-head,
      .stnf-rule-head {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto;
        gap: 8px;
        align-items: center;
      }

      .stnf-rule-head {
        grid-template-columns: auto minmax(0, 1fr) auto auto;
      }

      .stnf-name {
        min-width: 0;
        overflow: hidden;
        color: var(--panel-text);
        font-size: 13px;
        font-weight: 720;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .stnf-empty {
        padding: 18px 10px;
        color: var(--panel-muted);
        text-align: center;
        font-size: 13px;
        line-height: 1.45;
      }

      details.stnf-details {
        border-top: 1px solid var(--panel-border);
        padding-top: 8px;
      }

      details.stnf-details summary {
        cursor: pointer;
        color: var(--panel-muted);
        font-size: 12px;
      }

      .stnf-danger-zone {
        border-color: rgba(255,107,107,0.32);
      }

      .stnf-logs-list {
        display: grid;
        gap: 8px;
      }

      .stnf-log-entry {
        padding: 8px 10px;
        border: 1px solid var(--panel-border);
        border-radius: 8px;
        background: rgba(255,255,255,0.025);
        display: grid;
        gap: 3px;
      }

      .stnf-log-meta {
        color: var(--panel-muted);
        font-size: 11px;
        line-height: 1.3;
      }

      .stnf-log-ticker {
        color: var(--panel-accent);
        font-weight: 700;
      }

      .stnf-log-title {
        color: var(--panel-text);
        font-size: 13px;
        line-height: 1.4;
      }

      @media (max-width: 640px) {
        .stnf-panel {
          right: 0;
          bottom: 0;
          width: 100vw;
          max-height: min(86vh, 760px);
          border-right: 0;
          border-bottom: 0;
          border-left: 0;
          border-radius: 16px 16px 0 0;
        }

        .stnf-grid-2,
        .stnf-grid-3 {
          grid-template-columns: 1fr;
        }

        .stnf-header {
          padding-top: 12px;
        }
      }
    `;
  }

  function renderPanel(options) {
    const viewState = options && options.preserveView === false ? null : capturePanelViewState();
    const settings = runtime.settings;
    const summary = runtime.summary;

    if (!settings.panelOpen) {
      runtime.shadow.innerHTML = `
        <style>${panelStyles()}</style>
        <button class="stnf-fab" type="button" data-action="toggle-panel" aria-label="Open StockTitan News Filter">
          <strong>Filter</strong>
          <span class="stnf-chip">${summary.keywordHits} hits</span>
        </button>
      `;
      restorePanelViewState(viewState);
      return;
    }

    runtime.shadow.innerHTML = `
      <style>${panelStyles()}</style>
      <section class="stnf-panel" role="dialog" aria-label="StockTitan News Filter">
        <header class="stnf-header">
          <div class="stnf-title">
            <strong>StockTitan News Filter</strong>
            <span>${summary.cards} cards scanned | ${summary.keywordHits} keyword hits | ${summary.hidden} hidden | ${summary.dimmed} dimmed</span>
          </div>
          <div class="stnf-header-actions">
            <button class="stnf-icon-button" type="button" title="Refresh matches" data-action="refresh">R</button>
            <button class="stnf-icon-button" type="button" title="Minimize" data-action="toggle-panel">-</button>
          </div>
        </header>
        <nav class="stnf-tabs" aria-label="Filter sections">
          ${renderTab('keywords', 'Keywords')}
          ${renderTab('rules', 'Rules')}
          ${renderTab('options', 'Options')}
          ${renderTab('logs', `Logs${settings.logs && settings.logs.length ? ` (${settings.logs.length})` : ''}`)}
        </nav>
        <main class="stnf-body">
          ${settings.activeTab === 'keywords' ? renderKeywordsTab() : ''}
          ${settings.activeTab === 'rules' ? renderRulesTab() : ''}
          ${settings.activeTab === 'options' ? renderOptionsTab() : ''}
          ${settings.activeTab === 'logs' ? renderLogsTab() : ''}
        </main>
      </section>
    `;
    restorePanelViewState(viewState);
  }

  function capturePanelViewState() {
    if (!runtime.shadow) return null;
    const body = runtime.shadow.querySelector('.stnf-body');
    const selectedTab = runtime.shadow.querySelector('.stnf-tab[aria-selected="true"]');
    const details = Array.from(runtime.shadow.querySelectorAll('details[data-detail-id]'))
      .reduce((map, detail) => {
        map[detail.dataset.detailId] = detail.open;
        return map;
      }, {});
    return {
      activeTab: selectedTab ? selectedTab.dataset.tab : (runtime.settings ? runtime.settings.activeTab : ''),
      scrollTop: body ? body.scrollTop : 0,
      details
    };
  }

  function restorePanelViewState(viewState) {
    if (!viewState || !runtime.shadow || !runtime.settings || viewState.activeTab !== runtime.settings.activeTab) return;
    Object.entries(viewState.details || {}).forEach(([detailId, open]) => {
      const detail = runtime.shadow.querySelector(`details[data-detail-id="${cssEscape(detailId)}"]`);
      if (detail) detail.open = open;
    });
    const body = runtime.shadow.querySelector('.stnf-body');
    if (body) body.scrollTop = viewState.scrollTop || 0;
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(value);
    return String(value).replace(/["\\]/g, '\\$&');
  }

  function renderTab(tab, label) {
    const selected = runtime.settings.activeTab === tab;
    return `<button class="stnf-tab" type="button" role="tab" aria-selected="${selected}" data-action="set-tab" data-tab="${tab}">${label}</button>`;
  }

  function renderKeywordsTab() {
    const settings = runtime.settings;
    return `
      <div class="stnf-stack">
        <section class="stnf-section">
          <h2 class="stnf-section-title">Keyword Watchlist</h2>
          <div class="stnf-row">
            <input class="stnf-input" data-keyword-new type="text" placeholder="Add keyword or phrase" autocomplete="off">
            <button class="stnf-button primary" type="button" data-action="add-keyword">Add</button>
          </div>
          <div class="stnf-row">
            <label class="stnf-toggle">
              <input type="checkbox" data-setting="enabled" ${settings.enabled ? 'checked' : ''}>
              Master filter
            </label>
            <label class="stnf-toggle">
              <input type="checkbox" data-setting="autoRefresh" ${settings.autoRefresh ? 'checked' : ''}>
              Auto-refresh live cards
            </label>
          </div>
          <div class="stnf-field">
            <span class="stnf-label">Keyword scope</span>
            <select class="stnf-select" data-setting="keywordScope">
              <option value="cards" ${settings.keywordScope === 'cards' ? 'selected' : ''}>News cards only</option>
              <option value="page" ${settings.keywordScope === 'page' ? 'selected' : ''}>Whole page</option>
            </select>
          </div>
        </section>
        <section class="stnf-section">
          <h2 class="stnf-section-title">Keywords <span class="stnf-chip">${settings.keywords.length}</span></h2>
          ${settings.keywords.length ? settings.keywords.map(renderKeywordCard).join('') : '<div class="stnf-empty">Add keywords to count, color, enlarge, and jump through matches.</div>'}
        </section>
      </div>
    `;
  }

  function renderKeywordCard(keyword) {
    const matches = runtime.keywordMatches.get(keyword.id) || [];
    const count = matches.length;
    return `
      <article class="stnf-keyword-card" data-keyword-card-id="${keyword.id}">
        <div class="stnf-keyword-head">
          <input type="checkbox" title="Enable keyword" data-keyword-id="${keyword.id}" data-keyword-field="enabled" ${keyword.enabled ? 'checked' : ''}>
          <div class="stnf-name" title="${escapeAttribute(keyword.text)}">${escapeHtml(keyword.text)}</div>
          <span class="stnf-chip">${count}</span>
        </div>
        <div class="stnf-row">
          <button class="stnf-button" type="button" data-action="keyword-prev" data-keyword-id="${keyword.id}" ${count ? '' : 'disabled'}>Prev</button>
          <button class="stnf-button" type="button" data-action="keyword-next" data-keyword-id="${keyword.id}" ${count ? '' : 'disabled'}>Next</button>
          <button class="stnf-button" type="button" data-action="remove-keyword" data-keyword-id="${keyword.id}">Delete</button>
        </div>
        <details class="stnf-details" data-detail-id="keyword:${keyword.id}:style">
          <summary>Style and matching</summary>
          <div class="stnf-stack" style="margin-top: 10px;">
            <div class="stnf-field">
              <span class="stnf-label">Keyword text</span>
              <input class="stnf-input" type="text" value="${escapeAttribute(keyword.text)}" data-keyword-id="${keyword.id}" data-keyword-field="text">
            </div>
            <label class="stnf-field">
              <span class="stnf-label">Description shown when a highlighted keyword is clicked</span>
              <textarea class="stnf-textarea" data-keyword-id="${keyword.id}" data-keyword-field="description" placeholder="Add notes, meaning, source, or context for this keyword">${escapeHtml(keyword.description)}</textarea>
            </label>
            <div class="stnf-grid-2">
              <label class="stnf-toggle">
                <input type="checkbox" data-keyword-id="${keyword.id}" data-keyword-field="highlight" ${keyword.highlight ? 'checked' : ''}>
                Color matches
              </label>
              <label class="stnf-toggle">
                <input type="checkbox" data-keyword-id="${keyword.id}" data-keyword-field="enlarge" ${keyword.enlarge ? 'checked' : ''}>
                Enlarge matches
              </label>
              <label class="stnf-toggle">
                <input type="checkbox" data-keyword-id="${keyword.id}" data-keyword-field="caseSensitive" ${keyword.caseSensitive ? 'checked' : ''}>
                Case sensitive
              </label>
              <label class="stnf-toggle">
                <input type="checkbox" data-keyword-id="${keyword.id}" data-keyword-field="wholeWord" ${keyword.wholeWord ? 'checked' : ''}>
                Whole word
              </label>
            </div>
            <div class="stnf-grid-3">
              <label class="stnf-field">
                <span class="stnf-label">Background</span>
                <input class="stnf-color" type="color" value="${colorInputValue(keyword.background, '#ffe66d')}" data-keyword-id="${keyword.id}" data-keyword-field="background">
              </label>
              <label class="stnf-field">
                <span class="stnf-label">Text color</span>
                <input class="stnf-color" type="color" value="${colorInputValue(keyword.color, '#111827')}" data-keyword-id="${keyword.id}" data-keyword-field="color">
              </label>
              <label class="stnf-field">
                <span class="stnf-label">Size ${Number(keyword.scale).toFixed(2)}x</span>
                <input type="range" min="1" max="1.8" step="0.02" value="${keyword.scale}" data-keyword-id="${keyword.id}" data-keyword-field="scale">
              </label>
            </div>
          </div>
        </details>
      </article>
    `;
  }

  function renderRulesTab() {
    const settings = runtime.settings;
    return `
      <div class="stnf-stack">
        <section class="stnf-section">
          <h2 class="stnf-section-title">Rules</h2>
          <div class="stnf-help">Rules evaluate each news card independently. Use terms plus optional boolean logic such as <strong>FDA AND (approval OR PDUFA) AND NOT offering</strong>.</div>
          <div class="stnf-row">
            <button class="stnf-button positive" type="button" data-action="add-rule" data-rule-type="bullish">Add bullish</button>
            <button class="stnf-button negative" type="button" data-action="add-rule" data-rule-type="bearish">Add bearish</button>
          </div>
        </section>
        ${settings.rules.length ? settings.rules.map(renderRuleCard).join('') : '<section class="stnf-section"><div class="stnf-empty">Create bullish rules to emphasize useful cards and bearish rules to dim or hide distractions.</div></section>'}
      </div>
    `;
  }

  function renderRuleCard(rule) {
    const matchData = runtime.ruleMatches.get(rule.id) || { cards: [], error: '' };
    const count = matchData.cards.length;
    const typeClass = rule.type === 'bearish' ? 'negative' : 'positive';
    return `
      <article class="stnf-rule-card">
        <div class="stnf-rule-head">
          <input type="checkbox" title="Enable rule" data-rule-id="${rule.id}" data-rule-field="enabled" ${rule.enabled ? 'checked' : ''}>
          <div class="stnf-name" title="${escapeAttribute(rule.name)}">${escapeHtml(rule.name)}</div>
          <span class="stnf-chip ${typeClass}">${rule.type}</span>
          <span class="stnf-chip">${count}</span>
        </div>
        ${matchData.error ? `<div class="stnf-help" style="color: #ffd1d1;">Logic issue: ${escapeHtml(matchData.error)}</div>` : ''}
        <div class="stnf-row">
          <label class="stnf-toggle">
            <input type="checkbox" data-rule-id="${rule.id}" data-rule-field="priority" ${rule.priority ? 'checked' : ''}>
            Priority
          </label>
          <button class="stnf-button" type="button" data-action="rule-prev" data-rule-id="${rule.id}" ${count ? '' : 'disabled'}>Prev card</button>
          <button class="stnf-button" type="button" data-action="rule-next" data-rule-id="${rule.id}" ${count ? '' : 'disabled'}>Next card</button>
          <button class="stnf-button" type="button" data-action="duplicate-rule" data-rule-id="${rule.id}">Duplicate</button>
          <button class="stnf-button" type="button" data-action="remove-rule" data-rule-id="${rule.id}">Delete</button>
        </div>
        <details class="stnf-details" data-detail-id="rule:${rule.id}:definition" open>
          <summary>Rule definition</summary>
          <div class="stnf-stack" style="margin-top: 10px;">
            <div class="stnf-grid-2">
              <label class="stnf-field">
                <span class="stnf-label">Name</span>
                <input class="stnf-input" type="text" value="${escapeAttribute(rule.name)}" data-rule-id="${rule.id}" data-rule-field="name">
              </label>
              <label class="stnf-field">
                <span class="stnf-label">Class</span>
                <select class="stnf-select" data-rule-id="${rule.id}" data-rule-field="type">
                  <option value="bullish" ${rule.type === 'bullish' ? 'selected' : ''}>Bullish: emphasize</option>
                  <option value="bearish" ${rule.type === 'bearish' ? 'selected' : ''}>Bearish: avoid</option>
                </select>
              </label>
            </div>
            <label class="stnf-field">
              <span class="stnf-label">Keywords / phrases, separated by commas or lines</span>
              <textarea class="stnf-textarea" data-rule-id="${rule.id}" data-rule-field="terms">${escapeHtml(rule.terms)}</textarea>
            </label>
            <label class="stnf-field">
              <span class="stnf-label">Boolean logic, optional</span>
              <input class="stnf-input" type="text" placeholder="FDA AND (approval OR PDUFA) AND NOT offering" value="${escapeAttribute(rule.logic)}" data-rule-id="${rule.id}" data-rule-field="logic">
            </label>
            <div class="stnf-grid-2">
              <label class="stnf-toggle">
                <input type="checkbox" data-rule-id="${rule.id}" data-rule-field="caseSensitive" ${rule.caseSensitive ? 'checked' : ''}>
                Case sensitive
              </label>
              <label class="stnf-toggle">
                <input type="checkbox" data-rule-id="${rule.id}" data-rule-field="wholeWord" ${rule.wholeWord ? 'checked' : ''}>
                Whole word
              </label>
            </div>
            <div class="stnf-field">
              <span class="stnf-label">Criteria behavior</span>
              <select class="stnf-select" data-rule-id="${rule.id}" data-rule-field="criteriaMode">
                <option value="all" ${rule.criteriaMode === 'all' ? 'selected' : ''}>All enabled criteria must match</option>
                <option value="any" ${rule.criteriaMode === 'any' ? 'selected' : ''}>Any enabled criterion can match</option>
              </select>
            </div>
            <div class="stnf-field">
              <span class="stnf-label">Title word and character filters</span>
              <label class="stnf-toggle">
                <input type="checkbox" data-rule-id="${rule.id}" data-rule-field="titleFilters.enabled" ${rule.titleFilters.enabled ? 'checked' : ''}>
                Match when the title is outside enabled limits
              </label>
              <div class="stnf-grid-2">
                <label class="stnf-toggle">
                  <input type="checkbox" data-rule-id="${rule.id}" data-rule-field="titleFilters.wordEnabled" ${rule.titleFilters.wordEnabled ? 'checked' : ''}>
                  Use title word count
                </label>
                <label class="stnf-toggle">
                  <input type="checkbox" data-rule-id="${rule.id}" data-rule-field="titleFilters.charEnabled" ${rule.titleFilters.charEnabled ? 'checked' : ''}>
                  Use title character count
                </label>
              </div>
              <div class="stnf-grid-2">
                ${renderCountInput(rule, 'wordMin', 'Min words')}
                ${renderCountInput(rule, 'wordMax', 'Max words')}
                ${renderCountInput(rule, 'charMin', 'Min characters')}
                ${renderCountInput(rule, 'charMax', 'Max characters')}
              </div>
              <div class="stnf-help">Counts come from the news card title only. Blank min or max fields mean no limit on that side.</div>
            </div>
            <div class="stnf-field">
              <span class="stnf-label">Areas to inspect and style</span>
              <div class="stnf-grid-2">
                ${renderRuleTarget(rule, 'title', 'Title')}
                ${renderRuleTarget(rule, 'tickers', 'Ticker / symbol')}
                ${renderRuleTarget(rule, 'tags', 'Tags')}
                ${renderRuleTarget(rule, 'card', 'Full card')}
              </div>
            </div>
          </div>
        </details>
        <details class="stnf-details" data-detail-id="rule:${rule.id}:actions">
          <summary>Actions and style</summary>
          <div class="stnf-stack" style="margin-top: 10px;">
            <label class="stnf-toggle">
              <input type="checkbox" data-rule-id="${rule.id}" data-rule-field="readAloud" ${rule.readAloud ? 'checked' : ''}>
              Read aloud matched card titles
            </label>
            <div class="stnf-grid-2">
              ${renderRuleAction(rule, 'highlightCard', 'Highlight card')}
              ${renderRuleAction(rule, 'dimCard', 'Dim card')}
              ${renderRuleAction(rule, 'hideCard', 'Hide card')}
              ${renderRuleAction(rule, 'highlightText', 'Highlight card text')}
              ${renderRuleAction(rule, 'colorText', 'Color card text')}
              ${renderRuleAction(rule, 'enlargeText', 'Enlarge card text')}
              ${renderRuleAction(rule, 'highlightWords', 'Highlight matched words')}
              ${renderRuleAction(rule, 'enlargeWords', 'Enlarge matched words')}
            </div>
            <div class="stnf-grid-3">
              ${renderRuleColor(rule, 'cardAccent', 'Card accent')}
              ${renderRuleColor(rule, 'textBackground', 'Text highlight')}
              ${renderRuleColor(rule, 'wordBackground', 'Word highlight')}
              ${renderRuleColor(rule, 'wordColor', 'Word text')}
            </div>
            <div class="stnf-grid-3">
              ${renderRuleColor(rule, 'textColor', 'Card text color')}
              <label class="stnf-field">
                <span class="stnf-label">Text size ${Number(rule.actions.textScale).toFixed(2)}x</span>
                <input type="range" min="1" max="1.8" step="0.02" value="${rule.actions.textScale}" data-rule-id="${rule.id}" data-rule-field="actions.textScale">
              </label>
              <label class="stnf-field">
                <span class="stnf-label">Dim ${Math.round(rule.actions.dimOpacity * 100)}%</span>
                <input type="range" min="0.08" max="0.95" step="0.01" value="${rule.actions.dimOpacity}" data-rule-id="${rule.id}" data-rule-field="actions.dimOpacity">
              </label>
            </div>
          </div>
        </details>
      </article>
    `;
  }

  function renderRuleTarget(rule, target, label) {
    return `
      <label class="stnf-toggle">
        <input type="checkbox" data-rule-id="${rule.id}" data-rule-field="targets.${target}" ${rule.targets[target] ? 'checked' : ''}>
        ${label}
      </label>
    `;
  }

  function renderCountInput(rule, field, label) {
    return `
      <label class="stnf-field">
        <span class="stnf-label">${label}</span>
        <input class="stnf-input" type="number" inputmode="numeric" min="0" step="1" value="${escapeAttribute(rule.titleFilters[field])}" data-rule-id="${rule.id}" data-rule-field="titleFilters.${field}">
      </label>
    `;
  }

  function renderRuleAction(rule, action, label) {
    return `
      <label class="stnf-toggle">
        <input type="checkbox" data-rule-id="${rule.id}" data-rule-field="actions.${action}" ${rule.actions[action] ? 'checked' : ''}>
        ${label}
      </label>
    `;
  }

  function renderRuleColor(rule, field, label) {
    return `
      <label class="stnf-field">
        <span class="stnf-label">${label}</span>
        <input class="stnf-color" type="color" value="${colorInputValue(rule.actions[field], '#ffffff')}" data-rule-id="${rule.id}" data-rule-field="actions.${field}">
      </label>
    `;
  }

  function renderLogsTab() {
    const logs = runtime.settings.logs || [];
    const rows = logs.length
      ? logs.slice().reverse().map((entry) => `
        <div class="stnf-log-entry">
          <div class="stnf-log-meta">${escapeHtml(entry.timestamp)}${entry.tickers ? ` &mdash; <span class="stnf-log-ticker">${escapeHtml(entry.tickers)}</span>` : ''}</div>
          <div class="stnf-log-title">${escapeHtml(entry.title)}</div>
        </div>
      `).join('')
      : '<div class="stnf-empty">Double-click any news card on the page to save it here.</div>';

    return `
      <div class="stnf-stack">
        <section class="stnf-section">
          <h2 class="stnf-section-title">
            Saved News Logs
            <span class="stnf-chip">${logs.length}</span>
          </h2>
          <div class="stnf-help">Double-click a news card to save its title and ticker here. Entries are stored with the extension settings.</div>
          <div class="stnf-row">
            <button class="stnf-button" type="button" data-action="export-logs">Export (.txt)</button>
            <button class="stnf-button negative" type="button" data-action="clear-logs">Clear all</button>
          </div>
        </section>
        <section class="stnf-section stnf-logs-list">
          ${rows}
        </section>
      </div>
    `;
  }

  function renderOptionsTab() {
    const settings = runtime.settings;
    return `
      <div class="stnf-stack">
        <section class="stnf-section">
          <h2 class="stnf-section-title">Display</h2>
          <label class="stnf-toggle">
            <input type="checkbox" data-setting="enabled" ${settings.enabled ? 'checked' : ''}>
            Enable filtering and highlighting
          </label>
          <label class="stnf-toggle">
            <input type="checkbox" data-setting="autoRefresh" ${settings.autoRefresh ? 'checked' : ''}>
            Re-scan when live news updates
          </label>
          <button class="stnf-button" type="button" data-action="clear-page-styles">Clear highlights until next refresh</button>
        </section>
        <section class="stnf-section">
          <h2 class="stnf-section-title">Import / Export</h2>
          <textarea class="stnf-textarea" data-settings-json placeholder="Settings JSON"></textarea>
          <div class="stnf-row">
            <button class="stnf-button" type="button" data-action="export-settings">Export</button>
            <button class="stnf-button" type="button" data-action="import-settings">Import</button>
          </div>
        </section>
        <section class="stnf-section stnf-danger-zone">
          <h2 class="stnf-section-title">Reset</h2>
          <div class="stnf-help">This removes saved keywords, rules, and style options for this userscript.</div>
          <button class="stnf-button negative" type="button" data-action="reset-settings">Reset settings</button>
        </section>
      </div>
    `;
  }

  function colorInputValue(value, fallback) {
    const color = sanitizeColor(value, fallback);
    if (/^#[0-9a-f]{6}$/i.test(color)) return color;
    if (/^#[0-9a-f]{3}$/i.test(color)) {
      return `#${color[1]}${color[1]}${color[2]}${color[2]}${color[3]}${color[3]}`;
    }
    return fallback;
  }

  function handlePanelClick(event) {
    const button = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
    if (!button) return;

    const action = button.dataset.action;
    const settings = runtime.settings;

    if (action === 'toggle-panel') {
      settings.panelOpen = !settings.panelOpen;
      saveSettings();
      renderPanel();
      return;
    }

    if (action === 'set-tab') {
      settings.activeTab = button.dataset.tab || 'keywords';
      saveSettings();
      renderPanel();
      return;
    }

    if (action === 'refresh') {
      scheduleApply(0);
      return;
    }

    if (action === 'add-keyword') {
      const input = runtime.shadow.querySelector('[data-keyword-new]');
      const values = parseTermList(input ? input.value : '');
      values.forEach((text) => {
        settings.keywords.push(normalizeKeyword(Object.assign(clone(DEFAULT_KEYWORD), {
          id: createId('kw'),
          text
        })));
      });
      if (input) input.value = '';
      saveAndApply();
      return;
    }

    if (action === 'remove-keyword') {
      settings.keywords = settings.keywords.filter((item) => item.id !== button.dataset.keywordId);
      saveAndApply();
      return;
    }

    if (action === 'keyword-next' || action === 'keyword-prev') {
      jumpKeyword(button.dataset.keywordId, action === 'keyword-next' ? 1 : -1);
      return;
    }

    if (action === 'add-rule') {
      const type = button.dataset.ruleType === 'bearish' ? 'bearish' : 'bullish';
      settings.rules.push(makeDefaultRule(type));
      settings.activeTab = 'rules';
      saveAndApply();
      return;
    }

    if (action === 'remove-rule') {
      settings.rules = settings.rules.filter((item) => item.id !== button.dataset.ruleId);
      saveAndApply();
      return;
    }

    if (action === 'duplicate-rule') {
      const source = settings.rules.find((item) => item.id === button.dataset.ruleId);
      if (source) {
        const copy = normalizeRule(Object.assign(clone(source), {
          id: createId('rule'),
          name: `${source.name} copy`
        }));
        settings.rules.push(copy);
        saveAndApply();
      }
      return;
    }

    if (action === 'rule-next' || action === 'rule-prev') {
      jumpRule(button.dataset.ruleId, action === 'rule-next' ? 1 : -1);
      return;
    }

    if (action === 'export-settings') {
      const box = runtime.shadow.querySelector('[data-settings-json]');
      if (box) {
        box.value = JSON.stringify(runtime.settings, null, 2);
        box.focus();
        box.select();
      }
      return;
    }

    if (action === 'import-settings') {
      const box = runtime.shadow.querySelector('[data-settings-json]');
      if (!box || !box.value.trim()) return;
      try {
        runtime.settings = normalizeSettings(JSON.parse(box.value));
        saveAndApply();
      } catch (error) {
        window.alert(`Settings import failed: ${error.message}`);
      }
      return;
    }

    if (action === 'clear-page-styles') {
      resetPageDecorations();
      return;
    }

    if (action === 'clear-logs') {
      if (window.confirm('Clear all saved logs?')) {
        runtime.settings.logs = [];
        saveSettings();
        renderPanel();
      }
      return;
    }

    if (action === 'export-logs') {
      exportLogs();
      return;
    }

    if (action === 'reset-settings') {
      if (window.confirm('Reset all StockTitan News Filter settings?')) {
        runtime.settings = normalizeSettings(DEFAULT_SETTINGS);
        saveAndApply();
      }
    }
  }

  function handleDocumentClick(event) {
    const mark = event.target && event.target.closest ? event.target.closest('[data-stnf-keyword-id]') : null;
    if (!mark || mark.closest(`#${APP_ID}`)) return;
    event.preventDefault();
    event.stopPropagation();
    openKeywordDescription(mark.dataset.stnfKeywordId);
  }

  function handleDocumentDblClick(event) {
    if (!event.target || !event.target.closest) return;
    if (event.target.closest(`#${APP_ID}`)) return;
    const card = event.target.closest(CARD_SELECTOR);
    if (!card) return;
    const data = extractCardData(card);
    const title = data.title;
    if (!title) return;
    const entry = {
      id: createId('log'),
      timestamp: new Date().toLocaleString(),
      title,
      tickers: data.tickers || ''
    };
    if (!Array.isArray(runtime.settings.logs)) runtime.settings.logs = [];
    runtime.settings.logs.push(entry);
    saveSettings();
    renderPanel();
    showLogSavedFeedback(card);
  }

  function showLogSavedFeedback(card) {
    if (!card || !card.isConnected) return;
    const prev = card.querySelector('[data-stnf-log-badge]');
    if (prev) prev.remove();
    const badge = document.createElement('div');
    badge.dataset.stnfLogBadge = '1';
    badge.textContent = 'Saved to Logs';
    badge.style.cssText = [
      'position:absolute', 'top:6px', 'right:8px', 'z-index:9999',
      'background:#1f65b7', 'color:#fff', 'font-size:11px',
      'padding:2px 8px', 'border-radius:999px', 'pointer-events:none',
      'font-family:system-ui,sans-serif'
    ].join(';');
    const prevPos = card.style.position;
    card.style.position = 'relative';
    card.appendChild(badge);
    window.setTimeout(() => {
      badge.remove();
      if (!prevPos) card.style.removeProperty('position');
    }, 1800);
  }

  function handleDocumentKeyDown(event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const mark = event.target && event.target.closest ? event.target.closest('[data-stnf-keyword-id]') : null;
    if (!mark || mark.closest(`#${APP_ID}`)) return;
    event.preventDefault();
    openKeywordDescription(mark.dataset.stnfKeywordId);
  }

  function openKeywordDescription(keywordId) {
    const keyword = runtime.settings.keywords.find((item) => item.id === keywordId);
    if (!keyword) return;

    runtime.settings.panelOpen = true;
    runtime.settings.activeTab = 'keywords';
    saveSettings();
    renderPanel({ preserveView: false });

    const card = runtime.shadow.querySelector(`[data-keyword-card-id="${cssEscape(keywordId)}"]`);
    if (!card) return;

    const details = card.querySelector('details[data-detail-id]');
    if (details) details.open = true;

    const body = runtime.shadow.querySelector('.stnf-body');
    if (body) {
      body.scrollTo({
        top: Math.max(0, card.offsetTop - body.offsetTop - 16),
        behavior: 'smooth'
      });
    }

    card.classList.add('stnf-ui-focus');
    const description = card.querySelector('[data-keyword-field="description"]');
    if (description) {
      window.setTimeout(() => description.focus(), 180);
    }
    window.setTimeout(() => card.classList.remove('stnf-ui-focus'), 1600);
  }

  function handlePanelChange(event) {
    const target = event.target;
    if (!isElement(target)) return;

    if (updateFromPanelInput(target)) {
      saveAndApply();
    }
  }

  function handlePanelInput(event) {
    const target = event.target;
    if (!isElement(target)) return;
    if (target.type !== 'color' && target.type !== 'range') return;

    if (updateFromPanelInput(target)) {
      saveSettings();
      scheduleApply(120);
    }
  }

  function updateFromPanelInput(target) {
    if (target.dataset.setting) {
      setByPath(runtime.settings, target.dataset.setting, readInputValue(target));
      return true;
    }

    if (target.dataset.keywordId && target.dataset.keywordField) {
      const keyword = runtime.settings.keywords.find((item) => item.id === target.dataset.keywordId);
      if (!keyword) return false;
      setByPath(keyword, target.dataset.keywordField, readInputValue(target));
      Object.assign(keyword, normalizeKeyword(keyword));
      return true;
    }

    if (target.dataset.ruleId && target.dataset.ruleField) {
      const rule = runtime.settings.rules.find((item) => item.id === target.dataset.ruleId);
      if (!rule) return false;
      setByPath(rule, target.dataset.ruleField, readInputValue(target));
      Object.assign(rule, normalizeRule(rule));
      return true;
    }

    return false;
  }

  function readInputValue(input) {
    if (input.type === 'checkbox') return input.checked;
    if (input.type === 'range') return Number(input.value);
    return input.value;
  }

  function setByPath(object, path, value) {
    const parts = String(path).split('.');
    let target = object;
    while (parts.length > 1) {
      const key = parts.shift();
      if (!target[key] || typeof target[key] !== 'object') target[key] = {};
      target = target[key];
    }
    target[parts[0]] = value;
  }

  function makeDefaultRule(type) {
    const rule = normalizeRule({
      id: createId('rule'),
      type,
      name: type === 'bearish' ? 'Bearish distraction' : 'Bullish catalyst'
    });
    if (type === 'bearish') {
      rule.actions.highlightCard = false;
      rule.actions.dimCard = true;
      rule.actions.hideCard = false;
      rule.actions.cardAccent = '#ff6b6b';
      rule.actions.cardBackground = 'rgba(255, 107, 107, 0.12)';
      rule.actions.wordBackground = '#ffb3b3';
    }
    return rule;
  }

  function saveAndApply() {
    saveSettings();
    renderPanel();
    scheduleApply(80);
  }

  function startObserver() {
    if (runtime.observer || !document.body) return;
    runtime.observer = new MutationObserver((mutations) => {
      if (runtime.applying || !runtime.settings.autoRefresh) return;
      const meaningful = mutations.some((mutation) => {
        if (mutation.target && mutation.target.closest && mutation.target.closest(`#${APP_ID}`)) return false;
        return Array.from(mutation.addedNodes).some((node) => {
          if (!isElement(node)) return false;
          if (node.id === APP_ID || node.closest(`#${APP_ID}`)) return false;
          if (node.matches('[data-stnf-mark], .stnf-mark') || node.querySelector('[data-stnf-mark], .stnf-mark')) return false;
          return node.matches(CARD_SELECTOR) || node.querySelector(CARD_SELECTOR);
        });
      });
      if (meaningful) scheduleApply(260);
    });
    runtime.observer.observe(document.body, { childList: true, subtree: true });
  }

  function pauseObserver() {
    if (runtime.observer) runtime.observer.disconnect();
  }

  function resumeObserver() {
    if (runtime.observer && document.body) {
      runtime.observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  function scheduleApply(delay) {
    window.clearTimeout(runtime.applyTimer);
    runtime.applyTimer = window.setTimeout(applyFilters, delay);
  }

  function applyFilters() {
    const settings = runtime.settings;
    runtime.applying = true;
    pauseObserver();

    try {
      resetPageDecorations();
      runtime.keywordMatches = new Map(settings.keywords.map((keyword) => [keyword.id, []]));
      runtime.ruleMatches = new Map(settings.rules.map((rule) => [rule.id, { cards: [], error: '' }]));

      const cards = getCards();
      const summary = {
        cards: cards.length,
        hidden: 0,
        dimmed: 0,
        bullish: 0,
        bearish: 0,
        keywordHits: 0
      };

      if (!settings.enabled) {
        applyPriorityOrdering(cards);
        runtime.summary = summary;
        renderPanelUnlessEditing();
        return;
      }

      const markSpecs = [];
      const keywordRoots = settings.keywordScope === 'page' ? [getPageContentRoot()] : cards;

      settings.keywords.forEach((keyword) => {
        if (!keyword.enabled || !keyword.text.trim()) return;
        const regex = buildRegex(keyword.text, keyword);
        if (!regex) return;
        markSpecs.push({
          kind: 'keyword',
          id: keyword.id,
          label: keyword.text,
          regex,
          roots: keywordRoots,
          style: {
            highlight: keyword.highlight,
            background: keyword.background,
            color: keyword.color,
            enlarge: keyword.enlarge,
            scale: keyword.scale
          }
        });
      });

      settings.rules.forEach((rule) => {
        if (!rule.enabled) return;
        const matchBucket = runtime.ruleMatches.get(rule.id) || { cards: [], error: '' };
        const ruleTerms = parseTermList(rule.terms);
        const expressionTerms = rule.logic.trim() ? tokenizeExpression(rule.logic).filter((token) => token.type === 'term').map((token) => token.value) : [];
        const highlightTerms = uniqueTerms(ruleTerms.length ? ruleTerms : expressionTerms);

        cards.forEach((card) => {
          const data = extractCardData(card);
          const result = evaluateRule(rule, data);
          if (result.error) matchBucket.error = result.error;
          if (!result.matched) return;

          matchBucket.cards.push(card);
          if (rule.type === 'bearish') summary.bearish += 1;
          else summary.bullish += 1;

          applyRuleCardActions(card, rule);
          applyRuleTextActions(card, rule);
          if (rule.priority) {
            card.dataset.stnfPriorityMatch = '1';
            card.classList.add('stnf-card-priority');
          }

          if (rule.actions.highlightWords || rule.actions.enlargeWords) {
            const termsForThisCard = uniqueTerms(highlightTerms.filter((term) => containsTerm(data.selectedText, term, rule)));
            termsForThisCard.forEach((term) => {
              const regex = buildRegex(term, rule);
              if (!regex) return;
              markSpecs.push({
                kind: 'rule',
                id: rule.id,
                label: term,
                regex,
                roots: getRuleTargetElements(card, rule),
                style: {
                  type: rule.type,
                  highlight: rule.actions.highlightWords,
                  background: rule.actions.wordBackground,
                  color: rule.actions.wordColor,
                  enlarge: rule.actions.enlargeWords,
                  scale: rule.actions.wordScale
                }
              });
            });
          }
        });

        runtime.ruleMatches.set(rule.id, matchBucket);
      });

      speakNewRuleMatches();
      applyPriorityOrdering(cards);
      applyTextMarks(markSpecs);

      summary.keywordHits = Array.from(runtime.keywordMatches.values()).reduce((total, matches) => total + matches.length, 0);
      summary.hidden = cards.filter((card) => card.classList.contains('stnf-card-hidden')).length;
      summary.dimmed = cards.filter((card) => card.classList.contains('stnf-card-dim')).length;
      runtime.summary = summary;
      renderPanelUnlessEditing();
    } finally {
      resumeObserver();
      window.setTimeout(() => {
        runtime.applying = false;
      }, 0);
    }
  }

  function speakNewRuleMatches() {
    if (!window.speechSynthesis) return;
    const toSpeak = [];
    runtime.settings.rules.forEach((rule) => {
      if (!rule.enabled || !rule.readAloud) return;
      const matchData = runtime.ruleMatches.get(rule.id);
      if (!matchData) return;
      matchData.cards.forEach((card) => {
        const cardId = card.dataset.stnfSeenOrder || card.getAttribute('data-news-id') || '';
        const key = `${rule.id}::${cardId}`;
        if (runtime.spokenCardIds.has(key)) return;
        runtime.spokenCardIds.add(key);
        const data = extractCardData(card);
        if (data.title) toSpeak.push(data.title);
      });
    });
    if (!toSpeak.length) return;
    toSpeak.forEach((title) => {
      const utterance = new SpeechSynthesisUtterance(title);
      utterance.rate = 0.95;
      window.speechSynthesis.speak(utterance);
    });
  }

  function exportLogs() {
    const logs = runtime.settings.logs || [];
    if (!logs.length) {
      window.alert('No logs to export.');
      return;
    }
    const lines = ['StockTitan News Filter — Saved Logs', `Exported: ${new Date().toLocaleString()}`, ''];
    logs.forEach((entry, index) => {
      lines.push(`[${index + 1}] ${entry.timestamp}`);
      if (entry.tickers) lines.push(`    Ticker(s): ${entry.tickers}`);
      lines.push(`    Title:     ${entry.title}`);
      lines.push('');
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `stocktitan-logs-${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }

  function renderPanelUnlessEditing() {
    const active = runtime.shadow.activeElement;
    const editing = active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName);
    if (!editing) renderPanel();
  }

  function getCards() {
    return Array.from(new Set(Array.from(document.querySelectorAll(CARD_SELECTOR))))
      .filter((card) => isElement(card) && !card.closest(`#${APP_ID}`));
  }

  function applyPriorityOrdering(cards) {
    const groups = new Map();

    cards.forEach((card, index) => {
      if (!isElement(card.parentNode)) return;
      ensureCardSeenOrder(card, index);
      const groupKey = `${getParentGroupId(card.parentNode)}::${getCardMinuteKey(card)}`;
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push(card);
    });

    groups.forEach((group) => {
      if (group.length < 2) return;
      const sorted = group.slice().sort(comparePriorityCards);
      if (isSameCardOrder(group, sorted)) return;

      const parent = group[0].parentNode;
      if (!isElement(parent)) return;
      const marker = document.createComment('stnf-priority-order');
      parent.insertBefore(marker, group[0]);
      sorted.forEach((card) => {
        if (card.parentNode === parent) parent.insertBefore(card, marker);
      });
      parent.removeChild(marker);
    });
  }

  function comparePriorityCards(a, b) {
    const priorityA = a.dataset.stnfPriorityMatch === '1' ? 0 : 1;
    const priorityB = b.dataset.stnfPriorityMatch === '1' ? 0 : 1;
    if (priorityA !== priorityB) return priorityA - priorityB;
    return getCardNaturalOrder(a) - getCardNaturalOrder(b);
  }

  function ensureCardSeenOrder(card, fallbackIndex) {
    if (!card.dataset.stnfSeenOrder) {
      card.dataset.stnfSeenOrder = String(runtime.cardSeenCounter + fallbackIndex);
    }
    runtime.cardSeenCounter = Math.max(runtime.cardSeenCounter, Number(card.dataset.stnfSeenOrder) + 1);
  }

  function getCardNaturalOrder(card) {
    const newsId = Number(card.getAttribute('data-news-id'));
    if (Number.isFinite(newsId)) return newsId;
    const seenOrder = Number(card.dataset.stnfSeenOrder);
    return Number.isFinite(seenOrder) ? seenOrder : 0;
  }

  function getParentGroupId(parent) {
    if (!isElement(parent)) return 'parent-root';
    if (!parent.dataset.stnfPriorityParentId) {
      parent.dataset.stnfPriorityParentId = createId('parent');
    }
    return parent.dataset.stnfPriorityParentId;
  }

  function getCardMinuteKey(card) {
    const time = card.querySelector('time[datetime]');
    const datetime = time ? time.getAttribute('datetime') : '';
    if (datetime) {
      const date = new Date(datetime);
      if (!Number.isNaN(date.getTime())) return date.toISOString().slice(0, 16);
      return datetime.slice(0, 16);
    }
    return time ? textOf(time) : 'unknown-minute';
  }

  function isSameCardOrder(left, right) {
    return left.length === right.length && left.every((card, index) => card === right[index]);
  }

  function isElement(value) {
    return Boolean(value && value.nodeType === 1);
  }

  function getPageContentRoot() {
    return document.querySelector('main') ||
      document.querySelector('.main-content') ||
      document.querySelector('.container') ||
      document.body;
  }

  function extractCardData(card) {
    const titleElement = firstExisting(card, TITLE_SELECTOR);
    const tickerElement = firstExisting(card, TICKER_SELECTOR);
    const tagElement = firstExisting(card, TAG_SELECTOR);
    const imageSymbol = Array.from(card.querySelectorAll('img[data-symbol]'))
      .map((item) => item.getAttribute('data-symbol'))
      .filter(Boolean)
      .join(' ');

    return {
      card,
      title: textOf(titleElement),
      tickers: `${textOf(tickerElement)} ${imageSymbol}`.trim(),
      tags: textOf(tagElement),
      full: textOf(card),
      selectedText: ''
    };
  }

  function firstExisting(root, selector) {
    return root.querySelector(selector);
  }

  function textOf(element) {
    return element ? element.textContent.replace(/\s+/g, ' ').trim() : '';
  }

  function evaluateRule(rule, data) {
    const selectedText = getSelectedRuleText(rule, data);
    data.selectedText = selectedText;

    const textResult = evaluateRuleTextCriteria(rule, selectedText);
    const titleResult = evaluateTitleCountCriteria(rule, data.title);
    const errors = [textResult.error, titleResult.error].filter(Boolean);

    if (errors.length) return { matched: false, error: errors.join('; ') };

    const criteria = [textResult, titleResult].filter((result) => result.active);
    if (!criteria.length) return { matched: false, error: '' };

    const matched = rule.criteriaMode === 'any'
      ? criteria.some((result) => result.matched)
      : criteria.every((result) => result.matched);

    return { matched, error: '' };
  }

  function evaluateRuleTextCriteria(rule, selectedText) {
    const terms = parseTermList(rule.terms);
    const hasLogic = Boolean(rule.logic.trim());
    const active = hasLogic || terms.length > 0;

    if (!active) return { active: false, matched: false, error: '' };

    if (hasLogic) {
      try {
        const ast = parseExpression(rule.logic);
        return {
          active: true,
          matched: evaluateExpressionAst(ast, (term) => containsTerm(selectedText, term, rule)),
          error: ''
        };
      } catch (error) {
        return { active: true, matched: false, error: error.message || 'Invalid expression' };
      }
    }

    return {
      active: true,
      matched: terms.some((term) => containsTerm(selectedText, term, rule)),
      error: ''
    };
  }

  function evaluateTitleCountCriteria(rule, title) {
    const filters = rule.titleFilters || DEFAULT_RULE.titleFilters;
    if (!filters.enabled) return { active: false, matched: false, error: '' };

    const checks = [];
    const titleText = String(title || '').trim();
    const counts = {
      words: countTitleWords(titleText),
      chars: titleText.length
    };

    if (filters.wordEnabled && hasAnyLimit(filters.wordMin, filters.wordMax)) {
      const range = getCountRange(filters.wordMin, filters.wordMax);
      if (range.error) return { active: true, matched: false, error: `Word count ${range.error}` };
      checks.push(isOutsideRange(counts.words, range));
    }

    if (filters.charEnabled && hasAnyLimit(filters.charMin, filters.charMax)) {
      const range = getCountRange(filters.charMin, filters.charMax);
      if (range.error) return { active: true, matched: false, error: `Character count ${range.error}` };
      checks.push(isOutsideRange(counts.chars, range));
    }

    if (!checks.length) return { active: false, matched: false, error: '' };

    return {
      active: true,
      matched: checks.some(Boolean),
      error: ''
    };
  }

  function countTitleWords(title) {
    const matches = String(title || '').trim().match(/\S+/g);
    return matches ? matches.length : 0;
  }

  function hasAnyLimit(min, max) {
    return min !== '' || max !== '';
  }

  function getCountRange(minValue, maxValue) {
    const min = minValue === '' ? null : Number(minValue);
    const max = maxValue === '' ? null : Number(maxValue);
    if (min !== null && max !== null && min > max) {
      return { min, max, error: 'minimum is greater than maximum' };
    }
    return { min, max, error: '' };
  }

  function isOutsideRange(value, range) {
    if (range.min !== null && value < range.min) return true;
    if (range.max !== null && value > range.max) return true;
    return false;
  }

  function getSelectedRuleText(rule, data) {
    const pieces = [];
    if (rule.targets.card) pieces.push(data.full);
    if (rule.targets.title) pieces.push(data.title);
    if (rule.targets.tickers) pieces.push(data.tickers);
    if (rule.targets.tags) pieces.push(data.tags);
    if (!pieces.length) pieces.push(data.full);
    return pieces.join(' ');
  }

  function parseTermList(text) {
    return uniqueTerms(String(text || '')
      .split(/[\n,]+/)
      .map((term) => term.trim())
      .filter(Boolean));
  }

  function uniqueTerms(terms) {
    const seen = new Set();
    const output = [];
    terms.forEach((term) => {
      const key = term.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      output.push(term);
    });
    return output;
  }

  function containsTerm(text, term, options) {
    const regex = buildRegex(term, options);
    if (!regex) return false;
    regex.lastIndex = 0;
    return regex.test(text || '');
  }

  function escapeRegex(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function buildRegex(term, options) {
    const phrase = String(term || '').trim();
    if (!phrase) return null;

    const flags = `g${options.caseSensitive ? '' : 'i'}`;
    const escaped = escapeRegex(phrase);
    const source = options.wholeWord
      ? `(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`
      : escaped;

    try {
      return new RegExp(source, flags);
    } catch (error) {
      try {
        return new RegExp(escaped, flags);
      } catch (fallbackError) {
        return null;
      }
    }
  }

  function tokenizeExpression(expression) {
    const tokens = [];
    const text = String(expression || '');
    let index = 0;

    while (index < text.length) {
      const char = text[index];
      if (/\s/.test(char)) {
        index += 1;
        continue;
      }

      if (char === '(' || char === ')') {
        tokens.push({ type: char });
        index += 1;
        continue;
      }

      if (char === '"' || char === "'") {
        const quote = char;
        let value = '';
        index += 1;
        while (index < text.length && text[index] !== quote) {
          value += text[index];
          index += 1;
        }
        if (text[index] === quote) index += 1;
        if (value.trim()) tokens.push({ type: 'term', value: value.trim() });
        continue;
      }

      if (char === '&' && text[index + 1] === '&') {
        tokens.push({ type: 'op', value: 'AND' });
        index += 2;
        continue;
      }

      if (char === '|' && text[index + 1] === '|') {
        tokens.push({ type: 'op', value: 'OR' });
        index += 2;
        continue;
      }

      if (char === '!' || char === '-') {
        tokens.push({ type: 'op', value: 'NOT' });
        index += 1;
        continue;
      }

      let value = '';
      while (index < text.length && !/[\s()]/.test(text[index])) {
        value += text[index];
        index += 1;
      }

      const upper = value.toUpperCase();
      if (['AND', 'OR', 'NOT'].includes(upper)) tokens.push({ type: 'op', value: upper });
      else if (value.trim()) tokens.push({ type: 'term', value: value.trim() });
    }

    return tokens;
  }

  function parseExpression(expression) {
    const tokens = tokenizeExpression(expression);
    let index = 0;

    function peek() {
      return tokens[index];
    }

    function consume() {
      const token = tokens[index];
      index += 1;
      return token;
    }

    function parseOr() {
      let node = parseAnd();
      while (peek() && peek().type === 'op' && peek().value === 'OR') {
        consume();
        node = { type: 'or', left: node, right: parseAnd() };
      }
      return node;
    }

    function parseAnd() {
      let node = parseNot();
      while (peek() && peek().type === 'op' && peek().value === 'AND') {
        consume();
        node = { type: 'and', left: node, right: parseNot() };
      }
      return node;
    }

    function parseNot() {
      if (peek() && peek().type === 'op' && peek().value === 'NOT') {
        consume();
        return { type: 'not', value: parseNot() };
      }
      return parsePrimary();
    }

    function parsePrimary() {
      const token = consume();
      if (!token) throw new Error('Expression ended unexpectedly');
      if (token.type === 'term') return { type: 'term', value: token.value };
      if (token.type === '(') {
        const node = parseOr();
        if (!peek() || peek().type !== ')') throw new Error('Missing closing parenthesis');
        consume();
        return node;
      }
      throw new Error(`Unexpected token "${token.value || token.type}"`);
    }

    if (!tokens.length) throw new Error('Expression is empty');
    const ast = parseOr();
    if (index < tokens.length) throw new Error(`Unexpected token "${tokens[index].value || tokens[index].type}"`);
    return ast;
  }

  function evaluateExpressionAst(node, hasTerm) {
    if (node.type === 'term') return hasTerm(node.value);
    if (node.type === 'and') return evaluateExpressionAst(node.left, hasTerm) && evaluateExpressionAst(node.right, hasTerm);
    if (node.type === 'or') return evaluateExpressionAst(node.left, hasTerm) || evaluateExpressionAst(node.right, hasTerm);
    if (node.type === 'not') return !evaluateExpressionAst(node.value, hasTerm);
    return false;
  }

  function applyRuleCardActions(card, rule) {
    card.dataset.stnfCardStyle = '1';
    card.classList.add(rule.type === 'bearish' ? 'stnf-card-bearish' : 'stnf-card-bullish');

    if (rule.actions.highlightCard) {
      card.classList.add('stnf-card-highlight');
      card.style.setProperty('--stnf-card-accent', rule.actions.cardAccent);
      card.style.setProperty('--stnf-card-background', rule.actions.cardBackground || 'transparent');
    }

    if (rule.actions.dimCard) {
      card.classList.add('stnf-card-dim');
      card.style.setProperty('--stnf-dim-opacity', String(rule.actions.dimOpacity));
    }

    if (rule.actions.hideCard) {
      card.classList.add('stnf-card-hidden');
    }
  }

  function applyRuleTextActions(card, rule) {
    const shouldStyleText = rule.actions.highlightText || rule.actions.colorText || rule.actions.enlargeText;
    if (!shouldStyleText) return;

    getRuleTargetElements(card, rule).forEach((element) => {
      element.dataset.stnfTextStyle = '1';
      if (rule.actions.highlightText) {
        element.classList.add('stnf-text-highlight');
        element.style.setProperty('--stnf-text-bg', rule.actions.textBackground || 'rgba(255, 230, 109, 0.28)');
      }
      if (rule.actions.colorText) {
        element.classList.add('stnf-text-color');
        element.style.setProperty('--stnf-text-color', rule.actions.textColor);
      }
      if (rule.actions.enlargeText) {
        element.classList.add('stnf-text-enlarge');
        element.style.setProperty('--stnf-text-size', `${rule.actions.textScale}em`);
      }
    });
  }

  function getRuleTargetElements(card, rule) {
    const elements = [];
    if (rule.targets.card) elements.push(card);
    if (rule.targets.title) elements.push(...card.querySelectorAll(TITLE_SELECTOR));
    if (rule.targets.tickers) elements.push(...card.querySelectorAll(TICKER_SELECTOR));
    if (rule.targets.tags) elements.push(...card.querySelectorAll(TAG_SELECTOR));
    if (!elements.length) elements.push(card);
    return compactElements(elements);
  }

  function compactElements(elements) {
    const unique = Array.from(new Set(elements.filter(Boolean)));
    return unique.filter((element, index) => {
      return !unique.some((other, otherIndex) => otherIndex !== index && other.contains(element));
    });
  }

  function applyTextMarks(specs) {
    const activeSpecs = specs.filter((spec) => spec.roots && spec.roots.length && spec.regex);
    if (!activeSpecs.length) return;

    const roots = compactElements(activeSpecs.flatMap((spec) => spec.roots));
    roots.forEach((root) => {
      walkTextNodes(root).forEach((node) => {
        const parent = node.parentElement;
        if (!parent || shouldSkipTextParent(parent)) return;

        const applicable = activeSpecs.filter((spec) => spec.roots.some((specRoot) => specRoot.contains(parent)));
        if (!applicable.length) return;

        const text = node.nodeValue || '';
        const ranges = [];

        applicable.forEach((spec) => {
          spec.regex.lastIndex = 0;
          let match;
          while ((match = spec.regex.exec(text))) {
            const start = match.index;
            const end = start + match[0].length;
            if (end > start) ranges.push({ start, end, specs: [spec] });
            if (spec.regex.lastIndex === match.index) spec.regex.lastIndex += 1;
          }
        });

        const chosen = chooseNonOverlappingRanges(ranges);
        if (!chosen.length) return;

        const fragment = document.createDocumentFragment();
        let cursor = 0;
        chosen.forEach((range) => {
          if (range.start > cursor) fragment.appendChild(document.createTextNode(text.slice(cursor, range.start)));
          const span = document.createElement('span');
          span.dataset.stnfMark = '1';
          span.className = makeMarkClass(range.specs);
          span.textContent = text.slice(range.start, range.end);
          applyMarkStyle(span, range.specs);
          registerMark(span, range.specs);
          fragment.appendChild(span);
          cursor = range.end;
        });
        if (cursor < text.length) fragment.appendChild(document.createTextNode(text.slice(cursor)));
        node.replaceWith(fragment);
      });
    });
  }

  function walkTextNodes(root) {
    const nodes = [];
    if (!root || !root.isConnected) return nodes;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent || shouldSkipTextParent(parent)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let node = walker.nextNode();
    while (node) {
      nodes.push(node);
      node = walker.nextNode();
    }
    return nodes;
  }

  function shouldSkipTextParent(parent) {
    if (parent.closest(`#${APP_ID}`)) return true;
    if (parent.closest('[data-stnf-mark="1"]')) return true;
    return Boolean(parent.closest('script, style, noscript, textarea, input, select, option'));
  }

  function chooseNonOverlappingRanges(ranges) {
    const sorted = ranges.sort((a, b) => {
      const startDiff = a.start - b.start;
      if (startDiff) return startDiff;
      return (b.end - b.start) - (a.end - a.start);
    });
    const chosen = [];

    sorted.forEach((range) => {
      const exact = chosen.find((item) => item.start === range.start && item.end === range.end);
      if (exact) {
        exact.specs.push(...range.specs);
        return;
      }

      const overlaps = chosen.some((item) => range.start < item.end && range.end > item.start);
      if (!overlaps) chosen.push(range);
    });

    return chosen.sort((a, b) => a.start - b.start);
  }

  function makeMarkClass(specs) {
    const classes = ['stnf-mark'];
    if (specs.some((spec) => spec.kind === 'keyword')) classes.push('stnf-keyword-mark');
    if (specs.some((spec) => spec.kind === 'rule')) classes.push('stnf-rule-word-mark');
    return classes.join(' ');
  }

  function applyMarkStyle(span, specs) {
    const keywordSpec = specs.find((spec) => spec.kind === 'keyword');
    const primary = keywordSpec || specs[0];
    const style = primary.style || {};
    const anyEnlarge = specs.some((spec) => spec.style && spec.style.enlarge);

    if (primary.kind === 'keyword') {
      span.style.setProperty('--stnf-mark-bg', style.highlight ? style.background : 'transparent');
      span.style.setProperty('--stnf-mark-color', style.color || 'inherit');
      if (anyEnlarge) span.style.setProperty('--stnf-mark-size', `${style.scale || 1.14}em`);
    } else {
      span.style.setProperty('--stnf-rule-word-bg', style.highlight ? style.background : 'transparent');
      span.style.setProperty('--stnf-rule-word-color', style.color || 'inherit');
      if (anyEnlarge) span.style.setProperty('--stnf-rule-word-size', `${style.scale || 1.14}em`);
    }
  }

  function registerMark(span, specs) {
    specs.forEach((spec) => {
      if (spec.kind === 'keyword') {
        if (!runtime.keywordMatches.has(spec.id)) runtime.keywordMatches.set(spec.id, []);
        runtime.keywordMatches.get(spec.id).push(span);
        if (!span.dataset.stnfKeywordId) {
          const keyword = runtime.settings.keywords.find((item) => item.id === spec.id);
          span.dataset.stnfKeywordId = spec.id;
          span.setAttribute('role', 'button');
          span.tabIndex = 0;
          span.title = keyword && keyword.description ? 'Open keyword description' : 'Add keyword description';
        }
      }
    });
  }

  function resetPageDecorations() {
    clearCurrentTarget();

    document.querySelectorAll('[data-stnf-mark="1"]').forEach((span) => {
      const parent = span.parentNode;
      if (!parent) return;
      parent.replaceChild(document.createTextNode(span.textContent || ''), span);
      parent.normalize();
    });

    document.querySelectorAll('[data-stnf-card-style="1"]').forEach((card) => {
      card.classList.remove(
        'stnf-card-highlight',
        'stnf-card-dim',
        'stnf-card-hidden',
        'stnf-card-bullish',
        'stnf-card-bearish',
        'stnf-card-priority'
      );
      card.style.removeProperty('--stnf-card-accent');
      card.style.removeProperty('--stnf-card-background');
      card.style.removeProperty('--stnf-dim-opacity');
      delete card.dataset.stnfPriorityMatch;
      delete card.dataset.stnfCardStyle;
    });

    document.querySelectorAll('[data-stnf-text-style="1"]').forEach((element) => {
      element.classList.remove('stnf-text-highlight', 'stnf-text-color', 'stnf-text-enlarge');
      element.style.removeProperty('--stnf-text-bg');
      element.style.removeProperty('--stnf-text-color');
      element.style.removeProperty('--stnf-text-size');
      delete element.dataset.stnfTextStyle;
    });
  }

  function jumpKeyword(keywordId, direction) {
    const matches = runtime.keywordMatches.get(keywordId) || [];
    if (!matches.length) return;
    const current = runtime.keywordIndex.get(keywordId) || 0;
    const next = wrapIndex(current + direction, matches.length);
    runtime.keywordIndex.set(keywordId, next);
    focusTarget(matches[next]);
  }

  function jumpRule(ruleId, direction) {
    const data = runtime.ruleMatches.get(ruleId);
    const cards = data ? data.cards : [];
    if (!cards.length) return;
    const current = runtime.ruleIndex.get(ruleId) || 0;
    const next = wrapIndex(current + direction, cards.length);
    runtime.ruleIndex.set(ruleId, next);
    focusTarget(cards[next]);
  }

  function wrapIndex(index, length) {
    if (!length) return 0;
    return ((index % length) + length) % length;
  }

  function clearCurrentTarget() {
    runtime.currentTargets.forEach((target) => {
      if (target && target.isConnected) target.classList.remove('stnf-current-target');
    });
    runtime.currentTarget = null;
    runtime.currentTargets = [];
  }

  function focusTarget(target) {
    if (!target || !target.isConnected) return;
    clearCurrentTarget();
    const card = target.matches && target.matches(CARD_SELECTOR) ? target : target.closest(CARD_SELECTOR);
    runtime.currentTarget = target;
    runtime.currentTargets = [target];
    target.classList.add('stnf-current-target');
    if (card && card !== target && card.classList.contains('stnf-card-hidden')) {
      card.classList.add('stnf-current-target');
      runtime.currentTargets.push(card);
    }
    (card || target).scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
