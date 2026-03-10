/* ============================================================
   Speakless — app.js
   ============================================================ */
(() => {
  'use strict';

  // ── State ──────────────────────────────────────────────
  let phrasesData = null;
  let history = JSON.parse(localStorage.getItem('sl_history') || '[]');
  let pinned = JSON.parse(localStorage.getItem('sl_pinned') || '[]');
  let settings = Object.assign({
    theme: 'dark',
    autoSpeak: false,
    speed: 1,
    pitch: 1,
    fontSize: 1,         // multiplier
    bold: false,
    autoFullscreen: true,
    vibrate: true,
    voiceEN: '',          // preferred English voice URI
    voiceHI: '',          // preferred Hindi voice URI
    voiceMR: '',          // preferred Marathi voice URI
    langMode: 'auto'      // 'auto', 'en', 'hi', 'mr'
  }, JSON.parse(localStorage.getItem('sl_settings') || '{}'));

  let availableVoices = [];

  let currentView = 'home';
  let activeCategory = 'classroom';
  let fullscreenIndex = -1;    // index into history for navigation
  let touchStartX = 0;
  let touchStartY = 0;
  let longPressTimer = null;

  // ── DOM refs ───────────────────────────────────────────
  const $ = s => document.querySelector(s);
  const $$ = s => document.querySelectorAll(s);
  const msgInput = $('#messageInput');
  const suggestionsRow = $('#suggestions');
  const phrasesGrid = $('#phrasesGrid');
  const historyList = $('#historyList');
  const fsDisplay = $('#fullscreenDisplay');
  const fsText = $('#fullscreenText');
  const fsHint = $('#fullscreenHint');
  const fsCounter = $('#fullscreenCounter');
  const fsSpeakBtn = $('#fullscreenSpeakBtn');
  const toast = $('#toast');

  // ── Init ───────────────────────────────────────────────
  async function init() {
    applySettings();
    registerSW();
    loadVoices();
    await loadPhrases();
    renderSuggestions();
    renderPhrases();
    renderHistory();
    bindEvents();
  }

  function registerSW() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./service-worker.js').catch(() => {});
    }
  }

  async function loadPhrases() {
    try {
      const res = await fetch('./phrases.json');
      phrasesData = await res.json();
    } catch {
      phrasesData = { categories: [], suggestions: [] };
    }
  }

  // ── Navigation ─────────────────────────────────────────
  function showView(name) {
    currentView = name;
    $$('.view').forEach(v => v.classList.remove('active'));
    $(`#view-${name}`).classList.add('active');
    $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === name));
    if (name === 'history') renderHistory();
    if (name === 'settings') renderSettings();
  }

  // ── Fullscreen Display ────────────────────────────────
  function showFullscreen(text) {
    if (!text) return;
    addToHistory(text);
    fullscreenIndex = 0; // most recent
    renderFullscreen(text);
    fsDisplay.classList.add('visible');
    if (settings.vibrate && navigator.vibrate) navigator.vibrate(30);
    if (settings.autoSpeak) speak(text);
  }

  function renderFullscreen(text) {
    const len = text.length;
    let size;
    if (len <= 5) size = 5;
    else if (len <= 15) size = 3.8;
    else if (len <= 30) size = 2.8;
    else if (len <= 60) size = 2;
    else if (len <= 120) size = 1.5;
    else size = 1.1;
    size *= settings.fontSize;

    fsText.style.fontSize = size + 'rem';
    fsText.textContent = text;
    if (settings.bold) fsText.classList.add('bold-text');
    else fsText.classList.remove('bold-text');

    // counter
    if (history.length > 1) {
      fsCounter.textContent = `${fullscreenIndex + 1} / ${history.length}`;
      fsCounter.style.display = '';
    } else {
      fsCounter.style.display = 'none';
    }
  }

  function hideFullscreen() {
    fsDisplay.classList.remove('visible');
    window.speechSynthesis.cancel();
  }

  function navigateFullscreen(dir) {
    if (history.length === 0) return;
    fullscreenIndex = (fullscreenIndex + dir + history.length) % history.length;
    renderFullscreen(history[fullscreenIndex].text);
  }

  // ── Voice loading ─────────────────────────────────────
  function loadVoices() {
    if (!('speechSynthesis' in window)) return;
    const update = () => {
      availableVoices = window.speechSynthesis.getVoices();
      if (currentView === 'settings') populateVoicePickers();
    };
    update();
    window.speechSynthesis.addEventListener('voiceschanged', update);
  }

  // Common Hinglish / Indian-English words (romanized Hindi/Marathi)
  const hinglishWords = new Set([
    'accha','acha','arey','arre','arrey','baap','baat','bahut','bas','bhai',
    'bhaiya','bro','chalo','chaloo','chal','dede','dekh','dekho','didi','dost',
    'haan','haar','hai','hum','jaldi','ji','kya','kaise','kab','kaha','kahan',
    'kaisa','kar','karo','koi','lag','laga','lage','le','lo','maa','mast',
    'matlab','mera','meri','mere','mujhe','nahi','nai','na','naam','paani',
    'pani','papa','pata','pehle','phir','please','ruk','ruko','sab','sahab',
    'samjha','samjho','sir','suno','tere','tera','teri','theek','thik','thoda',
    'tu','tum','tumhe','tumhara','uska','uski','uske','wala','wali','woh',
    'yaar','yeh','zara','abhi','aur','bhi','bohot','bilkul','bindaas',
    'chalega','chalta','dedo','dena','dil','dost','duniya','ek','fikar',
    'ghar','idhar','kal','kuch','kyun','kyunki','lekin','log','maza',
    'mushkil','paisa','pyaar','sach','samajh','seekh','shukriya','sunna',
    'wahan','waise','yaad','zindagi','aayi','aaya','gaya','gayi','jaao',
    'jao','aao','aaja','bata','batao','bol','bolo','chup','dhyan',
    'dikha','dikhao','haan','hmm','kaam','khana','maaf','milte','naam',
    'padh','padho','rok','soch','socho','toh','udhar','wait','karo'
  ]);

  function detectLang(text) {
    if (settings.langMode !== 'auto') return settings.langMode;
    // Check for Devanagari script
    const devanagariCount = (text.match(/[\u0900-\u097F]/g) || []).length;
    const totalChars = text.replace(/\s/g, '').length || 1;
    if (devanagariCount / totalChars > 0.3) {
      // Distinguish Marathi vs Hindi: Marathi-specific chars ळ (\u0933) etc.
      if (/[\u0933\u0934]/.test(text)) return 'mr';
      return 'hi';
    }
    // Check for Hinglish (romanized Hindi words in Latin script)
    const words = text.toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/).filter(Boolean);
    if (words.length > 0) {
      const hinglishCount = words.filter(w => hinglishWords.has(w)).length;
      if (hinglishCount / words.length >= 0.3) return 'hi';
    }
    return 'en';
  }

  function getVoicesForLang(langCode) {
    const prefixes = {
      en: ['en'],
      hi: ['hi', 'en-IN'],   // Hindi voices, then Indian English as fallback
      mr: ['mr', 'hi', 'en-IN']
    };
    const pref = prefixes[langCode] || ['en'];
    for (const p of pref) {
      const matched = availableVoices.filter(v => v.lang && v.lang.startsWith(p));
      if (matched.length) return { voices: matched, langTag: p };
    }
    return { voices: availableVoices, langTag: 'en-US' };
  }

  function getBestVoice(langCode) {
    if (availableVoices.length === 0) return null;
    // User-chosen voice for this language
    const settingKey = { en: 'voiceEN', hi: 'voiceHI', mr: 'voiceMR' }[langCode] || 'voiceEN';
    if (settings[settingKey]) {
      const picked = availableVoices.find(v => v.voiceURI === settings[settingKey]);
      if (picked) return picked;
    }
    // Auto-pick best voice for the detected language
    const { voices } = getVoicesForLang(langCode);
    const naturalKeywords = ['natural', 'neural', 'enhanced', 'premium', 'wavenet', 'online'];
    const goodProviders = ['google', 'microsoft'];
    const scored = voices.map(v => {
      let score = 0;
      const nameLow = v.name.toLowerCase();
      naturalKeywords.forEach(kw => { if (nameLow.includes(kw)) score += 10; });
      goodProviders.forEach(p => { if (nameLow.includes(p)) score += 5; });
      if (!v.localService) score += 2;
      // Prefer Indian English for hi/mr if no native voice
      if ((langCode === 'hi' || langCode === 'mr') && v.lang === 'en-IN') score += 3;
      return { voice: v, score };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored[0] ? scored[0].voice : null;
  }

  // ── Speak ──────────────────────────────────────────────
  function speak(text) {
    if (!('speechSynthesis' in window) || !text) return;
    window.speechSynthesis.cancel();
    const lang = detectLang(text);
    const u = new SpeechSynthesisUtterance(text);
    u.rate = settings.speed;
    u.pitch = settings.pitch;
    const voice = getBestVoice(lang);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else {
      u.lang = lang === 'hi' ? 'hi-IN' : lang === 'mr' ? 'mr-IN' : 'en-US';
    }
    window.speechSynthesis.speak(u);
  }

  // ── History ────────────────────────────────────────────
  function addToHistory(text) {
    const existing = history.findIndex(h => h.text === text);
    if (existing !== -1) history.splice(existing, 1);
    history.unshift({ text, time: Date.now() });
    if (history.length > 200) history.pop();
    saveHistory();
  }

  function saveHistory() {
    localStorage.setItem('sl_history', JSON.stringify(history));
    localStorage.setItem('sl_pinned', JSON.stringify(pinned));
  }

  function clearHistory() {
    history = history.filter(h => pinned.includes(h.text));
    saveHistory();
    renderHistory();
    showToast('History cleared');
  }

  function togglePin(text) {
    const i = pinned.indexOf(text);
    if (i !== -1) pinned.splice(i, 1);
    else pinned.push(text);
    saveHistory();
    renderHistory();
  }

  function deleteHistoryItem(text) {
    history = history.filter(h => h.text !== text);
    pinned = pinned.filter(p => p !== text);
    saveHistory();
    renderHistory();
  }

  function renderHistory() {
    if (!historyList) return;
    // sort: pinned first
    const sorted = [...history].sort((a, b) => {
      const ap = pinned.includes(a.text) ? 0 : 1;
      const bp = pinned.includes(b.text) ? 0 : 1;
      return ap - bp;
    });

    if (sorted.length === 0) {
      historyList.innerHTML = '<div class="empty-state"><div class="icon">📝</div><div>No messages yet.<br>Your sent messages will appear here.</div></div>';
      return;
    }

    historyList.innerHTML = sorted.map(h => {
      const isPinned = pinned.includes(h.text);
      const ago = timeAgo(h.time);
      const escaped = escapeHTML(h.text);
      return `<div class="history-item" data-text="${escaped}">
        <div class="msg">${escaped}</div>
        <div class="time">${ago}</div>
        <button class="pin-btn ${isPinned ? 'pinned' : ''}" data-pin="${escaped}">${isPinned ? '⭐' : '☆'}</button>
        <button class="del-btn" data-del="${escaped}">✕</button>
      </div>`;
    }).join('');
  }

  // ── Phrases ────────────────────────────────────────────
  function renderPhrases() {
    if (!phrasesData) return;
    // tabs
    const tabsEl = $('#categoryTabs');
    tabsEl.innerHTML = phrasesData.categories.map(c =>
      `<button class="tab ${c.id === activeCategory ? 'active' : ''}" data-cat="${c.id}">${c.icon} ${c.name}</button>`
    ).join('');
    updatePhrasesGrid();
  }

  function updatePhrasesGrid() {
    const cat = phrasesData.categories.find(c => c.id === activeCategory);
    if (!cat) return;
    const isReactions = cat.id === 'reactions';
    phrasesGrid.innerHTML = cat.phrases.map(p =>
      `<button class="phrase-btn ${isReactions ? 'emoji' : ''}">${escapeHTML(p)}</button>`
    ).join('');
  }

  // ── Suggestions ────────────────────────────────────────
  function renderSuggestions(filter) {
    if (!phrasesData) return;
    let list = phrasesData.suggestions;
    if (filter) {
      const low = filter.toLowerCase();
      list = list.filter(s => s.toLowerCase().includes(low));
    }
    suggestionsRow.innerHTML = list.map(s =>
      `<button class="suggestion-chip">${escapeHTML(s)}</button>`
    ).join('');
  }

  // ── Settings ───────────────────────────────────────────
  function applySettings() {
    document.documentElement.setAttribute('data-theme', settings.theme);
    document.body.style.fontSize = (16 * settings.fontSize) + 'px';
    if (settings.bold) document.body.classList.add('bold-text');
    else document.body.classList.remove('bold-text');
  }

  function saveSetting(key, val) {
    settings[key] = val;
    localStorage.setItem('sl_settings', JSON.stringify(settings));
    applySettings();
  }

  function renderSettings() {
    // Update active theme button
    $$('.theme-opt').forEach(b => b.classList.toggle('active', b.dataset.theme === settings.theme));
    // Update toggles
    const autoSpeakEl = $('#setAutoSpeak');
    if (autoSpeakEl) autoSpeakEl.checked = settings.autoSpeak;
    const boldEl = $('#setBold');
    if (boldEl) boldEl.checked = settings.bold;
    const autoFsEl = $('#setAutoFs');
    if (autoFsEl) autoFsEl.checked = settings.autoFullscreen;
    const vibrateEl = $('#setVibrate');
    if (vibrateEl) vibrateEl.checked = settings.vibrate;
    // sliders
    const speedEl = $('#setSpeed');
    if (speedEl) { speedEl.value = settings.speed; $('#speedVal').textContent = settings.speed.toFixed(1); }
    const pitchEl = $('#setPitch');
    if (pitchEl) { pitchEl.value = settings.pitch; $('#pitchVal').textContent = settings.pitch.toFixed(1); }
    const fontEl = $('#setFontSize');
    if (fontEl) { fontEl.value = settings.fontSize; $('#fontVal').textContent = settings.fontSize.toFixed(1) + 'x'; }
    // voice pickers & lang mode
    populateVoicePickers();
    const langSel = $('#setLangMode');
    if (langSel) langSel.value = settings.langMode;
  }

  function populateVoicePickers() {
    const pickers = [
      { id: '#setVoiceEN', key: 'voiceEN', lang: 'en' },
      { id: '#setVoiceHI', key: 'voiceHI', lang: 'hi' },
      { id: '#setVoiceMR', key: 'voiceMR', lang: 'mr' }
    ];
    pickers.forEach(({ id, key, lang }) => {
      const sel = $(id);
      if (!sel) return;
      const { voices } = getVoicesForLang(lang);
      const best = getBestVoice(lang);
      const currentURI = settings[key] || (best ? best.voiceURI : '');
      const opts = voices.map(v => {
        const tag = v.localService ? '' : ' ☁️';
        const label = v.name.replace(/\(.*\)/, '').trim() + ` [${v.lang}]` + tag;
        return `<option value="${escapeHTML(v.voiceURI)}" ${v.voiceURI === currentURI ? 'selected' : ''}>${escapeHTML(label)}</option>`;
      });
      sel.innerHTML = opts.length ? opts.join('') : '<option>No voices found</option>';
    });
  }

  // ── Events ─────────────────────────────────────────────
  function bindEvents() {
    // Nav
    $$('.nav-item').forEach(btn => btn.addEventListener('click', () => showView(btn.dataset.view)));

    // Send
    $('#btnSend').addEventListener('click', sendMessage);
    $('#btnClear').addEventListener('click', () => { msgInput.value = ''; renderSuggestions(); msgInput.focus(); });
    $('#btnSpeak').addEventListener('click', () => speak(msgInput.value));

    msgInput.addEventListener('keydown', e => { if (e.key === 'Enter') sendMessage(); });
    msgInput.addEventListener('input', () => renderSuggestions(msgInput.value));

    // Suggestions
    suggestionsRow.addEventListener('click', e => {
      const chip = e.target.closest('.suggestion-chip');
      if (!chip) return;
      const text = chip.textContent;
      if (settings.autoFullscreen) showFullscreen(text);
      else { msgInput.value = text; }
    });

    // Category tabs
    $('#categoryTabs').addEventListener('click', e => {
      const tab = e.target.closest('.tab');
      if (!tab) return;
      activeCategory = tab.dataset.cat;
      renderPhrases();
    });

    // Phrases
    phrasesGrid.addEventListener('click', e => {
      const btn = e.target.closest('.phrase-btn');
      if (!btn) return;
      showFullscreen(btn.textContent);
    });

    // Fullscreen tap to close
    fsDisplay.addEventListener('click', e => {
      if (e.target === fsSpeakBtn || fsSpeakBtn.contains(e.target)) return;
      hideFullscreen();
    });

    fsSpeakBtn.addEventListener('click', e => {
      e.stopPropagation();
      speak(fsText.textContent);
    });

    // Fullscreen swipe
    fsDisplay.addEventListener('touchstart', e => {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }, { passive: true });

    fsDisplay.addEventListener('touchend', e => {
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) {
        e.preventDefault();
        navigateFullscreen(dx < 0 ? 1 : -1);
      }
    });

    // History list
    historyList.addEventListener('click', e => {
      const pinBtn = e.target.closest('.pin-btn');
      if (pinBtn) { togglePin(pinBtn.dataset.pin); return; }
      const delBtn = e.target.closest('.del-btn');
      if (delBtn) { deleteHistoryItem(delBtn.dataset.del); return; }
      const item = e.target.closest('.history-item');
      if (item) showFullscreen(item.dataset.text);
    });

    $('#btnClearHistory').addEventListener('click', clearHistory);

    // Settings
    $('#setAutoSpeak').addEventListener('change', e => saveSetting('autoSpeak', e.target.checked));
    $('#setLangMode').addEventListener('change', e => saveSetting('langMode', e.target.value));
    $('#setVoiceEN').addEventListener('change', e => saveSetting('voiceEN', e.target.value));
    $('#setVoiceHI').addEventListener('change', e => saveSetting('voiceHI', e.target.value));
    $('#setVoiceMR').addEventListener('change', e => saveSetting('voiceMR', e.target.value));
    $('#btnTestEN').addEventListener('click', () => { const v = getBestVoice('en'); testVoice(v, 'Hello, this is how I sound.'); });
    $('#btnTestHI').addEventListener('click', () => { const v = getBestVoice('hi'); testVoice(v, 'Namaste, yeh meri awaaz hai.'); });
    $('#btnTestMR').addEventListener('click', () => { const v = getBestVoice('mr'); testVoice(v, 'Namaskar, hi majhi awaaz aahe.'); });

    function testVoice(voice, text) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = settings.speed;
      u.pitch = settings.pitch;
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      window.speechSynthesis.speak(u);
    }
    $('#setSpeed').addEventListener('input', e => { saveSetting('speed', parseFloat(e.target.value)); $('#speedVal').textContent = settings.speed.toFixed(1); });
    $('#setPitch').addEventListener('input', e => { saveSetting('pitch', parseFloat(e.target.value)); $('#pitchVal').textContent = settings.pitch.toFixed(1); });
    $('#setFontSize').addEventListener('input', e => { saveSetting('fontSize', parseFloat(e.target.value)); $('#fontVal').textContent = settings.fontSize.toFixed(1) + 'x'; });
    $('#setBold').addEventListener('change', e => saveSetting('bold', e.target.checked));
    $('#setAutoFs').addEventListener('change', e => saveSetting('autoFullscreen', e.target.checked));
    $('#setVibrate').addEventListener('change', e => saveSetting('vibrate', e.target.checked));

    $$('.theme-opt').forEach(btn => btn.addEventListener('click', () => {
      saveSetting('theme', btn.dataset.theme);
      renderSettings();
    }));

    // Global gesture: double tap → speak, long press → edit
    let lastTap = 0;
    document.addEventListener('touchend', e => {
      if (fsDisplay.classList.contains('visible')) return;
      const now = Date.now();
      if (now - lastTap < 300) {
        const sel = msgInput.value || (history[0] && history[0].text);
        if (sel) speak(sel);
      }
      lastTap = now;
    });

    // Gesture: swipe up → fullscreen, swipe down → focus input
    let bodyTouchY = 0;
    document.addEventListener('touchstart', e => {
      bodyTouchY = e.touches[0].clientY;
    }, { passive: true });
    document.addEventListener('touchend', e => {
      if (fsDisplay.classList.contains('visible')) return;
      const dy = e.changedTouches[0].clientY - bodyTouchY;
      if (dy < -100 && msgInput.value) showFullscreen(msgInput.value);
      if (dy > 100) msgInput.focus();
    });

    // Header buttons
    $('#btnHistory').addEventListener('click', () => showView('history'));
    $('#btnSettings').addEventListener('click', () => showView('settings'));
  }

  function sendMessage() {
    const text = msgInput.value.trim();
    if (!text) return;
    msgInput.value = '';
    renderSuggestions();
    showFullscreen(text);
  }

  // ── Helpers ────────────────────────────────────────────
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 1800);
  }

  function escapeHTML(str) {
    const d = document.createElement('div');
    d.textContent = str;
    return d.innerHTML;
  }

  function timeAgo(ts) {
    const diff = (Date.now() - ts) / 1000;
    if (diff < 60) return 'now';
    if (diff < 3600) return Math.floor(diff / 60) + 'm';
    if (diff < 86400) return Math.floor(diff / 3600) + 'h';
    return Math.floor(diff / 86400) + 'd';
  }

  // ── Boot ───────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', init);
})();
